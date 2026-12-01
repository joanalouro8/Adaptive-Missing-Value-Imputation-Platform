"""Candidate imputers and the distance metrics used to score them."""

from typing import Callable

import numpy as np
import pandas as pd

ImputerFn = Callable[[pd.DataFrame], pd.DataFrame]
MetricFn = Callable[[pd.DataFrame, pd.DataFrame, np.ndarray], float]


def mean(df_missing: pd.DataFrame) -> pd.DataFrame:
    return df_missing.fillna(df_missing.mean())


def median(df_missing: pd.DataFrame) -> pd.DataFrame:
    return df_missing.fillna(df_missing.median())


IMPUTER_REGISTRY: dict[str, ImputerFn] = {
    "mean": mean,
    "median": median,
}


def rmse(original: pd.DataFrame, imputed: pd.DataFrame, mask: np.ndarray) -> float:
    errors = imputed.to_numpy(dtype=float)[mask] - original.to_numpy(dtype=float)[mask]
    return float(np.sqrt(np.mean(errors**2)))


DISTANCE_METRICS: dict[str, MetricFn] = {
    "RMSE": rmse,
}
