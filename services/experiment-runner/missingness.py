from typing import Callable

import numpy as np
import pandas as pd

MissingnessFn = Callable[
    [pd.DataFrame, float, np.random.Generator], tuple[pd.DataFrame, np.ndarray]
]


def mcar(
    df: pd.DataFrame, rate: float, rng: np.random.Generator
) -> tuple[pd.DataFrame, np.ndarray]:
    """Missing Completely At Random: every observed cell is hidden with probability `rate`."""
    observed = df.notna().to_numpy()
    mask = (rng.random(df.shape) < rate) & observed

    still_visible = observed & ~mask
    fully_hidden = observed.any(axis=0) & ~still_visible.any(axis=0)
    for j in np.flatnonzero(fully_hidden):
        keep = rng.choice(np.flatnonzero(observed[:, j]))
        mask[keep, j] = False

    return df.mask(mask), mask


MISSINGNESS_REGISTRY: dict[str, MissingnessFn] = {
    "MCAR": mcar,
}
