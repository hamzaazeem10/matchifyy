"""No-show prediction: the chance a player doesn't turn up for a booking.

Technique (proposal 6.14): logistic regression, as in Bilal's original model, now with the features the proposal lists —
past cancellation rate, booking lead time, time of day, day of week, payment status and reliability — all computed from
what was known before the session. Unlike the original, the classes are not re-weighted, so the output is a real
probability: the 0.50 (reminder) and 0.60 (owner alert) thresholds from the proposal then mean what they say.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

REMINDER_THRESHOLD = 0.50  # proposal: reminder 2 hours before the slot
OWNER_ALERT_THRESHOLD = 0.60  # proposal: tell the owner
MEDIUM_THRESHOLD = 0.40  # Bilal's original "High" cut-off, kept as the start of "Medium"

FEATURES = [
    "log_lead",
    "last_minute",
    "morning",
    "late_night",
    "weekend",
    "prepaid",
    "cash",
    "log_amount",
    "prior_reliability",
    "prior_noshow_rate",
    "prior_cancel_rate",
    "new_player",
]

# What each feature means to a person, when it raises the risk.
EXPLAIN = {
    "log_lead": "booked only a short time ahead",
    "last_minute": "booked in the last 3 hours",
    "morning": "early-morning session",
    "late_night": "late-night session",
    "weekend": "weekend session",
    "prepaid": "not paid in advance",
    "cash": "paying cash at the venue",
    "log_amount": "price of the booking",
    "prior_reliability": "lower reliability so far",
    "prior_noshow_rate": "missed earlier sessions",
    "prior_cancel_rate": "cancels often",
    "new_player": "first booking on Matchify",
}


# When a feature's value is the "risky" side (so a positive contribution really is about this booking).
RISKY = {
    "log_lead": lambda v: v < math.log1p(6),
    "last_minute": lambda v: v == 1,
    "morning": lambda v: v == 1,
    "late_night": lambda v: v == 1,
    "weekend": lambda v: v == 1,
    "prepaid": lambda v: v == 0,
    "cash": lambda v: v == 1,
    "log_amount": lambda v: False,
    "prior_reliability": lambda v: v < 0.7,
    "prior_noshow_rate": lambda v: v > 0.25,
    "prior_cancel_rate": lambda v: v > 0.25,
    "new_player": lambda v: v == 1,
}


def features(df: pd.DataFrame) -> pd.DataFrame:
    lead = pd.to_numeric(df["lead_time_hours"], errors="coerce").fillna(24).clip(0, 24 * 90)
    hour = pd.to_numeric(df["start_hour"], errors="coerce").fillna(18)
    dow = pd.to_numeric(df["dow"], errors="coerce").fillna(3)
    present = pd.to_numeric(df["prior_present"], errors="coerce").fillna(0)
    absent = pd.to_numeric(df["prior_absent"], errors="coerce").fillna(0)
    cancelled = pd.to_numeric(df["prior_cancelled"], errors="coerce").fillna(0)
    total = pd.to_numeric(df["prior_total"], errors="coerce").fillna(0)
    out = pd.DataFrame(
        {
            "log_lead": np.log1p(lead),
            "last_minute": (lead < 3).astype(int),
            "morning": (hour < 10).astype(int),
            "late_night": (hour >= 22).astype(int),
            "weekend": dow.isin([6, 7]).astype(int),
            "prepaid": df["prepaid"].fillna(False).astype(bool).astype(int),
            "cash": (df["payment_method"].fillna("Cash").str.lower() == "cash").astype(int),
            "log_amount": np.log1p(pd.to_numeric(df["amount"], errors="coerce").fillna(0).clip(lower=0)),
            # The same smoothing as the app's reliability score, without ratings: a new player starts near 0.8.
            "prior_reliability": (present + 4) / (present + 2 * absent + 5),
            "prior_noshow_rate": (absent + 0.5) / (present + absent + 3),
            "prior_cancel_rate": (cancelled + 0.2) / (total + 2),
            "new_player": (total == 0).astype(int),
        }
    )
    return out[FEATURES]


def fit(data: pd.DataFrame, weights: np.ndarray | None = None) -> Pipeline:
    model = Pipeline([("scale", StandardScaler()), ("lr", LogisticRegression(C=0.5, max_iter=1000))])
    model.fit(features(data), data["no_show"].astype(int), lr__sample_weight=weights)
    return model


def evaluate(model: Pipeline, data: pd.DataFrame) -> dict:
    y = data["no_show"].astype(int).to_numpy()
    p = model.predict_proba(features(data))[:, 1]
    out = {
        "rows": int(len(y)),
        "no_show_rate": round(float(y.mean()), 3),
        "log_loss": round(float(log_loss(y, p, labels=[0, 1])), 4),
        "brier": round(float(brier_score_loss(y, p)), 4),
    }
    if len(set(y)) == 2:
        out["auc"] = round(float(roc_auc_score(y, p)), 3)
        flagged = p >= REMINDER_THRESHOLD
        out["recall_at_reminder"] = round(float(flagged[y == 1].mean()), 3)
        out["precision_at_reminder"] = round(float(y[flagged].mean()), 3) if flagged.any() else None
    return out


def baseline_metrics(train: pd.DataFrame, test: pd.DataFrame) -> dict:
    """What you'd get by predicting the average no-show rate for everyone."""
    rate = float(np.clip(train["no_show"].mean() if len(train) else 0.2, 0.01, 0.99))
    y = test["no_show"].astype(int).to_numpy()
    p = np.full(len(y), rate)
    return {"log_loss": round(float(log_loss(y, p, labels=[0, 1])), 4), "brier": round(float(brier_score_loss(y, p)), 4)}


def level(p: float) -> str:
    if p >= OWNER_ALERT_THRESHOLD:
        return "High"
    if p >= MEDIUM_THRESHOLD:
        return "Medium"
    return "Low"


def predict(model: Pipeline, rows: pd.DataFrame) -> list[dict]:
    if rows.empty:
        return []
    X = features(rows)
    probs = model.predict_proba(X)[:, 1]
    scaler: StandardScaler = model.named_steps["scale"]
    coefs = model.named_steps["lr"].coef_[0]
    scaled = scaler.transform(X)
    out = []
    for i, (_, row) in enumerate(rows.iterrows()):
        contrib = coefs * scaled[i]
        # Features pushing the risk up, strongest first. "prepaid" raises risk when it's 0 (not paid), etc.
        order = np.argsort(-contrib)
        raw = X.iloc[i]
        reasons = [EXPLAIN[FEATURES[j]] for j in order if contrib[j] > 0.1 and RISKY[FEATURES[j]](raw[FEATURES[j]])][:3]
        p = float(probs[i])
        out.append(
            {
                "booking_id": str(row["booking_id"]),
                "probability": round(p, 3),
                "level": level(p),
                "reasons": reasons,
                "send_reminder": p >= REMINDER_THRESHOLD,
                "alert_owner": p >= OWNER_ALERT_THRESHOLD,
            }
        )
    return out


def split_by_time(real: pd.DataFrame, holdout_share: float = 0.2, minimum: int = 50) -> tuple[pd.DataFrame, pd.DataFrame | None]:
    """The newest sessions become the test set (never shuffled: the model must predict the future, not the past)."""
    if len(real) < minimum:
        return real, None
    n_test = max(10, math.ceil(len(real) * holdout_share))
    test = real.iloc[-n_test:]
    if test["no_show"].nunique() < 2:
        return real, None
    return real.iloc[:-n_test], test
