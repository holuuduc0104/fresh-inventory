"""Train global LightGBM quantile models (raw vs scaled target) and save the winner."""

from __future__ import annotations

import argparse
import gc
from pathlib import Path

import pandas as pd

from src.features.build_features import load_and_build_features
from src.models.lgbm_quantile import (
    extract_cat_categories,
    save_quantile_suite,
    train_quantile_suite,
)


def main() -> None:
    parser = argparse.ArgumentParser(description="Train LightGBM quantile forecasting models.")
    parser.add_argument("--features-path", type=Path, default=Path("data/processed/features.parquet"))
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--interim-dir", type=Path, default=Path("data/interim"))
    parser.add_argument("--models-dir", type=Path, default=Path("artifacts/models"))
    parser.add_argument("--figures-dir", type=Path, default=Path("artifacts/figures"))
    parser.add_argument("--rebuild-features", action="store_true")
    args = parser.parse_args()

    if args.rebuild_features or not args.features_path.exists():
        features = load_and_build_features(
            panel_path=args.panel_path,
            interim_dir=args.interim_dir,
            out_path=args.features_path,
        )
    else:
        features = pd.read_parquet(args.features_path)

    train_df = features[features["split"] == "train"].reset_index(drop=True)
    val_df = features[features["split"] == "validation"].reset_index(drop=True)
    del features
    gc.collect()

    cat_categories = extract_cat_categories(train_df)

    print("Training LightGBM quantile suite (target_mode='raw')...")
    raw_suite = train_quantile_suite(
        train_df=train_df,
        val_df=val_df,
        target_mode="raw",
        cat_categories=cat_categories,
    )
    print(f"Raw validation metrics:    {raw_suite['metrics']}")

    gc.collect()

    print("Training LightGBM quantile suite (target_mode='scaled')...")
    scaled_suite = train_quantile_suite(
        train_df=train_df,
        val_df=val_df,
        target_mode="scaled",
        cat_categories=cat_categories,
    )
    print(f"Scaled validation metrics: {scaled_suite['metrics']}")

    comparison = {
        "raw": raw_suite["metrics"],
        "scaled": scaled_suite["metrics"],
    }

    if scaled_suite["metrics"]["avg_pinball"] < raw_suite["metrics"]["avg_pinball"]:
        winner = scaled_suite
        del raw_suite
    else:
        winner = raw_suite
        del scaled_suite
    gc.collect()

    print(
        f"\nSelected target option: {winner['metrics']['target_mode']} "
        f"(val avg_pinball={winner['metrics']['avg_pinball']:.6f})"
    )

    save_quantile_suite(
        suite=winner,
        comparison=comparison,
        models_dir=args.models_dir,
        figures_dir=args.figures_dir,
    )
    print("\nTop 10 features by mean gain:")
    print(winner["importance"].head(10).to_string(index=False))


if __name__ == "__main__":
    main()
