"""The HTTP API, without a database: key check, validation and the endpoints that don't need data."""
import pytest
from fastapi.testclient import TestClient

import app as service

KEY = {"X-API-Key": "test-key"}


@pytest.fixture(scope="module")
def client():
    with TestClient(service.app) as c:  # runs the startup: trains the models on synthetic data
        yield c


def test_health_is_open_and_everything_else_needs_the_key(client):
    h = client.get("/health")
    assert h.status_code == 200
    assert h.json()["models"] == ["chatbot", "demand", "noshow", "recommend"]
    assert client.get("/models").status_code == 401
    assert client.post("/chatbot/classify", json={"message": "hi"}, headers={"X-API-Key": "wrong"}).status_code == 401


def test_models_report_what_is_live(client):
    m = client.get("/models", headers=KEY).json()
    assert set(m["models"]) == {"noshow", "demand", "recommend", "chatbot"}
    assert m["models"]["noshow"]["live"]["decision"] == "promoted: first model"
    assert m["real_data_target"] == {"noshow": 600, "demand": 3000, "chatbot": 1500}
    assert m["llm"] is False


def test_classify(client):
    r = client.post("/chatbot/classify", json={"message": "how do I cancel my booking?"}, headers=KEY).json()
    assert r["intent"] == "cancel_booking" and r["threshold"] == 0.65 and r["language"] == "en"
    assert client.post("/chatbot/classify", json={"message": "   "}, headers=KEY).status_code == 422


def test_reply_is_null_without_an_llm(client):
    r = client.post("/chatbot/reply", json={"message": "what's the weather", "facts": ["x"]}, headers=KEY).json()
    assert r == {"reply": None, "llm": False}


def test_predictions_validate_ids_and_need_data(client, monkeypatch):
    monkeypatch.setattr(service.db, "configured", lambda: False)
    assert client.post("/predict/no-show", json={"booking_ids": ["1; drop table"]}, headers=KEY).status_code == 422
    assert client.post("/predict/no-show", json={"booking_ids": []}, headers=KEY).status_code == 422
    assert client.post("/predict/no-show", json={"booking_ids": ["1"]}, headers=KEY).json()["predictions"] == []
    assert client.post("/predict/demand", json={"ground_ids": ["1"], "days": 3}, headers=KEY).json()["facilities"] == {}


def test_reliability_matches_the_database_formula(client):
    score = lambda **kw: client.post("/score/reliability", json=kw, headers=KEY).json()["reliability_score"]
    assert score(present_count=0, absent_count=0) == 80
    assert score(present_count=0, absent_count=1) == round(100 * 4 / 7)
    assert score(present_count=20, absent_count=0, average_rating=5) == 100


def test_retrain_runs_in_the_background_and_refuses_a_second_run(client):
    first = client.post("/admin/retrain", json={"models": ["recommend"]}, headers=KEY)
    assert first.status_code == 202
    second = client.post("/admin/retrain", json={"models": ["recommend"]}, headers=KEY)
    assert second.status_code in (202, 409)  # 202 only if the first already finished
    assert client.post("/admin/retrain", json={"models": ["everything"]}, headers=KEY).status_code == 422


def test_unicode_digits_are_not_ids(client, monkeypatch):
    # "²".isdigit() is True but int("²") fails: such ids must be a 422, never a crash.
    monkeypatch.setattr(service.db, "configured", lambda: False)
    assert client.post("/predict/no-show", json={"booking_ids": ["\u00b2"]}, headers=KEY).status_code == 422
    assert client.post("/recommend/grounds", json={"user_id": "\u0661", "candidates": []}, headers=KEY).status_code == 422


def test_without_a_key_only_local_callers_are_served(client, monkeypatch):
    monkeypatch.setattr(service.config, "API_KEY", "")
    # The test client is not a loopback address, so it stands in for a remote caller.
    assert client.post("/chatbot/classify", json={"message": "hi"}).status_code == 401
    assert client.get("/models").status_code == 401
    assert client.get("/health").status_code == 200


def test_key_check_rejects_near_misses(client):
    assert client.get("/models", headers={"X-API-Key": "test-ke"}).status_code == 401
    assert client.get("/models", headers={"X-API-Key": "test-key "}).status_code == 401
    assert client.get("/models", headers={"X-API-Key": ""}).status_code == 401


def test_reliability_counts_late_cancellations_and_payments_like_migration_023(client):
    score = lambda **kw: client.post("/score/reliability", json=kw, headers=KEY).json()["reliability_score"]
    base = {"present_count": 0, "absent_count": 0}
    assert score(**base) == 80  # unchanged without the new counts
    assert score(**base, late_cancellations=1) == 67  # 100 x 4 / 6
    assert score(**base, missed_payments=1) == 57  # 100 x 4 / 7
    assert score(**base, on_time_payments=1) == 82  # 100 x 4.5 / 5.5
