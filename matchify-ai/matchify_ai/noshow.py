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
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, confusion_matrix, f1_score, log_loss, precision_score, recall_score, roc_auc_score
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
    # Having no history is not evidence of risk: such bookings are "Unknown" (see predict), never flagged for it.
    "new_player": lambda v: False,
}

# Marked sessions (attended or missed) a player needs before their risk is assessed at all.
MIN_HISTORY = 1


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


def has_history(rows: pd.DataFrame) -> pd.Series:
    """At least one session marked attended or missed before this booking."""
    present = pd.to_numeric(rows["prior_present"], errors="coerce").fillna(0)
    absent = pd.to_numeric(rows["prior_absent"], errors="coerce").fillna(0)
    return (present + absent) >= MIN_HISTORY


def predict(model: Pipeline, rows: pd.DataFrame) -> list[dict]:
    if rows.empty:
        return []
    known = has_history(rows)
    X = features(rows)
    probs = model.predict_proba(X)[:, 1]
    scaler: StandardScaler = model.named_steps["scale"]
    coefs = model.named_steps["lr"].coef_[0]
    scaled = scaler.transform(X)
    out = []
    for i, (_, row) in enumerate(rows.iterrows()):
        if not bool(known.iloc[i]):
            # No attendance record yet: no estimate rather than a guess, and never a reminder or alert because of it.
            out.append({"booking_id": str(row["booking_id"]), "probability": None, "level": "Unknown",
                        "reasons": ["no attendance record yet"], "send_reminder": False, "alert_owner": False})
            continue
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


# ---------------------------------------------------------------- full evaluation (classification metrics)
def classification_metrics(y: np.ndarray, p: np.ndarray, threshold: float) -> dict:
    """Accuracy and the rest at a decision threshold, with the majority-class baseline to compare against."""
    y = np.asarray(y).astype(int)
    pred = (np.asarray(p) >= threshold).astype(int)
    majority = int(round(y.mean())) if len(y) else 0
    tn, fp, fn, tp = confusion_matrix(y, pred, labels=[0, 1]).ravel()
    out = {
        "rows": int(len(y)),
        "class_distribution": {"showed_up": int((y == 0).sum()), "no_show": int((y == 1).sum())},
        "threshold": round(float(threshold), 3),
        "accuracy": round(float(accuracy_score(y, pred)), 4),
        "majority_baseline_accuracy": round(float((y == majority).mean()), 4),
        "precision_no_show": round(float(precision_score(y, pred, zero_division=0)), 4),
        "recall_no_show": round(float(recall_score(y, pred, zero_division=0)), 4),
        "f1_no_show": round(float(f1_score(y, pred, zero_division=0)), 4),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
    }
    if len(set(y)) == 2:
        out["roc_auc"] = round(float(roc_auc_score(y, p)), 4)
    return out


def split_train_val_test(data: pd.DataFrame, val_share: float = 0.2, test_share: float = 0.2) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Time-ordered: oldest for training, then validation, newest for the test. Rows must be sorted by session time.
    Every feature is computed from history before its own session, so nothing from a later session leaks backwards."""
    n = len(data)
    n_test = max(1, math.ceil(n * test_share))
    n_val = max(1, math.ceil(n * val_share))
    return data.iloc[: n - n_val - n_test], data.iloc[n - n_val - n_test : n - n_test], data.iloc[n - n_test :]


def _candidates() -> dict:
    lr = lambda c, cw: Pipeline([("scale", StandardScaler()), ("lr", LogisticRegression(C=c, class_weight=cw, max_iter=1000))])
    out = {f"logistic C={c}{' balanced' if cw else ''}": lr(c, cw) for c in (0.1, 0.5, 2.0) for cw in (None, "balanced")}
    out["gradient boosting"] = HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, max_leaf_nodes=15, random_state=0)
    return out


def _best_threshold(y: np.ndarray, p: np.ndarray, objective: str = "f1") -> float:
    """On validation only, never the test set. "f1": best F1 for no-shows (who to remind; recall matters).
    "accuracy": best accuracy (the number the 80% target and the majority baseline are about). An F1 threshold on a
    weak model flags many people and can score below "everyone shows up", which is what the old report did."""
    score = (lambda t: f1_score(y, (p >= t).astype(int), zero_division=0)) if objective == "f1" else (lambda t: accuracy_score(y, (p >= t).astype(int)))
    best, best_score = REMINDER_THRESHOLD if objective == "f1" else 0.5, -1.0
    for t in np.arange(0.05, 0.96, 0.01):
        f = score(t)
        if f > best_score + 1e-9:
            best, best_score = float(t), f
    return best


def _history_split(rows: pd.DataFrame, y: np.ndarray, p: np.ndarray, threshold: float) -> dict:
    """Accuracy for players with no marked sessions before (the fallback case) and for those with history."""
    h = has_history(rows).to_numpy()
    part = lambda m: {"rows": int(m.sum()), "accuracy": round(float(accuracy_score(y[m], p[m] >= threshold)), 4) if m.any() else None}
    return {"low_history": part(~h), "with_history": part(h)}


# What the evaluation needs before its numbers mean anything.
MIN_ROWS, MIN_NO_SHOWS = 200, 20
TARGET_ACCURACY = 0.80


def experiment(data: pd.DataFrame, source: str) -> dict:
    """Model selection on validation, one final look at the untouched test set.

    `data`: labelled sessions sorted oldest first (features from before each session). `source` says what the rows are
    ("real" or "synthetic") and is copied into the report, so a synthetic run is never mistaken for a real result.
    """
    y_all = data["no_show"].astype(int) if len(data) else pd.Series(dtype=int)
    report: dict = {"source": source, "rows": int(len(data)), "no_shows": int(y_all.sum()), "target_accuracy": TARGET_ACCURACY}
    if len(data) < MIN_ROWS or y_all.sum() < MIN_NO_SHOWS or y_all.sum() == len(y_all):
        report.update(status="insufficient_data", target_met=False,
                      reason=f"needs at least {MIN_ROWS} labelled sessions with {MIN_NO_SHOWS}+ no-shows; has {len(data)} with {int(y_all.sum())}")
        return report
    train, val, test = split_train_val_test(data)
    if val["no_show"].nunique() < 2 or test["no_show"].nunique() < 2:
        report.update(status="insufficient_data", target_met=False, reason="validation or test period has only one outcome")
        return report
    Xtr, ytr = features(train), train["no_show"].astype(int)
    Xva, yva = features(val), val["no_show"].astype(int).to_numpy()
    tried = []
    for name, model in _candidates().items():
        model.fit(Xtr, ytr)
        p = model.predict_proba(Xva)[:, 1]
        tried.append({"model": name, "val_auc": round(float(roc_auc_score(yva, p)), 4), "val_log_loss": round(float(log_loss(yva, p, labels=[0, 1])), 4)})
    best = max(tried, key=lambda t: (t["val_auc"], -t["val_log_loss"]))
    chosen = _candidates()[best["model"]].fit(Xtr, ytr)
    p_val = chosen.predict_proba(Xva)[:, 1]
    threshold = _best_threshold(yva, p_val, "accuracy")
    f1_threshold = _best_threshold(yva, p_val, "f1")
    validation = classification_metrics(yva, p_val, threshold)
    # Refit on train + validation with the chosen settings, then the test set is used exactly once.
    final = _candidates()[best["model"]].fit(pd.concat([Xtr, features(val)]), pd.concat([ytr, val["no_show"].astype(int)]))
    train_metrics = classification_metrics(pd.concat([ytr, val["no_show"].astype(int)]).to_numpy(), final.predict_proba(pd.concat([Xtr, features(val)]))[:, 1], threshold)
    y_te, p_te = test["no_show"].astype(int).to_numpy(), final.predict_proba(features(test))[:, 1]
    test_metrics = classification_metrics(y_te, p_te, threshold)
    beats_baseline = test_metrics["accuracy"] > test_metrics["majority_baseline_accuracy"]
    report.update(
        status="evaluated",
        split={"train": int(len(train)), "validation": int(len(val)), "test": int(len(test)), "order": "by session time"},
        candidates=tried, chosen=best["model"], validation=validation, train=train_metrics, test=test_metrics,
        threshold_note="test uses the validation threshold with the best accuracy; test_at_f1_threshold uses the one with the best no-show F1",
        test_at_f1_threshold=classification_metrics(y_te, p_te, f1_threshold),
        test_by_history=_history_split(test, y_te, p_te, threshold),
        overfitting_gap=round(train_metrics["accuracy"] - test_metrics["accuracy"], 4),
        # The target counts only on real data and only when it also beats "predict that everyone shows up".
        target_met=bool(source == "real" and test_metrics["accuracy"] > TARGET_ACCURACY and beats_baseline),
        beats_majority_baseline=bool(beats_baseline),
    )
    return report
