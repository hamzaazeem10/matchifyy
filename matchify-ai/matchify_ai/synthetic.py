"""Synthetic training data, used only while real data is thin.

Built on Bilal's original generator (legacy/generate_data.py): the same idea of players with a hidden reliability, and
attendance driven by reliability, payment and booking lead time; evenings and weekends busier. It now produces exactly the
columns the real-data queries produce, so real and synthetic rows can be mixed in one training set. A fixed seed keeps
training reproducible.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

SEED = 42


def noshow_rows(n: int = 3000, seed: int = SEED) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    hidden_reliability = rng.beta(6, 2, n)  # most players reliable, some flaky
    prior_total = rng.poisson(6, n)
    prior_absent = rng.binomial(prior_total, np.clip(1 - hidden_reliability, 0.01, 0.9))
    prior_cancelled = rng.binomial(prior_total, 0.08)
    prior_present = np.maximum(prior_total - prior_absent - prior_cancelled, 0)
    lead = np.round(rng.exponential(30, n), 1)
    hours = rng.choice(np.arange(6, 23), n, p=_norm([1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 5, 5, 4, 3]))
    dow = rng.choice(np.arange(1, 8), n, p=_norm([10, 18, 10, 12, 10, 22, 18]))
    method = rng.choice(["Wallet", "Cash", "Bank Transfer"], n, p=[0.45, 0.4, 0.15])
    prepaid = np.where(method == "Cash", rng.random(n) < 0.05, rng.random(n) < 0.95)
    amount = rng.choice([1500, 2000, 2500, 3000, 4000], n).astype(float)

    p_show = (
        hidden_reliability * 0.6
        + prepaid.astype(int) * 0.25
        + (lead > 12).astype(int) * 0.12
        - (hours < 10).astype(int) * 0.08  # early mornings are missed more
    )
    p_show = np.clip(p_show, 0.05, 0.97)
    no_show = (rng.random(n) >= p_show).astype(int)
    return pd.DataFrame(
        {
            "start_hour": hours,
            "dow": dow,
            "lead_time_hours": lead,
            "payment_method": method,
            "prepaid": prepaid,
            "amount": amount,
            "prior_present": prior_present,
            "prior_absent": prior_absent,
            "prior_cancelled": prior_cancelled,
            "prior_total": prior_total,
            "no_show": no_show,
        }
    )


def demand_rows(n_grounds: int = 15, days: int = 90, seed: int = SEED) -> pd.DataFrame:
    """Past slots at synthetic facilities and whether each was booked."""
    rng = np.random.default_rng(seed)
    rows = []
    day_weight = {1: 0.55, 2: 0.8, 3: 0.55, 4: 0.65, 5: 0.75, 6: 1.0, 7: 0.9}
    hour_weight = {h: w for h, w in zip(range(6, 24), [0.15, 0.2, 0.2, 0.2, 0.2, 0.2, 0.25, 0.3, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0, 1.0, 0.9, 0.7, 0.5])}
    sports = ["Futsal", "Cricket", "Padel", "Badminton", "Basketball"]
    for g in range(n_grounds):
        popularity = rng.uniform(0.35, 0.85)
        sport = sports[g % len(sports)]
        for d in range(days):
            dow = (d % 7) + 1
            for hour in range(16 - (g % 4), 24):
                p = popularity * day_weight[dow] * hour_weight[hour]
                rows.append((f"syn{g}", sport, dow, hour, 1.0, 1.0, int(rng.random() < min(p, 0.97))))
    return pd.DataFrame(rows, columns=["ground_key", "sport", "dow", "hour", "hours", "price_ratio", "booked"])


def _norm(weights: list[float]) -> np.ndarray:
    w = np.array(weights, dtype=float)
    return w / w.sum()
