from pathlib import Path

import numpy as np
import pandas as pd

from src.models.lgbm_quantile import (
    apply_conformal_calibration,
    fit_conformal_calibration,
    postprocess_quantiles,
)


def test_postprocess_quantiles_ordering_and_non_negativity():
    p10 = np.array([10.0, -5.0, 4.0], dtype=np.float32)
    p50 = np.array([5.0, 2.0, -1.0], dtype=np.float32)
    p90 = np.array([8.0, 1.0, 3.0], dtype=np.float32)

    o10, o50, o90 = postprocess_quantiles(p10, p50, p90)
    assert np.all(o10 >= 0.0)
    assert np.all(o10 <= o50)
    assert np.all(o50 <= o90)
    assert o10.tolist() == [5.0, 0.0, 0.0]
    assert o50.tolist() == [8.0, 1.0, 3.0]
    assert o90.tolist() == [10.0, 2.0, 4.0]


def test_conformal_calibration_preserves_ordering():
    val_df = pd.DataFrame(
        {
            "family": ["DAIRY"] * 10,
            "y": np.linspace(1.0, 10.0, 10),
        }
    )
    p10 = np.full(10, 4.0, dtype=np.float32)
    p50 = np.full(10, 5.0, dtype=np.float32)
    p90 = np.full(10, 6.0, dtype=np.float32)

    cal = fit_conformal_calibration(val_df, p10, p90, target_coverage=0.80, min_family_rows=5)
    c10, c50, c90 = apply_conformal_calibration(val_df, p10, p50, p90, cal)
    assert np.all(c10 >= 0.0)
    assert np.all(c10 <= c50)
    assert np.all(c50 <= c90)


def test_eval_row_counts_match_baselines_when_artifacts_exist():
    baselines_path = Path("artifacts/metrics/baselines.csv")
    lgbm_path = Path("artifacts/metrics/lgbm.csv")
    if not (baselines_path.exists() and lgbm_path.exists()):
        return

    b = pd.read_csv(baselines_path)
    l = pd.read_csv(lgbm_path)
    b_overall = b[(b["split"] == "test") & (b["scope"] == "OVERALL")].iloc[0]
    l_overall = l[(l["split"] == "test") & (l["model"] == "lightgbm_quantile") & (l["scope"] == "OVERALL")].iloc[0]
    assert int(l_overall["n_rows"]) == int(b_overall["n_rows"])
    assert int(l_overall["n_series"]) == int(b_overall["n_series"])
