import math
from statistics import NormalDist

import numpy as np
import pandas as pd
import pytest

from src.data.panel import build_panel
from src.features.build_features import build_daily_origin_features
from src.policy.newsvendor import (
    Z_90,
    compute_cover_demand_normal,
    compute_usable_stock,
    recommend_order,
)
from src.simulation.bootstrap import paired_bootstrap_cost_diff
from src.simulation.policies import (
    Z_GRID,
    _build_series_inputs,
    compute_causal_rolling_stats,
    make_baseline_policy,
    make_classical_newsvendor_policy,
    make_fast_proposed_policy,
    make_proposed_newsvendor_policy,
    precompute_proposed_cover,
    tune_proposed_delta,
)
from src.simulation.simulator import simulate_series


def test_simulator_conservation_and_fifo_expiry_and_end_rules():
    # 4 days: day 0, 1, 2, 3. lead_time=1, shelf_life=2.
    # Init stock = 10 (expires end of day 1).
    # Demands = [4, 3, 2, 2].
    # Day 0: sell 4 from init (6 left). Order 8 at end of day 0 -> arrives start of day 1 (expires end of day 2).
    # Day 1: sell 3 from init (3 left -> expires at end of day 1 -> expired=3). Batch2=8 survives (expires end of day 2).
    # Day 2: sell 2 from Batch2 (6 left -> expires at end of day 2 -> expired=6). Order 5 at end of day 2 -> arrives start of day 3 (expires end of day 4).
    # Day 3: sell 2 from Batch3 (3 left -> NOT expired at end of sim_end day 3!). Order at end of day 3 would arrive day 4 > sim_end -> NOT placed.
    dates = pd.date_range("2017-08-01", periods=4, freq="D")
    demands = [4.0, 3.0, 2.0, 2.0]
    orders_by_day = {0: 8.0, 1: 0.0, 2: 5.0, 3: 100.0}

    def _pol(day_idx, date, batches_rem, phys, on_ord):
        return orders_by_day[day_idx]

    res = simulate_series(
        dates=dates,
        demands=demands,
        policy_fn=_pol,
        lead_time_days=1,
        shelf_life_days=2,
        shortage_cost=3.0,
        waste_cost=2.0,
        init_stock_qty=10.0,
    )

    # Total received = 10 + 8 + 5 = 23 (day 3 order of 100 is not placed)
    assert res["total_received"] == pytest.approx(23.0)
    assert res["total_sold"] == pytest.approx(11.0)
    assert res["total_lost"] == pytest.approx(0.0)
    assert res["total_expired"] == pytest.approx(9.0)  # 3 + 6
    assert res["ending_stock"] == pytest.approx(3.0)
    assert res["total_received"] == pytest.approx(
        res["total_sold"] + res["total_expired"] + res["ending_stock"]
    )
    assert res["total_cost"] == pytest.approx(2.0 * 9.0)


def test_newsvendor_hand_computed_case_and_rounding():
    # Cover C = L + R = 1 + 1 = 2 days.
    p10 = np.array([6.0, 6.0, 6.0, 6.0], dtype=np.float64)
    p50 = np.array([10.0, 10.0, 10.0, 10.0], dtype=np.float64)
    p90 = np.array([14.0, 14.0, 14.0, 14.0], dtype=np.float64)

    # sigma_d = (14 - 6) / (2 * 1.2816) = 8 / 2.5632
    sigma_d = 8.0 / (2.0 * Z_90)
    mu_c, sig_c = compute_cover_demand_normal(p10[:2], p50[:2], p90[:2], rho=0.3)
    assert mu_c == pytest.approx(20.0)
    expected_sig = math.sqrt(2.0 * sigma_d**2 + 2.0 * 0.3 * sigma_d**2)
    assert sig_c == pytest.approx(expected_sig)

    # Also check rho=0 and rho=1
    _, sig_0 = compute_cover_demand_normal(p10[:2], p50[:2], p90[:2], rho=0.0)
    _, sig_1 = compute_cover_demand_normal(p10[:2], p50[:2], p90[:2], rho=1.0)
    assert sig_0 == pytest.approx(math.sqrt(2.0) * sigma_d)
    assert sig_1 == pytest.approx(2.0 * sigma_d)

    # Batch with 15 units expiring in 1 day -> only 10 units sellable (daily p50=10), 5 expire
    usable, expiring = compute_usable_stock([(15.0, 1)], p50)
    assert usable == pytest.approx(10.0)
    assert expiring == pytest.approx(5.0)

    # CR = 3 / (3 + 1) = 0.75
    rec = recommend_order(
        p10=p10,
        p50=p50,
        p90=p90,
        batches_remaining_life=[(15.0, 1)],
        on_order=2.0,
        lead_time_days=1,
        shelf_life_days=4,
        shortage_cost=3.0,
        waste_cost=1.0,
        order_multiple=6,
        review_period=1,
        rho=0.3,
    )
    required_keys = {
        "recommended_qty",
        "target_service_level",
        "expected_cover_demand_mean",
        "expected_cover_demand_std",
        "usable_stock",
        "on_order",
        "coverage_days",
        "risk_flag",
        "explanation",
    }
    assert required_keys.issubset(rec.keys())
    assert rec["target_service_level"] == pytest.approx(0.75)
    assert rec["usable_stock"] == pytest.approx(10.0)
    assert rec["risk_flag"] == "expiry"

    z_cr = NormalDist().inv_cdf(0.75)
    target = 20.0 + z_cr * expected_sig
    raw = target - 10.0 - 2.0
    expected_qty = float(math.ceil(raw / 6) * 6)
    assert rec["recommended_qty"] == pytest.approx(expected_qty)

    # Test non-negativity when stock already exceeds target
    rec_zero = recommend_order(
        p10=p10,
        p50=p50,
        p90=p90,
        batches_remaining_life=[(50.0, 4)],
        on_order=0.0,
        lead_time_days=1,
        shelf_life_days=4,
        shortage_cost=3.0,
        waste_cost=1.0,
        order_multiple=6,
    )
    assert rec_zero["recommended_qty"] == 0.0


def test_no_lookahead_for_all_policies():
    dates = pd.date_range("2017-01-01", "2017-02-05", freq="D")
    base_sales = [10.0 + (i % 5) for i in range(len(dates))]

    def _make_panel(sales_list):
        train_df = pd.DataFrame(
            {
                "date": [d.strftime("%Y-%m-%d") for d in dates],
                "store_nbr": 1,
                "item_nbr": 10,
                "unit_sales": sales_list,
                "onpromotion": 0,
            }
        )
        items_df = pd.DataFrame(
            {"item_nbr": [10], "family": ["DAIRY"], "class": [1001], "perishable": [1]}
        )
        stores_df = pd.DataFrame(
            {"store_nbr": [1], "city": ["Quito"], "state": ["Pichincha"], "type": ["A"], "cluster": [1]}
        )
        tx_df = pd.DataFrame(
            {"date": [d.strftime("%Y-%m-%d") for d in dates], "store_nbr": 1, "transactions": 100}
        )
        panel, _ = build_panel(
            train_df, items_df, stores_df, tx_df,
            start_date="2017-01-01", end_date="2017-02-05",
        )
        return panel, stores_df

    panel_a, stores_df = _make_panel(base_sales)
    # Perturb sales strictly AFTER origin_t = 2017-01-29 by 100x
    origin_t = pd.Timestamp("2017-01-29")
    perturbed_sales = [
        s * 100.0 if d > origin_t else s for d, s in zip(dates, base_sales)
    ]
    panel_b, _ = _make_panel(perturbed_sales)

    stats_a = compute_causal_rolling_stats(panel_a)
    stats_b = compute_causal_rolling_stats(panel_b)

    row_a = stats_a[stats_a["date"] == origin_t].iloc[0]
    row_b = stats_b[stats_b["date"] == origin_t].iloc[0]

    pol_base_a = make_baseline_policy({origin_t: (float(row_a["avg7"]), float(row_a["std7"]))}, 1, 6, 0.5)
    pol_base_b = make_baseline_policy({origin_t: (float(row_b["avg7"]), float(row_b["std7"]))}, 1, 6, 0.5)
    assert pol_base_a(0, origin_t, [(5.0, 3)], 5.0, 0.0) == pol_base_b(0, origin_t, [(5.0, 3)], 5.0, 0.0)

    pol_cls_a = make_classical_newsvendor_policy({origin_t: (float(row_a["avg7"]), float(row_a["std28"]))}, 1, 7, 3.0, 2.2, 6)
    pol_cls_b = make_classical_newsvendor_policy({origin_t: (float(row_b["avg7"]), float(row_b["std28"]))}, 1, 7, 3.0, 2.2, 6)
    assert pol_cls_a(0, origin_t, [(5.0, 3)], 5.0, 0.0) == pol_cls_b(0, origin_t, [(5.0, 3)], 5.0, 0.0)

    # Also verify daily-origin features at origin_t are identical when future sales change
    holidays_df = pd.DataFrame(
        {"date": ["2017-01-01"], "type": ["Holiday"], "locale": ["National"], "locale_name": ["Ecuador"], "description": ["NY"], "transferred": [False]}
    )
    oil_df = pd.DataFrame({"date": ["2017-01-01"], "dcoilwtico": [50.0]})
    feats_a = build_daily_origin_features(panel_a, holidays_df, oil_df, stores_df, origin_start="2017-01-29", origin_end="2017-01-29", max_target_date="2017-02-05")
    feats_b = build_daily_origin_features(panel_b, holidays_df, oil_df, stores_df, origin_start="2017-01-29", origin_end="2017-01-29", max_target_date="2017-02-05")
    feature_cols = [c for c in feats_a.columns if c not in ("y",)]
    pd.testing.assert_frame_equal(feats_a[feature_cols], feats_b[feature_cols])

    # Proposed policy order at origin_t using identical forecasts
    fcst = {origin_t: (np.full(7, 8.0), np.full(7, 10.0), np.full(7, 13.0))}
    pol_prop = make_proposed_newsvendor_policy(fcst, 1, 7, 3.0, 2.2, 6)
    assert pol_prop(0, origin_t, [(5.0, 3)], 5.0, 0.0) >= 0.0


def test_z_grid_bounds_and_step():
    assert Z_GRID[0] == -1.0
    assert Z_GRID[-1] == 2.0
    assert len(Z_GRID) == 61
    diffs = np.diff(Z_GRID)
    assert np.allclose(diffs, 0.05)


def test_c2_tuning_uses_validation_only_and_matches_recommend_order():
    val_dates = pd.date_range("2017-06-21", "2017-06-25", freq="D")
    fcst_val = {
        d: (np.full(7, 6.0), np.full(7, 10.0), np.full(7, 14.0))
        for d in val_dates
    }
    pre = precompute_proposed_cover(fcst_val, lead_time_days=1, shelf_life_days=4, rho=0.3)

    # Fast policy must match recommend_order identically across deltas
    for delta in (-0.5, 0.0, 0.5):
        fast_fn = make_fast_proposed_policy(pre, 2.2, 1.5, 6, z_delta=delta)
        ref_fn = make_proposed_newsvendor_policy(fcst_val, 1, 4, 2.2, 1.5, 6, rho=0.3, z_delta=delta)
        assert fast_fn(0, val_dates[0], [(4.0, 2)], 4.0, 0.0) == ref_fn(0, val_dates[0], [(4.0, 2)], 4.0, 0.0)

    # Validation tuning must be invariant to test-window sales (> val_end)
    all_dates = pd.date_range("2017-06-14", "2017-06-30", freq="D")
    val_end = "2017-06-25"
    base_sales = [10.0] * len(all_dates)
    pert_sales = [1000.0 if d > pd.Timestamp(val_end) else 10.0 for d in all_dates]

    def _run_tune(sales):
        train_df = pd.DataFrame(
            {
                "date": [d.strftime("%Y-%m-%d") for d in all_dates],
                "store_nbr": 1,
                "item_nbr": 10,
                "unit_sales": sales,
                "onpromotion": 0,
            }
        )
        items_df = pd.DataFrame({"item_nbr": [10], "family": ["BREAD/BAKERY"], "class": [1], "perishable": [1]})
        stores_df = pd.DataFrame({"store_nbr": [1], "city": ["Quito"], "state": ["Pichincha"], "type": ["A"], "cluster": [1]})
        tx_df = pd.DataFrame({"date": [d.strftime("%Y-%m-%d") for d in all_dates], "store_nbr": 1, "transactions": 100})
        panel, _ = build_panel(train_df, items_df, stores_df, tx_df, start_date="2017-06-14", end_date="2017-06-30")
        stats_p = compute_causal_rolling_stats(panel)
        val_s = _build_series_inputs(stats_p, "2017-06-21", val_end)
        fams = {"BREAD/BAKERY": {"lead_time_days": 1, "shelf_life_days": 3, "shortage_cost": 2.2, "waste_cost": 1.5, "order_multiple": 6}}
        return tune_proposed_delta(val_s, {(1, 10): fcst_val}, fams, rho=0.3, delta_grid=[-0.5, 0.0, 0.5])

    d1, c1 = _run_tune(base_sales)
    d2, c2 = _run_tune(pert_sales)
    assert d1 == d2
    assert c1 == c2


def test_paired_bootstrap_ci_and_determinism():
    cost_x = np.array([10.0, 12.0, 8.0, 15.0, 9.0])
    cost_y = np.array([20.0, 22.0, 18.0, 25.0, 19.0])
    r1 = paired_bootstrap_cost_diff(cost_x, cost_y, n_resamples=1000, seed=42)
    r2 = paired_bootstrap_cost_diff(cost_x, cost_y, n_resamples=1000, seed=42)
    assert r1 == r2
    assert r1["ci95_low"] <= r1["mean_diff"] <= r1["ci95_high"]
    assert 0.0 <= r1["share_x_cheaper"] <= 1.0
    assert r1["share_x_cheaper"] == 1.0
    assert r1["ci95_high"] < 0.0


def test_waste_split_by_cause_and_multiple_one():
    # Day 0: order_up_to=2 -> rounded up to mult=6 => order=6, rounding_excess=4.
    # Arrives day 1 (shelf_life=1 -> expires end of day 1). Demand on day 1 = 1.0.
    # Leftover = 5.0 -> 4.0 from rounding_excess, 1.0 from on_shelf.
    dates = pd.date_range("2017-08-01", periods=2, freq="D")
    demands = [0.0, 1.0]

    def _pol_mult6(day_idx, date, batches_rem, phys, on_ord):
        if day_idx == 0:
            return (6.0, 4.0)
        return (0.0, 0.0)

    res6 = simulate_series(
        dates=dates,
        demands=demands,
        policy_fn=_pol_mult6,
        lead_time_days=1,
        shelf_life_days=1,
        shortage_cost=2.2,
        waste_cost=1.5,
        init_stock_qty=0.0,
    )
    assert res6["total_expired"] == pytest.approx(5.0)
    assert res6["total_expired_from_rounding"] == pytest.approx(4.0)
    assert res6["total_expired_on_shelf"] == pytest.approx(1.0)

    # With order_multiple=1 and integer raw order, rounding_excess=0.0
    def _pol_mult1(day_idx, date, batches_rem, phys, on_ord):
        if day_idx == 0:
            return (2.0, 0.0)
        return (0.0, 0.0)

    res1 = simulate_series(
        dates=dates,
        demands=demands,
        policy_fn=_pol_mult1,
        lead_time_days=1,
        shelf_life_days=1,
        shortage_cost=2.2,
        waste_cost=1.5,
        init_stock_qty=0.0,
    )
    assert res1["total_expired"] == pytest.approx(1.0)
    assert res1["total_expired_from_rounding"] == pytest.approx(0.0)
    assert res1["total_expired_on_shelf"] == pytest.approx(1.0)
