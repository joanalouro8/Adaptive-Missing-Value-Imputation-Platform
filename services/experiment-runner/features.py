from typing import Callable

import numpy as np
import pandas as pd

FeatureFn = Callable[[pd.DataFrame], float]

def n_rows_log10(df_missing: pd.DataFrame) -> float:
    return float(np.log10(max(len(df_missing), 1)))


def n_cols_log10(df_missing: pd.DataFrame) -> float:
    return float(np.log10(max(df_missing.shape[1], 1)))


def cols_per_row(df_missing: pd.DataFrame) -> float:
    return df_missing.shape[1] / max(len(df_missing), 1)


def actual_missing_rate(df_missing: pd.DataFrame) -> float:
    return float(df_missing.isna().to_numpy().mean())


def rows_with_missing_ratio(df_missing: pd.DataFrame) -> float:
    return float(df_missing.isna().any(axis=1).mean())


def outlier_ratio_iqr(df_missing: pd.DataFrame) -> float:
    valid = df_missing.loc[:, df_missing.count() >= 4]
    observed = np.count_nonzero(valid.notna())
    if valid.empty or observed == 0:
        return 0.0
    q1 = valid.quantile(0.25)
    q3 = valid.quantile(0.75)
    iqr = q3 - q1
    outliers = (valid < (q1 - 1.5 * iqr)) | (valid > (q3 + 1.5 * iqr))
    return np.count_nonzero(outliers) / observed


def mean_abs_skewness(df_missing: pd.DataFrame) -> float:
    skew = df_missing.skew(skipna=True).abs().dropna()
    return float(skew.mean()) if len(skew) else 0.0


def mean_kurtosis(df_missing: pd.DataFrame) -> float:
    kurt = df_missing.kurt(skipna=True).dropna()
    return float(kurt.mean()) if len(kurt) else 0.0


def mean_unique_ratio(df_missing: pd.DataFrame) -> float:
    counts = df_missing.count()
    ratios = (df_missing.nunique() / counts.replace(0, np.nan)).dropna()
    return float(ratios.mean()) if len(ratios) else 0.0




def mean_abs_correlation(df_missing: pd.DataFrame) -> float:
    if df_missing.shape[1] < 2:
        return 0.0
    corr = df_missing.corr(min_periods=3).abs().to_numpy()
    off_diagonal = corr[~np.eye(len(corr), dtype=bool)]
    off_diagonal = off_diagonal[np.isfinite(off_diagonal)]
    return float(off_diagonal.mean()) if off_diagonal.size else 0.0


def pca_components_95_ratio(df_missing: pd.DataFrame) -> float:
    data = df_missing.loc[:, df_missing.std() > 0]
    if data.shape[1] < 2 or len(data) < 3:
        return 1.0
    z = (data - data.mean()) / data.std()
    z = z.fillna(0.0).to_numpy() 
    variances = np.linalg.svd(z, compute_uv=False) ** 2
    if variances.sum() == 0:
        return 1.0
    explained = np.cumsum(variances) / variances.sum()
    needed = int(np.searchsorted(explained, 0.95) + 1)
    return needed / data.shape[1]


FEATURE_EXTRACTORS: dict[str, FeatureFn] = {
    "n_rows_log10": n_rows_log10,
    "n_cols_log10": n_cols_log10,
    "cols_per_row": cols_per_row,
    "actual_missing_rate": actual_missing_rate,
    "rows_with_missing_ratio": rows_with_missing_ratio,
    "outlier_ratio_iqr": outlier_ratio_iqr,
    "mean_abs_skewness": mean_abs_skewness,
    "mean_kurtosis": mean_kurtosis,
    "mean_unique_ratio": mean_unique_ratio,
    "mean_abs_correlation": mean_abs_correlation,
    "pca_components_95_ratio": pca_components_95_ratio,
}


def extract_all(df_missing: pd.DataFrame) -> dict[str, float]:
    result = {}
    for name, fn in FEATURE_EXTRACTORS.items():
        value = float(fn(df_missing))
        result[name] = value if np.isfinite(value) else 0.0
    return result
