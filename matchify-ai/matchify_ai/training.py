"""Retraining: real data from the database, topped up with synthetic data while real data is thin, and a gate that only
puts a new model live when it does at least as well as the live one on recent real data.

Each model: build the training set -> fit a candidate -> score candidate, live model and a naive baseline on the newest
real data (held out, never trained on) -> promote or keep -> if promoted, refit on all data -> save with its report.
"""
from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timezone
from typing import Callable

import numpy as np
import pandas as pd

import config
from . import blend, chatbot, db, demand, noshow, queries, recommend, registry, synthetic

log = logging.getLogger("matchify.ai.training")

MODELS = ("noshow", "demand", "recommend", "chatbot")
# Bump when a model's features change: a live model with an older format is always replaced.
FORMAT = {"noshow": 2, "demand": 2, "recommend": 2, "chatbot": 2}
TOLERANCE = {"noshow": 0.002, "demand": 0.002, "chatbot": 0.01}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _real(sql: str, params: dict | None = None) -> pd.DataFrame:
    if not db.configured():
        return pd.DataFrame()
    try:
        return db.frame(sql, params, timeout_ms=120_000)
    except Exception:
        # Without the database a run can't learn anything new; the gate below then keeps the live model.
        log.exception("couldn't read training data")
        return pd.DataFrame()


def _report(name: str, version: str, reason: str, **kw) -> dict:
    return {"model": name, "version": version, "format": FORMAT[name], "trained_at": _now(), "reason": reason, **kw}


def _live(name: str):
    loaded = registry.load(name)
    if not loaded:
        return None, None
    artifact, meta = loaded
    if meta.get("format") != FORMAT[name]:
        return None, meta
    return artifact, meta


# ---------------------------------------------------------------- no-show
def _skip(name: str, version: str, reason: str, real_rows: int) -> dict:
    """Synthetic training is off and real data is still too thin: no model, recorded as an attempt with its reason."""
    need = config.MIN_REAL_ROWS[name]
    meta = {
        "version": version, "reason": reason, "promoted": False,
        "decision": f"not trained: synthetic training is off and there are {real_rows} real rows (needs {need})",
        "data": {"real_rows": real_rows, "synthetic_rows": 0, "real_share": 1.0},
    }
    log.info("%s: %s", name, meta["decision"])
    return meta


def train_noshow(reason: str) -> dict:
    version = registry.new_version()
    real = _real(queries.NOSHOW_TRAINING)
    if not config.SYNTHETIC_TRAINING and len(real) < config.MIN_REAL_ROWS["noshow"]:
        return _skip("noshow", version, reason, len(real))
    syn = synthetic.noshow_rows() if config.SYNTHETIC_TRAINING else synthetic.noshow_rows().iloc[0:0]
    train_real, test_real = noshow.split_by_time(real) if len(real) else (real, None)
    data, weights, share = blend.combine(train_real, syn, config.REAL_DATA_TARGET["noshow"])
    candidate = noshow.fit(data, weights)
    live, live_meta = _live("noshow")

    metrics: dict = {}
    # Full classification evaluation (accuracy, precision, recall, F1, confusion matrix, ROC-AUC, majority baseline) on
    # real sessions only, with a time-ordered train/validation/test split; "insufficient_data" until there are enough.
    metrics["accuracy_report"] = noshow.experiment(real, "real")
    if test_real is not None:
        metrics["evaluated_on"] = f"the newest {len(test_real)} real sessions (not used for training)"
        metrics["candidate"] = noshow.evaluate(candidate, test_real)
        metrics["baseline"] = noshow.baseline_metrics(train_real, test_real)
        if live is not None:
            metrics["live"] = noshow.evaluate(live, test_real)
        better = live is None or metrics["candidate"]["log_loss"] <= metrics["live"]["log_loss"] + TOLERANCE["noshow"]
        decision = "promoted: scores at least as well as the live model on recent real sessions" if better else "kept the live model: the new one scored worse on recent real sessions"
    else:
        syn_test = synthetic.noshow_rows(800, seed=7)
        metrics["evaluated_on"] = "synthetic sessions (not enough real attendance yet for a fair test)"
        metrics["candidate"] = noshow.evaluate(candidate, syn_test)
        grew = live_meta is None or len(real) > live_meta.get("data", {}).get("real_rows", -1)
        better = live is None or grew
        decision = "promoted: more real data than the live model" if better and live is not None else ("promoted: first model" if better else "kept the live model: no new real sessions since it was trained")

    final = candidate
    if better and test_real is not None:
        all_data, all_weights, share = blend.combine(real, syn, config.REAL_DATA_TARGET["noshow"])
        final = noshow.fit(all_data, all_weights)
    meta = _report(
        "noshow", version, reason,
        data={"real_rows": int(len(real)), "synthetic_rows": int(len(syn)) if share < 1 else 0, "real_share": round(share, 3),
              "no_show_rate_real": round(float(real["no_show"].mean()), 3) if len(real) else None},
        metrics=metrics, promoted=bool(better), decision=decision,
    )
    registry.save("noshow", version, final, meta)
    if better:
        registry.promote("noshow", version)
    return meta


# ---------------------------------------------------------------- demand
def train_demand(reason: str) -> dict:
    version = registry.new_version()
    raw = _real(queries.DEMAND_TRAINING, {"days": 180})
    real = demand.prepare(raw) if len(raw) else pd.DataFrame(columns=["ground_key", "sport", "dow", "hour", "hours", "price_ratio", "booked", "slot_date"])
    if not config.SYNTHETIC_TRAINING and len(real) < config.MIN_REAL_ROWS["demand"]:
        return _skip("demand", version, reason, len(real))
    syn = synthetic.demand_rows() if config.SYNTHETIC_TRAINING else synthetic.demand_rows().iloc[0:0]
    train_real, test_real = demand.split_by_time(real) if len(real) else (real, None)
    cols = ["ground_key", "sport", "dow", "hour", "hours", "price_ratio", "booked"]
    data, weights, share = blend.combine(train_real[cols], syn[cols], config.REAL_DATA_TARGET["demand"])
    candidate = demand.fit(data, weights)
    live, live_meta = _live("demand")

    metrics: dict = {}
    if test_real is not None:
        metrics["evaluated_on"] = f"the newest {test_real['slot_date'].nunique()} days of real slots (not used for training)"
        metrics["candidate"] = demand.evaluate(candidate, test_real)
        metrics["baseline"] = demand.baseline_metrics(train_real, test_real)
        if live is not None:
            metrics["live"] = demand.evaluate(live, test_real)
        better = live is None or metrics["candidate"]["log_loss"] <= metrics["live"]["log_loss"] + TOLERANCE["demand"]
        decision = "promoted: scores at least as well as the live model on recent real slots" if better else "kept the live model: the new one scored worse on recent real slots"
    else:
        metrics["evaluated_on"] = "synthetic slots (not enough real history yet for a fair test)"
        metrics["candidate"] = demand.evaluate(candidate, synthetic.demand_rows(5, 28, seed=7))
        grew = live_meta is None or len(real) > live_meta.get("data", {}).get("real_rows", -1)
        better = live is None or grew
        decision = "promoted: more real data than the live model" if better and live is not None else ("promoted: first model" if better else "kept the live model: no new real slots since it was trained")

    final = candidate
    if better and test_real is not None:
        all_data, all_weights, share = blend.combine(real[cols], syn[cols], config.REAL_DATA_TARGET["demand"])
        final = demand.fit(all_data, all_weights)
    meta = _report(
        "demand", version, reason,
        data={"real_rows": int(len(real)), "synthetic_rows": int(len(syn)) if share < 1 else 0, "real_share": round(share, 3),
              "real_days": int(real["slot_date"].nunique()) if len(real) else 0},
        metrics=metrics, promoted=bool(better), decision=decision,
    )
    registry.save("demand", version, final, meta)
    if better:
        registry.promote("demand", version)
    return meta


# ---------------------------------------------------------------- recommendations
def train_recommend(reason: str) -> dict:
    version = registry.new_version()
    interactions = _real(queries.INTERACTIONS)
    artifact = recommend.fit(interactions)
    evaluation = recommend.evaluate(interactions) if len(interactions) else None
    meta = _report(
        "recommend", version, reason,
        data={"real_rows": int(len(interactions)), "players": artifact["users"], "facilities": len(artifact["grounds"]), "synthetic_rows": 0, "real_share": 1.0 if len(interactions) else 0.0},
        metrics={"evaluated_on": "each player's latest facility, hidden" if evaluation else "not enough players with two or more facilities yet", "candidate": evaluation},
        promoted=True,
        decision="promoted: similarities recomputed from the latest bookings (new players and facilities are served by the content-based part in the meantime)",
    )
    registry.save("recommend", version, artifact, meta)
    registry.promote("recommend", version)
    return meta


# ---------------------------------------------------------------- chatbot
def train_chatbot(reason: str) -> dict:
    version = registry.new_version()
    seed = chatbot.seed_examples()
    real = _real(queries.CHATBOT_TRAINING) if db.configured() else pd.DataFrame(columns=["text", "intent"])
    real = real[real["intent"].isin(seed["intent"].unique())] if len(real) else real
    seed_train, seed_test = chatbot.split(seed)
    # Real questions grow in weight, but the hand-written examples always keep at least 30% so no topic is forgotten.
    share = min(0.7, blend.real_share(len(real), config.REAL_DATA_TARGET["chatbot"]))
    data = pd.concat([seed_train, real], ignore_index=True) if len(real) else seed_train.reset_index(drop=True)
    weights = None
    if len(real):
        weights = np.concatenate([np.full(len(seed_train), (1 - share) / len(seed_train)), np.full(len(real), share / len(real))]) * len(data)
    candidate = chatbot.fit(data, weights)
    live, _ = _live("chatbot")
    metrics = {"evaluated_on": f"{len(seed_test)} held-out example questions", "candidate": chatbot.evaluate(candidate, seed_test)}
    if live is not None:
        metrics["live"] = chatbot.evaluate(live, seed_test)
    better = live is None or metrics["candidate"]["macro_f1"] >= metrics["live"]["macro_f1"] - TOLERANCE["chatbot"]
    final = chatbot.fit(pd.concat([seed, real], ignore_index=True)) if better else candidate
    meta = _report(
        "chatbot", version, reason,
        data={"real_rows": int(len(real)), "synthetic_rows": int(len(seed)), "real_share": round(share, 3), "intents": int(seed["intent"].nunique())},
        metrics=metrics, promoted=bool(better),
        decision=("promoted: first model" if live is None else "promoted: understands the held-out questions at least as well") if better else "kept the live model: the new one understood the held-out questions less well",
    )
    registry.save("chatbot", version, final, meta)
    if better:
        registry.promote("chatbot", version)
    return meta


TRAINERS: dict[str, Callable[[str], dict]] = {"noshow": train_noshow, "demand": train_demand, "recommend": train_recommend, "chatbot": train_chatbot}


# ---------------------------------------------------------------- jobs
class Job:
    """One retraining run at a time, in the background, so predictions keep being served while it runs."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.state: dict = {"status": "idle"}

    def start(self, names: list[str], reason: str, on_done: Callable[[], None]) -> dict:
        if not self.lock.acquire(blocking=False):
            return {**self.state, "accepted": False}
        started = {"status": "running", "models": names, "reason": reason, "started_at": _now()}
        self.state = started

        def run() -> None:
            results, errors = {}, {}
            t0 = time.time()
            try:
                for n in names:
                    try:
                        results[n] = TRAINERS[n](reason)
                    except Exception as exc:  # one failing model doesn't stop the others
                        log.exception("retraining %s failed", n)
                        errors[n] = str(exc)[:300]
                on_done()
            finally:
                self.state = {
                    "status": "failed" if errors and not results else "finished",
                    "models": names, "reason": reason, "started_at": self.state.get("started_at"), "finished_at": _now(),
                    "seconds": round(time.time() - t0, 1),
                    "results": {n: {"version": r["version"], "promoted": r["promoted"], "decision": r["decision"]} for n, r in results.items()},
                    "errors": errors,
                }
                self.lock.release()

        threading.Thread(target=run, name="retrain", daemon=True).start()
        # Not self.state: a quick run may have finished, and replaced it, by now.
        return {**started, "accepted": True}


def bootstrap() -> list[str]:
    """Trains any model that has no live version yet (first start, or a feature change). Synchronous."""
    trained = []
    for n in MODELS:
        live, _ = _live(n)
        if live is None:
            try:
                TRAINERS[n]("first start")
                trained.append(n)
            except Exception:
                log.exception("initial training of %s failed", n)
    return trained
