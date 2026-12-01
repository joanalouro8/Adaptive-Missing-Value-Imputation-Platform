from typing import Callable
import numpy as np
import pandas as pd

FeatureFn = Callable[[pd.DataFrame], float]


def actual_missing_rate(df_missing: pd.DataFrame) -> float:
    return float(df_missing.isna().to_numpy().mean())


def outlier_ratio_iqr(df_missing: pd.DataFrame) -> float:
    valid = df_missing.loc[:, df_missing.count() >= 4]
    if valid.empty:
        return 0.0

    q1 = valid.quantile(0.25)
    q3 = valid.quantile(0.75)
    iqr = q3 - q1

    outliers = (valid < (q1 - 1.5 * iqr)) | (valid > (q3 + 1.5 * iqr))
    return np.count_nonzero(outliers) / np.count_nonzero(valid.notna())


FEATURE_EXTRACTORS: dict[str, FeatureFn] = {
    "actual_missing_rate": actual_missing_rate,
    "outlier_ratio_iqr": outlier_ratio_iqr,
}


def extract_all(df_missing: pd.DataFrame) -> dict[str, float]:
    return {name: float(fn(df_missing)) for name, fn in FEATURE_EXTRACTORS.items()}
