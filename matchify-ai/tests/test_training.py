"""Retraining and the promotion gate: a new model only goes live when it does at least as well on the newest real data."""
import threading
import time

import numpy as np
import pandas as pd
import pytest

import config
from matchify_ai import noshow, registry, synthetic, training


@pytest.fixture(autouse=True)
def fresh_models(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "MODEL_DIR", tmp_path)
    monkeypatch.setattr(training.db, "configured", lambda: False)  # these tests feed their own "real" data


def real_sessions(n=400, seed=3):
    """Stands in for the database's attendance history (oldest first)."""
    return synthetic.noshow_rows(n, seed=seed)


def test_without_a_database_models_train_on_synthetic_data():
    trained = training.bootstrap()
    assert trained == list(training.MODELS)
    meta = registry.meta("noshow", registry.current_version("noshow"))
    assert meta["data"] == {"real_rows": 0, "synthetic_rows": 3000, "real_share": 0.0, "no_show_rate_real": None}
    assert meta["decision"] == "promoted: first model"
    assert training.bootstrap() == []  # nothing to do once every model is live


def test_no_new_real_data_keeps_the_live_model():
    first = training.train_noshow("test")
    second = training.train_noshow("test")
    assert first["promoted"] and not second["promoted"]
    assert registry.current_version("noshow") == first["version"]
    assert "no new real sessions" in second["decision"]


def test_real_data_is_blended_in_and_tested_on_the_newest_sessions(monkeypatch):
    monkeypatch.setattr(training, "_real", lambda sql, params=None: real_sessions())
    meta = training.train_noshow("test")
    assert meta["promoted"]
    assert meta["data"]["real_rows"] == 400
    assert meta["data"]["real_share"] == pytest.approx(400 / 600, abs=0.001)
    assert meta["metrics"]["evaluated_on"] == "the newest 80 real sessions (not used for training)"
    assert meta["metrics"]["candidate"]["log_loss"] < meta["metrics"]["baseline"]["log_loss"]


def test_a_worse_model_is_not_promoted(monkeypatch):
    monkeypatch.setattr(training, "_real", lambda sql, params=None: real_sessions())
    good = training.train_noshow("test")
    real_fit = noshow.fit

    def broken_fit(data, weights=None):  # learns the opposite of what happened
        return real_fit(data.assign(no_show=1 - data["no_show"]), weights)

    monkeypatch.setattr(noshow, "fit", broken_fit)
    bad = training.train_noshow("test")
    assert not bad["promoted"]
    assert bad["metrics"]["candidate"]["log_loss"] > bad["metrics"]["live"]["log_loss"]
    assert registry.current_version("noshow") == good["version"]
    assert [h["version"] for h in registry.history("noshow")] == [bad["version"], good["version"]]  # every attempt is kept


def test_chatbot_learns_from_labelled_real_questions(monkeypatch):
    labelled = pd.DataFrame({"text": ["slot ka rate kya hai bhai"] * 3 + ["xyzzy plugh"] * 3, "intent": ["pricing"] * 3 + ["not_an_intent"] * 3})
    monkeypatch.setattr(training, "_real", lambda sql, params=None: labelled)
    monkeypatch.setattr(training.db, "configured", lambda: True)
    meta = training.train_chatbot("test")
    assert meta["data"]["real_rows"] == 3  # unknown topics are dropped
    assert meta["data"]["real_share"] <= 0.7


def test_retraining_runs_one_at_a_time_in_the_background():
    done, finish = [], threading.Event()

    def on_done():
        finish.wait(60)  # still running until the second request has been answered, however fast this machine is
        done.append(1)

    job = training.Job()
    first = job.start(["recommend"], "test", on_done)
    second = job.start(["recommend"], "test", lambda: None)
    finish.set()
    assert first["accepted"] is True and first["status"] == "running"
    assert second["accepted"] is False and second["status"] == "running"
    for _ in range(100):
        if job.state["status"] != "running":
            break
        time.sleep(0.05)
    assert job.state["status"] == "finished" and done == [1]
    assert job.state["results"]["recommend"]["promoted"] is True


def test_a_retraining_that_ends_at_once_is_still_answered_as_started(monkeypatch):
    class Immediate:
        def __init__(self, target, **_):
            self.start = target

    monkeypatch.setattr(training.threading, "Thread", Immediate)
    monkeypatch.setitem(training.TRAINERS, "recommend", lambda reason: {"version": "v1", "promoted": True, "decision": "promoted"})
    job = training.Job()
    answer = job.start(["recommend"], "test", lambda: None)
    assert answer["accepted"] is True and answer["status"] == "running"
    assert job.state["status"] == "finished"


def test_synthetic_training_off_waits_for_enough_real_data(monkeypatch):
    monkeypatch.setattr(config, "SYNTHETIC_TRAINING", False)
    monkeypatch.setattr(training, "_real", lambda sql, params=None: real_sessions(120))  # below the 200-row minimum
    meta = training.train_noshow("test")
    assert not meta["promoted"]
    assert "synthetic training is off" in meta["decision"]
    assert registry.current_version("noshow") is None  # nothing served: the app's rule-based answers are used

    monkeypatch.setattr(training, "_real", lambda sql, params=None: real_sessions(400))
    meta = training.train_noshow("test")
    assert meta["promoted"]
    assert meta["data"]["synthetic_rows"] == 0 and meta["data"]["real_rows"] == 400


def test_a_model_that_learnt_from_synthetic_rows_is_not_served_when_switched_off(monkeypatch):
    import app

    training.train_noshow("test")  # no database: synthetic only
    app.reload_models()
    assert "noshow" in app._models
    monkeypatch.setattr(config, "SYNTHETIC_TRAINING", False)
    app.reload_models()
    assert "noshow" not in app._models
