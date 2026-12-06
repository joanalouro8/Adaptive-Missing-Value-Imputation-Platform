import sys
import warnings
from typing import Callable

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.exceptions import ConvergenceWarning
from sklearn.experimental import enable_iterative_imputer  
from sklearn.impute import IterativeImputer, KNNImputer
from sklearn.linear_model import BayesianRidge

ImputerFn = Callable[[pd.DataFrame], pd.DataFrame]
MetricFn = Callable[[pd.DataFrame, pd.DataFrame, np.ndarray], float]

SEED = 0

N_JOBS = None if sys.platform == "emscripten" else -1


def mean(df_missing: pd.DataFrame) -> pd.DataFrame:
    return df_missing.fillna(df_missing.mean())


def median(df_missing: pd.DataFrame) -> pd.DataFrame:
    return df_missing.fillna(df_missing.median())


def _apply_sklearn(imputer, df_missing: pd.DataFrame) -> pd.DataFrame:
    out = df_missing.astype(float).copy()
    usable = [c for c in out.columns if out[c].notna().any()]
    if usable and out[usable].isna().any().any():
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", ConvergenceWarning)
            out[usable] = imputer.fit_transform(out[usable])
    return out


def knn(df_missing: pd.DataFrame) -> pd.DataFrame:
    return _apply_sklearn(KNNImputer(n_neighbors=5), df_missing)


def iterative(df_missing: pd.DataFrame) -> pd.DataFrame:
    return _apply_sklearn(
        IterativeImputer(estimator=BayesianRidge(), max_iter=10, random_state=SEED),
        df_missing,
    )


def missforest(df_missing: pd.DataFrame) -> pd.DataFrame:
    forest = RandomForestRegressor(n_estimators=50, random_state=SEED, n_jobs=N_JOBS)
    return _apply_sklearn(
        IterativeImputer(estimator=forest, max_iter=5, random_state=SEED),
        df_missing,
    )


IMPUTER_REGISTRY: dict[str, ImputerFn] = {
    "mean": mean,
    "median": median,
    "knn": knn,
    "iterative": iterative,
    "missforest": missforest,
}


def rmse(original: pd.DataFrame, imputed: pd.DataFrame, mask: np.ndarray) -> float:
    errors = imputed.to_numpy(dtype=float)[mask] - original.to_numpy(dtype=float)[mask]
    return float(np.sqrt(np.mean(errors**2)))


def nrmse(original: pd.DataFrame, imputed: pd.DataFrame, mask: np.ndarray) -> float:
    true = original.to_numpy(dtype=float)
    pred = imputed.to_numpy(dtype=float)
    per_column = []
    for j in range(true.shape[1]):
        hidden = mask[:, j]
        spread = np.nanstd(true[:, j])
        if not hidden.any() or not np.isfinite(spread) or spread == 0:
            continue
        error = np.sqrt(np.mean((pred[hidden, j] - true[hidden, j]) ** 2))
        per_column.append(error / spread)
    return float(np.mean(per_column)) if per_column else float("nan")


DISTANCE_METRICS: dict[str, MetricFn] = {
    "RMSE": rmse,
    "NRMSE": nrmse,
}
