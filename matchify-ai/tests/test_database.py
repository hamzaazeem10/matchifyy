"""Against a real Matchify database (read-only). Skipped unless MATCHIFY_TEST_DATABASE_URL is set, e.g.
MATCHIFY_TEST_DATABASE_URL=postgresql://postgres@localhost:54329/mdev pytest tests/test_database.py"""
import os

import pytest

from matchify_ai import db, queries

pytestmark = pytest.mark.skipif(not os.environ.get("MATCHIFY_TEST_DATABASE_URL"), reason="no test database")


def test_the_connection_is_read_only():
    with db.connect() as conn:
        with pytest.raises(Exception, match="read-only"):
            conn.execute("CREATE TEMP TABLE should_fail (x int)")


@pytest.mark.parametrize("sql,params", [
    (queries.NOSHOW_TRAINING, None),
    (queries.DEMAND_TRAINING, {"days": 180}),
    (queries.INTERACTIONS, None),
    (queries.CHATBOT_TRAINING, None),
    (queries.COUNTS, None),
])
def test_training_queries_run(sql, params):
    db.frame(sql, params)


def test_noshow_features_use_only_earlier_sessions():
    df = db.frame(queries.NOSHOW_BASE + "SELECT user_id, prior_total FROM hist ORDER BY start_local, booking_id")
    if df.empty:
        pytest.skip("no bookings yet")
    assert (df.groupby("user_id").head(1)["prior_total"] == 0).all()  # a player's first booking has no history
    assert (df.groupby("user_id")["prior_total"].diff().dropna() == 1).all()  # each later one counts only those before it


def test_serving_through_the_api():
    from fastapi.testclient import TestClient

    import app as service

    with TestClient(service.app) as c:
        ids = db.frame("SELECT booking_id::text AS id FROM bookings ORDER BY booking_id DESC LIMIT 5")["id"].tolist()
        grounds = db.frame("SELECT ground_id::text AS id FROM grounds LIMIT 3")["id"].tolist()
        key = {"X-API-Key": "test-key"}
        p = c.post("/predict/no-show", json={"booking_ids": ids}, headers=key).json()["predictions"]
        assert len(p) == len(ids) and all(0 <= x["probability"] <= 1 for x in p)
        d = c.post("/predict/demand", json={"ground_ids": grounds, "days": 7}, headers=key)
        assert d.status_code == 200
        users = db.frame("SELECT user_id::text AS id FROM bookings LIMIT 1")["id"].tolist()
        r = c.post("/recommend/grounds", json={"user_id": users[0], "candidates": [{"ground_id": g} for g in grounds]}, headers=key)
        assert r.status_code == 200
