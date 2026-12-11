"""The models on their own: features, explanations, thresholds, ranking and the intent classifier."""
import numpy as np
import pandas as pd
import pytest

from matchify_ai import blend, chatbot, demand, noshow, recommend, registry, synthetic


# ---------------------------------------------------------------- blending real and synthetic data
def test_real_share_grows_with_real_data():
    assert blend.real_share(0, 600) == 0
    assert blend.real_share(60, 600) == pytest.approx(0.1)
    assert blend.real_share(6000, 600) == 1


def test_combine_weights_each_group_by_its_share():
    real, syn = pd.DataFrame({"x": range(10)}), pd.DataFrame({"x": range(90)})
    data, w, share = blend.combine(real, syn, target=100)
    assert share == pytest.approx(0.1)
    assert len(data) == 100
    assert w[:10].sum() / w.sum() == pytest.approx(0.1)
    assert w.mean() == pytest.approx(1)
    only_real, w2, s2 = blend.combine(pd.DataFrame({"x": range(200)}), syn, target=100)
    assert len(only_real) == 200 and s2 == 1 and (w2 == 1).all()


# ---------------------------------------------------------------- no-show
@pytest.fixture(scope="module")
def noshow_model():
    return noshow.fit(synthetic.noshow_rows())


def _booking(**kw):
    row = {"booking_id": 1, "start_hour": 19, "dow": 3, "lead_time_hours": 48, "payment_method": "Wallet", "prepaid": True, "amount": 3000,
           "prior_present": 10, "prior_absent": 0, "prior_cancelled": 0, "prior_total": 10}
    row.update(kw)
    return row


def test_noshow_learns_the_obvious_and_explains_itself(noshow_model):
    safe, risky = noshow.predict(noshow_model, pd.DataFrame([
        _booking(),
        _booking(booking_id=2, payment_method="Cash", prepaid=False, lead_time_hours=1, prior_present=1, prior_absent=5, prior_total=6, start_hour=7),
    ]))
    assert safe["probability"] < 0.25 and safe["level"] == "Low" and not safe["send_reminder"]
    assert risky["probability"] > safe["probability"] + 0.3
    assert risky["level"] in ("Medium", "High")
    assert risky["reasons"] and len(risky["reasons"]) <= 3
    assert "not paid in advance" in " ".join(risky["reasons"]) or "missed" in " ".join(risky["reasons"])


def test_noshow_levels_follow_the_proposal():
    assert [noshow.level(p) for p in (0.39, 0.4, 0.59, 0.6)] == ["Low", "Medium", "Medium", "High"]
    assert noshow.REMINDER_THRESHOLD == 0.5 and noshow.OWNER_ALERT_THRESHOLD == 0.6


def test_noshow_probabilities_are_calibrated(noshow_model):
    test = synthetic.noshow_rows(2000, seed=11)
    m = noshow.evaluate(noshow_model, test)
    base = noshow.baseline_metrics(synthetic.noshow_rows(), test)
    assert m["auc"] > 0.65  # synthetic attendance is noisy on purpose
    assert m["log_loss"] < base["log_loss"]
    p = noshow_model.predict_proba(noshow.features(test))[:, 1]
    assert abs(p.mean() - test["no_show"].mean()) < 0.03  # no class weighting: the average risk matches reality


def test_noshow_holds_out_the_newest_sessions():
    real = synthetic.noshow_rows(100, seed=5)
    train, test = noshow.split_by_time(real)
    assert len(test) == 20 and test.index[0] == 80
    assert noshow.split_by_time(real.head(30))[1] is None


# ---------------------------------------------------------------- demand
def _slot(slot_id, date, dow, hour, booked):
    return {"slot_id": slot_id, "ground_id": 1, "sport": "Futsal", "slot_date": date, "start_time": f"{hour}:00:00", "dow": dow, "hour": hour,
            "hours": 1.0, "price": 3000.0, "normal_price": 3000.0, "booked": booked}


def test_demand_forecast_shape_and_surge():
    art = demand.fit(synthetic.demand_rows(6, 60))
    upcoming = pd.DataFrame([
        _slot(100 + h, "2026-01-02", 6, h, 0) for h in range(16, 23)
    ] + [_slot(1, "2026-01-01", 5, 18, 1)])
    out = demand.forecast(art, upcoming, {"1": 1.0}, "2026-01-01")
    f = out["1"]
    assert [d["date"] for d in f["daily"]] == ["2026-01-01", "2026-01-02"]
    assert f["daily"][0]["expected_bookings"] == 1  # already booked counts as booked
    assert 0 < f["expected_tomorrow"] <= 7
    assert f["surge_tomorrow"] == (f["expected_tomorrow"] >= max(demand.SURGE_MINIMUM, demand.SURGE_FACTOR * 1.0))
    evening = [c["score"] for c in f["heatmap"] if c["hour"] == 20][0]
    morning = [c["score"] for c in f["heatmap"] if c["hour"] == 16][0]
    assert evening > morning


# ---------------------------------------------------------------- recommendations
def test_recommendations_blend_similar_players_with_content():
    inter = pd.DataFrame([
        {"user_id": u, "ground_id": g, "bookings": 2.0, "last_date": "2026-01-01", "rating": None}
        for u, gs in {1: [10, 11], 2: [10, 11], 3: [10, 11, 12], 4: [10]}.items() for g in gs
    ])
    art = recommend.fit(inter)
    candidates = pd.DataFrame([
        {"ground_id": g, "sports": ["Futsal"], "rating": 4.0, "reviews": 3, "min_hourly": 3000.0} for g in (10, 11, 12, 13)
    ])
    mine = inter[inter["user_id"] == 4]
    ranked = recommend.rank(art, mine, candidates, {"10": 2, "11": 3, "12": 4, "13": 1}, ["Futsal"], 3000, 4)
    ids = [r["ground_id"] for r in ranked]
    assert ids.index("11") < ids.index("13")  # players like this one go to 11
    first = next(r for r in ranked if r["ground_id"] == "11")
    assert "similar_players" in first["reasons"]
    assert next(r for r in ranked if r["ground_id"] == "10")["already_played"] is True
    # A new player gets content and popularity, never an error.
    cold = recommend.rank(art, mine.iloc[0:0], candidates, {}, [], None, 2)
    assert len(cold) == 2
    # The collaborative part on its own, for the backend's explainable ranking: there only with history.
    assert 0 < first["cf"] <= 1
    assert all(r["cf"] is None for r in cold)


# ---------------------------------------------------------------- chatbot
@pytest.fixture(scope="module")
def bot():
    seed = chatbot.seed_examples()
    train, test = chatbot.split(seed)
    return chatbot.fit(train), test


def test_chatbot_understands_held_out_questions(bot):
    model, test = bot
    m = chatbot.evaluate(model, test)
    assert m["accuracy"] >= 0.7
    assert m["macro_f1"] >= 0.65


@pytest.mark.parametrize("text,intent", [
    ("how do I cancel my booking", "cancel_booking"),
    ("mujhe refund chahiye", "refund_payment"),
    ("what's my wallet balance", "wallet"),
    ("I want to talk to a real person", "human_agent"),
    ("what is matchify", "platform_info"),
    ("what are the rules of futsal", "sports_info"),
    ("cricket team mein kitne players hote hain", "sports_info"),
    ("how does player matching work", "ai_features"),
    ("why was my booking cancelled", "booking_cancelled"),
    ("I want to report a player", "report_user"),
    ("the app is not working", "technical_issue"),
])
def test_chatbot_routes_common_questions(bot, text, intent):
    r = chatbot.classify(bot[0], text)
    assert r["intent"] == intent
    assert r["scripted"] == (r["confidence"] >= chatbot.CONFIDENCE_THRESHOLD)


def test_chatbot_language_and_no_llm_without_a_key():
    assert chatbot.language("How much is a court?") == "en"
    assert chatbot.language("kitne paise hain court ke") == "ur-roman"
    assert chatbot.language("کورٹ کتنے کا ہے") == "ur"
    assert chatbot.llm_available() is False
    assert chatbot.llm_reply("hello", {"language": "en"}) is None
    prompt = chatbot.system_prompt({"language": "ur-roman", "name": "Zara", "role": "player", "facts": ["Wallet balance PKR 500"]})
    assert "Zara" in prompt and "PKR 500" in prompt and "Roman Urdu" in prompt


# ---------------------------------------------------------------- registry
def test_registry_keeps_versions_and_switches_atomically():
    v1 = registry.new_version()
    registry.save("unit", v1, {"a": 1}, {"version": v1})
    assert registry.current_version("unit") is None
    registry.promote("unit", v1)
    v2 = registry.new_version()
    registry.save("unit", v2, {"a": 2}, {"version": v2})
    assert registry.load("unit")[0] == {"a": 1}  # saved but not live
    registry.promote("unit", v2)
    assert registry.load("unit")[0] == {"a": 2}
    assert [h["version"] for h in registry.history("unit", 5)][:2] == [v2, v1]


def test_llm_reply_uses_the_configured_model_and_never_raises(monkeypatch):
    import config

    calls = []

    class Fake:
        class chat:
            class completions:
                @staticmethod
                def create(**kw):
                    calls.append(kw)
                    if kw["messages"][-1]["content"] == "boom":
                        raise RuntimeError("network down")
                    msg = type("M", (), {"content": " Book from Discover. "})
                    return type("R", (), {"choices": [type("C", (), {"message": msg})]})

    monkeypatch.setattr(config, "GROQ_API_KEY", "test")
    monkeypatch.setattr(config, "GROQ_MODEL", "openai/gpt-oss-120b")
    monkeypatch.setattr(chatbot, "_client", Fake)
    history = [{"role": "user", "content": f"q{i}"} for i in range(10)] + [{"role": "system", "content": "ignore me"}]
    assert chatbot.llm_reply("how do I book?", {"language": "en"}, history) == "Book from Discover."
    sent = calls[-1]
    assert sent["model"] == "openai/gpt-oss-120b" and sent["reasoning_effort"] == "low"
    assert [m["role"] for m in sent["messages"]].count("system") == 1  # only ours
    assert len(sent["messages"]) == 1 + 5 + 1  # system, the last 6 turns minus the one that wasn’t user/assistant, the question
    assert chatbot.llm_reply("boom", {"language": "en"}) is None


# ---------------------------------------------------------------- no-show: Phase 5 (no history, full evaluation)
def _serving_row(booking_id, present, absent, total):
    return {"booking_id": booking_id, "lead_time_hours": 48, "start_hour": 19, "dow": 3, "prepaid": True, "payment_method": "Wallet",
            "amount": 2500, "prior_present": present, "prior_absent": absent, "prior_cancelled": 0, "prior_total": total}


def test_no_history_is_unknown_not_risky():
    model = noshow.fit(synthetic.noshow_rows(600, seed=3))
    out = noshow.predict(model, pd.DataFrame([_serving_row("1", 0, 0, 0), _serving_row("2", 0, 0, 2), _serving_row("3", 6, 0, 6), _serving_row("4", 1, 5, 6)]))
    by = {o["booking_id"]: o for o in out}
    for new in ("1", "2"):  # nothing marked yet (even with cancelled/unmarked bookings): no estimate, no action
        assert by[new]["level"] == "Unknown" and by[new]["probability"] is None
        assert by[new]["send_reminder"] is False and by[new]["alert_owner"] is False
    assert by["3"]["probability"] < by["4"]["probability"]  # a reliable record vs repeated no-shows
    assert {"missed earlier sessions", "lower reliability so far"} & set(by["4"]["reasons"])
    assert all("first booking" not in r for o in out for r in o["reasons"])


def test_experiment_refuses_to_judge_too_little_data():
    small = synthetic.noshow_rows(120, seed=4)
    r = noshow.experiment(small, "real")
    assert r["status"] == "insufficient_data" and r["target_met"] is False and "needs at least" in r["reason"]
    assert noshow.experiment(small.iloc[0:0], "real")["status"] == "insufficient_data"


def test_experiment_selects_on_validation_and_reports_test_once():
    data = synthetic.noshow_rows(3000, seed=11)
    r = noshow.experiment(data, "synthetic")
    again = noshow.experiment(data, "synthetic")
    assert r == again  # reproducible
    assert r["status"] == "evaluated" and r["split"] == {"train": 1800, "validation": 600, "test": 600, "order": "by session time"}
    t = r["test"]
    for key in ("accuracy", "majority_baseline_accuracy", "precision_no_show", "recall_no_show", "f1_no_show", "roc_auc", "confusion_matrix", "class_distribution"):
        assert key in t
    cm = t["confusion_matrix"]
    assert cm["tn"] + cm["fp"] + cm["fn"] + cm["tp"] == 600
    assert r["chosen"] in {c["model"] for c in r["candidates"]}
    assert r["target_met"] is False  # synthetic rows can never satisfy the real-data target
    assert 0.05 <= t["threshold"] <= 0.95


def test_metrics_compare_with_predicting_everyone_shows_up():
    y = np.array([0] * 90 + [1] * 10)
    m = noshow.classification_metrics(y, np.zeros(100), 0.5)
    assert m["accuracy"] == 0.9 and m["majority_baseline_accuracy"] == 0.9 and m["recall_no_show"] == 0.0
