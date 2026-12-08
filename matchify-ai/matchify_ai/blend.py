"""Mixing real and synthetic training rows.

Real rows get a share of the total weight that grows with how many there are: `share = min(1, n_real / target)`. With
60 real sessions and a target of 600, real data carries 10% of the weight and synthetic 90%; at 600 real sessions
synthetic data stops being used at all. Each row's weight is its group's share divided by the group's size.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def real_share(n_real: int, target: int) -> float:
    if n_real <= 0:
        return 0.0
    return float(min(1.0, n_real / max(target, 1)))


def combine(real: pd.DataFrame, synthetic: pd.DataFrame, target: int) -> tuple[pd.DataFrame, np.ndarray, float]:
    share = real_share(len(real), target)
    if share >= 1.0 or len(synthetic) == 0:
        return real.reset_index(drop=True), np.ones(len(real)), 1.0
    if len(real) == 0:
        return synthetic.reset_index(drop=True), np.ones(len(synthetic)), 0.0
    data = pd.concat([real, synthetic], ignore_index=True)
    weights = np.concatenate([np.full(len(real), share / len(real)), np.full(len(synthetic), (1 - share) / len(synthetic))])
    weights = weights * len(data)  # keep the average weight at 1, which suits sklearn's regularisation
    return data, weights, share
