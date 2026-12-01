from typing import Callable

import numpy as np
import pandas as pd

MissingnessFn = Callable[
    [pd.DataFrame, float, np.random.Generator], tuple[pd.DataFrame, np.ndarray]
]


def mcar(
    df: pd.DataFrame, rate: float, rng: np.random.Generator
) -> tuple[pd.DataFrame, np.ndarray]:

    observed = df.notna().to_numpy()
    mask = (rng.random(df.shape) < rate) & observed

    all_wiped = observed.any(axis=0) & ~mask.any(axis=0)
    for j in np.flatnonzero(all_wiped):
        keep = rng.choice(np.flatnonzero(observed[:, j]))
        mask[keep, j] = False

    return df.mask(mask), mask


MISSINGNESS_REGISTRY: dict[str, MissingnessFn] = {
    "MCAR": mcar,
}
