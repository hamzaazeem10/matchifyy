"""No-show evaluation sandbox: SYNTHETIC data only, never used to train or serve a production model.

Ported from the Phase 5 reference script (noshow_phase5.py). Its purpose is to show that the evaluation pipeline
(stratified 60/20/20 split, 5-fold CV on training data, threshold chosen on validation, one final test) can reach a
target when the data carries real signal, and to give the Bayes-optimal ceiling to judge it against. Synthetic accuracy
says nothing about how the model does on real Matchify attendance: that is measured only by `noshow.experiment(real_rows, "real")`, which retraining runs on real attendance and stores as
`accuracy_report` in the model's meta.json. Nothing here is imported by training or prediction.

Generator (as in the reference):
  - a hidden per-person no-show tendency u ~ Beta(2, 4), never shown to the model;
  - observable history drawn from it (previous bookings ~ Poisson(5), previous no-shows ~ Binomial(n, u));
  - lead time, weekend, slot, reminder, deposit, first-time, "confirmed" and average reply time (the last two also
    depend on u, as engagement would; both are known before the session, so they aren't leakage);
  - labels drawn from a sigmoid of a known logit, with the intercept solved so about 32.8% are no-shows.
The Bayes-optimal accuracy (predicting with the true probability) is the ceiling no model can beat on average.

Run: python -m matchify_ai.noshow_sandbox          (three seeds, printed)
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.optimize import brentq
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score, precision_score, recall_score, roc_auc_score
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

SOURCE = "synthetic"
N = 20000
TARGET_NOSHOW_RATE = 0.328
SEEDS = (42, 7, 2026)
LOW_HISTORY = 2  # fewer previous bookings than this = "low history"
# Columns the model may see. The hidden tendency `u` and the true probability `p` are never among them.
OBSERVABLE = ["n_prev", "prev_noshow", "lead_time", "weekend", "slot", "reminder", "deposit", "first_time", "confirmed", "resp_hours"]


def _sigmoid(z):
    return 1 / (1 + np.exp(-z))


def generate(n: int = N, seed: int = 42) -> tuple[pd.DataFrame, float, np.ndarray]:
    """Returns (observable rows with label y, Bayes-optimal accuracy, true probabilities). Reproducible per seed."""
    rng = np.random.default_rng(seed)
    u = rng.beta(2, 4, n)
    n_prev = rng.poisson(5, n)
    prev_noshow = rng.binomial(n_prev, u)
    lead_time = np.clip(rng.exponential(7, n), 0, 60)
    weekend = rng.integers(0, 2, n)
    slot = rng.integers(0, 3, n)  # 0 morning, 1 afternoon, 2 evening
    reminder = rng.integers(0, 2, n)
    deposit = rng.integers(0, 2, n)
    first_time = (n_prev == 0).astype(int)
    confirmed = (rng.random(n) < _sigmoid(1.0 - 4.0 * (u - 0.33))).astype(int)
    resp_hours = np.clip(rng.gamma(2.0, 3.0 + 14.0 * u), 0, 72)
    logit_core = (
        9.0 * (u - 0.33)
        + 0.12 * (lead_time - 7)
        + 0.6 * weekend
        + 0.5 * (slot == 2)
        - 1.4 * reminder
        - 1.6 * deposit
        + 0.9 * first_time
        + 0.08 * lead_time * first_time
        - 1.8 * confirmed
        + 0.10 * (resp_hours - 8)
    )
    b0 = brentq(lambda b: _sigmoid(logit_core + b).mean() - TARGET_NOSHOW_RATE, -15, 15)
    p = _sigmoid(logit_core + b0)
    y = (rng.random(n) < p).astype(int)
    df = pd.DataFrame(dict(n_prev=n_prev, prev_noshow=prev_noshow, lead_time=lead_time, weekend=weekend, slot=slot, reminder=reminder,
                           deposit=deposit, first_time=first_time, confirmed=confirmed, resp_hours=resp_hours, y=y))
    return df, float(np.mean((p > 0.5) == y)), p


def features(df: pd.DataFrame) -> pd.DataFrame:
    """From the observable columns only (as in the reference)."""
    X = pd.DataFrame(index=df.index)
    X["hist_rate"] = (df.prev_noshow + 1) / (df.n_prev + 3)  # smoothed: a low-history player starts near 1/3
    X["n_prev"] = df.n_prev
    X["lead_time"] = df.lead_time
    X["log_lead"] = np.log1p(df.lead_time)
    X["weekend"] = df.weekend
    X["evening"] = (df.slot == 2).astype(int)
    X["afternoon"] = (df.slot == 1).astype(int)
    X["reminder"] = df.reminder
    X["deposit"] = df.deposit
    X["first_time"] = df.first_time
    X["confirmed"] = df.confirmed
    X["resp_hours"] = df.resp_hours
    X["log_resp"] = np.log1p(df.resp_hours)
    X["conf_x_rate"] = df.confirmed * X.hist_rate
    X["lead_x_first"] = df.lead_time * df.first_time
    X["rate_x_hist_len"] = X.hist_rate * np.log1p(df.n_prev)
    return X


def _best_threshold(y, p) -> float:
    """Validation only. Maximises accuracy (the target here); recall and F1 are reported alongside."""
    ts = np.linspace(0.2, 0.8, 61)
    return float(ts[int(np.argmax([accuracy_score(y, p >= t) for t in ts]))])


def _metrics(y, p, t) -> dict:
    pred = (np.asarray(p) >= t).astype(int)
    return {
        "accuracy": round(float(accuracy_score(y, pred)), 4),
        "roc_auc": round(float(roc_auc_score(y, p)), 4) if len(set(y)) == 2 else None,
        "precision": round(float(precision_score(y, pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y, pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y, pred, zero_division=0)), 4),
        "threshold": round(float(t), 2),
    }


def evaluate(seed: int, n: int = N) -> dict:
    df, bayes, _ = generate(n, seed)
    X, y = features(df), df.y
    X_tr, X_tmp, y_tr, y_tmp = train_test_split(X, y, test_size=0.4, stratify=y, random_state=seed)
    X_val, X_te, y_val, y_te = train_test_split(X_tmp, y_tmp, test_size=0.5, stratify=y_tmp, random_state=seed)
    lr = make_pipeline(StandardScaler(), LogisticRegression(C=1.0, max_iter=2000))
    hgb = HistGradientBoostingClassifier(max_depth=4, learning_rate=0.05, max_iter=300, random_state=0)
    cv = StratifiedKFold(5, shuffle=True, random_state=seed)
    cv_acc = {"logistic": round(float(cross_val_score(lr, X_tr, y_tr, cv=cv).mean()), 4), "gradient_boosting": round(float(cross_val_score(hgb, X_tr, y_tr, cv=cv).mean()), 4)}
    lr.fit(X_tr, y_tr)
    hgb.fit(X_tr, y_tr)
    t_lr = _best_threshold(y_val, lr.predict_proba(X_val)[:, 1])
    t_hgb = _best_threshold(y_val, hgb.predict_proba(X_val)[:, 1])
    # The test set is used here, once, after every choice was made on train/validation.
    p_lr = lr.predict_proba(X_te)[:, 1]
    p_hgb = hgb.predict_proba(X_te)[:, 1]
    yte = y_te.to_numpy()
    low = (X_te.n_prev < LOW_HISTORY).to_numpy()
    majority = int(round(y_tr.mean()))  # from training labels, as a deployed baseline would be
    return {
        "source": SOURCE,
        "seed": seed,
        "rows": int(n),
        "no_show_rate": round(float(y.mean()), 4),
        "split": {"train": int(len(y_tr)), "validation": int(len(y_val)), "test": int(len(y_te))},
        "bayes_ceiling_accuracy": round(bayes, 4),
        "majority_baseline_accuracy": round(float(np.mean(yte == majority)), 4),
        "cv_accuracy_train": cv_acc,
        "logistic": _metrics(yte, p_lr, t_lr),
        "gradient_boosting": _metrics(yte, p_hgb, t_hgb),
        "logistic_low_history": {"rows": int(low.sum()), "accuracy": round(float(accuracy_score(yte[low], p_lr[low] >= t_lr)), 4)},
        "logistic_with_history": {"rows": int((~low).sum()), "accuracy": round(float(accuracy_score(yte[~low], p_lr[~low] >= t_lr)), 4)},
    }


def run(seeds=SEEDS, n: int = N) -> list[dict]:
    return [evaluate(s, n) for s in seeds]


if __name__ == "__main__":
    print("SYNTHETIC evaluation sandbox: these numbers describe the generator, not real Matchify attendance.\n")
    for r in run():
        lr, gb = r["logistic"], r["gradient_boosting"]
        print(f"seed {r['seed']}: no-shows {r['no_show_rate']:.3f} | majority {r['majority_baseline_accuracy']:.3f} | Bayes ceiling {r['bayes_ceiling_accuracy']:.3f}")
        print(f"  CV (train) LR {r['cv_accuracy_train']['logistic']:.3f}  HGB {r['cv_accuracy_train']['gradient_boosting']:.3f}")
        print(f"  TEST LR  acc {lr['accuracy']:.3f} auc {lr['roc_auc']:.3f} prec {lr['precision']:.3f} rec {lr['recall']:.3f} f1 {lr['f1']:.3f} (t={lr['threshold']})")
        print(f"  TEST HGB acc {gb['accuracy']:.3f} auc {gb['roc_auc']:.3f} prec {gb['precision']:.3f} rec {gb['recall']:.3f} f1 {gb['f1']:.3f} (t={gb['threshold']})")
        print(f"  LR low-history {r['logistic_low_history']}  with history {r['logistic_with_history']}\n")
