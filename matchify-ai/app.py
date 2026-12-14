"""Matchify AI service: serves the trained models and retrains them on real data.

Run:   uvicorn app:app --port 8000        (docs at /docs)
Only the Matchify backend calls this service. It sends AI_API_KEY as the X-API-Key header; the browser never does.

Built on Bilal's AI/ML module (legacy/): his no-show, demand, recommendation and chatbot designs, moved onto the real
database with versioned, evaluated retraining. See README.md.
"""
from __future__ import annotations

import hmac
import logging
import threading
from contextlib import asynccontextmanager
from typing import Literal

import pandas as pd
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

import config
from matchify_ai import chatbot, db, demand, noshow, queries, recommend, registry, training

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("matchify.ai")

_models: dict[str, tuple[object, dict]] = {}
_models_lock = threading.Lock()
job = training.Job()


def reload_models() -> None:
    """Swaps in the live version of every model (after a retrain). Requests in flight keep the old objects."""
    fresh = {}
    for name in training.MODELS:
        loaded = registry.load(name)
        # With synthetic training switched off, a model that still learnt from synthetic rows isn't served.
        if loaded and not config.SYNTHETIC_TRAINING and (loaded[1].get("data") or {}).get("synthetic_rows", 0) > 0:
            continue
        if loaded:
            fresh[name] = loaded
    with _models_lock:
        _models.clear()
        _models.update(fresh)


def model(name: str):
    with _models_lock:
        entry = _models.get(name)
    if entry is None:
        raise HTTPException(503, f"The {name} model isn't trained yet.")
    return entry[0]


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if not config.API_KEY:
        log.warning("AI_API_KEY is not set: only requests from this machine are accepted. Set it outside local development.")
    trained = training.bootstrap()
    if trained:
        log.info("trained on first start: %s", ", ".join(trained))
    reload_models()
    yield


app = FastAPI(title="Matchify AI service", version="2.0", lifespan=lifespan)
if config.ALLOWED_ORIGINS:
    app.add_middleware(CORSMiddleware, allow_origins=config.ALLOWED_ORIGINS, allow_methods=["GET", "POST"], allow_headers=["Content-Type", "X-API-Key"])


_LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def require_key(request: Request, x_api_key: str | None = Header(default=None)) -> None:
    if config.API_KEY:
        # Constant-time comparison, so the key can't be guessed byte by byte from response times.
        if x_api_key is None or not hmac.compare_digest(x_api_key.encode(), config.API_KEY.encode()):
            raise HTTPException(401, "A valid X-API-Key header is required.")
        return
    # No key configured (local development only): fail closed for anyone who isn't on this machine.
    client = request.client.host if request.client else ""
    if client not in _LOOPBACK:
        raise HTTPException(401, "AI_API_KEY is not set on this service, so only local requests are accepted.")


Ids = list[str]


def _is_id(value: object) -> bool:
    """ASCII digits only: str.isdigit() also accepts characters such as '²' that int() then rejects."""
    s = str(value)
    return s.isascii() and s.isdigit() and len(s) <= 18


def _ids(values: Ids, limit: int) -> list[int]:
    out = []
    for v in values[:limit]:
        if not _is_id(v):
            raise HTTPException(422, "Ids must be numbers.")
        out.append(int(v))
    return out


# ---------------------------------------------------------------- health and status
@app.get("/health")
def health():
    return {"status": "ok", "database": db.configured(), "models": sorted(_models), "llm": chatbot.llm_available()}


@app.get("/models", dependencies=[Depends(require_key)])
def models_status():
    """For the admin page: what's live, what it learnt from, how it scored, and the recent attempts."""
    out = {}
    for name in training.MODELS:
        live = registry.current_version(name)
        out[name] = {"live_version": live, "live": registry.meta(name, live) if live else None, "history": registry.history(name, 8)}
    counts = None
    if db.configured():
        try:
            counts = db.frame(queries.COUNTS).iloc[0].to_dict()
            counts = {k: int(v) for k, v in counts.items()}
        except Exception:
            log.exception("couldn't count data")
    return {"models": out, "retraining": job.state, "data": counts, "real_data_target": config.REAL_DATA_TARGET, "llm": chatbot.llm_available()}


class RetrainRequest(BaseModel):
    models: list[Literal["noshow", "demand", "recommend", "chatbot"]] | None = None
    reason: str = Field(default="manual", max_length=60)


@app.post("/admin/retrain", status_code=202, dependencies=[Depends(require_key)])
def retrain(req: RetrainRequest):
    names = req.models or list(training.MODELS)
    state = job.start(names, req.reason, reload_models)
    if not state.get("accepted"):
        raise HTTPException(409, "A retraining run is already in progress.")
    return state


@app.get("/admin/retrain", dependencies=[Depends(require_key)])
def retrain_status():
    return job.state


# ---------------------------------------------------------------- no-show
class NoShowRequest(BaseModel):
    booking_ids: Ids = Field(min_length=1, max_length=500)


@app.post("/predict/no-show", dependencies=[Depends(require_key)])
def predict_no_show(req: NoShowRequest):
    m = model("noshow")
    ids = _ids(req.booking_ids, 500)
    rows = db.frame(queries.NOSHOW_SERVING, {"ids": ids}, timeout_ms=5000) if db.configured() else pd.DataFrame()
    return {
        "predictions": noshow.predict(m, rows),
        "thresholds": {"medium": noshow.MEDIUM_THRESHOLD, "reminder": noshow.REMINDER_THRESHOLD, "owner_alert": noshow.OWNER_ALERT_THRESHOLD},
        "model_version": registry.current_version("noshow"),
    }


# ---------------------------------------------------------------- demand
class DemandRequest(BaseModel):
    ground_ids: Ids = Field(min_length=1, max_length=200)
    days: int = Field(default=7, ge=1, le=30)


@app.post("/predict/demand", dependencies=[Depends(require_key)])
def predict_demand(req: DemandRequest):
    m = model("demand")
    ids = _ids(req.ground_ids, 200)
    if not db.configured():
        return {"facilities": {}, "model_version": registry.current_version("demand")}
    upcoming = db.frame(queries.DEMAND_SERVING, {"grounds": ids, "days": req.days}, timeout_ms=8000)
    typical = db.frame(queries.DEMAND_TYPICAL, {"grounds": ids}, timeout_ms=8000)
    today = db.frame("SELECT app_now()::date::text AS d").iloc[0]["d"]
    usual = {str(r.ground_id): float(r.per_day) for r in typical.itertuples()}
    return {"facilities": demand.forecast(m, upcoming, usual, today), "model_version": registry.current_version("demand")}


# ---------------------------------------------------------------- recommendations
class Candidate(BaseModel):
    ground_id: str
    distance_km: float | None = Field(default=None, ge=0, le=20000)


class RecommendRequest(BaseModel):
    user_id: str
    candidates: list[Candidate] = Field(max_length=500)
    top_n: int = Field(default=5, ge=1, le=20)


@app.post("/recommend/grounds", dependencies=[Depends(require_key)])
def recommend_grounds(req: RecommendRequest):
    art = model("recommend")
    if not _is_id(req.user_id):
        raise HTTPException(422, "Ids must be numbers.")
    ids = _ids([c.ground_id for c in req.candidates], 500)
    if not ids or not db.configured():
        return {"recommendations": [], "method": "none"}
    user = {"user": int(req.user_id)}
    history = db.frame(queries.USER_INTERACTIONS, user, timeout_ms=5000)
    profile = db.frame(queries.USER_PROFILE, user, timeout_ms=5000).iloc[0]
    candidates = db.frame(queries.GROUND_FEATURES, {"grounds": ids}, timeout_ms=5000)
    distances = {c.ground_id: c.distance_km for c in req.candidates}
    ranked = recommend.rank(art, history, candidates, distances, list(profile["sports"] or []), profile["typical_hourly"], req.top_n)
    method = "hybrid" if len(history) else "content and popularity (new player)"
    return {"recommendations": ranked, "method": method, "model_version": registry.current_version("recommend")}


# ---------------------------------------------------------------- chatbot
class ClassifyRequest(BaseModel):
    message: str

    @field_validator("message")
    @classmethod
    def _text(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Type a message.")
        return v[: chatbot.MAX_MESSAGE]


@app.post("/chatbot/classify", dependencies=[Depends(require_key)])
def classify(req: ClassifyRequest):
    return {**chatbot.classify(model("chatbot"), req.message), "threshold": chatbot.CONFIDENCE_THRESHOLD}


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=2000)


class ReplyRequest(ClassifyRequest):
    language: Literal["en", "ur", "ur-roman"] = "en"
    name: str | None = Field(default=None, max_length=60)
    role: str = Field(default="player", max_length=30)
    facts: list[str] = Field(default_factory=list, max_length=20)
    history: list[Turn] = Field(default_factory=list, max_length=10)


@app.post("/chatbot/reply", dependencies=[Depends(require_key)])
def reply(req: ReplyRequest):
    """The LLM fallback, with the user's own facts. `reply` is null when no LLM is configured or it failed."""
    context = {"language": req.language, "name": req.name, "role": req.role, "facts": [f[:200] for f in req.facts]}
    text = chatbot.llm_reply(req.message, context, [t.model_dump() for t in req.history])
    return {"reply": text, "llm": chatbot.llm_available()}


# ---------------------------------------------------------------- reliability (kept for compatibility)
class ReliabilityRequest(BaseModel):
    present_count: int = Field(ge=0)
    absent_count: int = Field(ge=0)
    average_rating: float | None = Field(default=None, ge=1, le=5)
    # Added with backend migration 023; optional, so older callers get the same number as before.
    late_cancellations: int = Field(default=0, ge=0)
    missed_payments: int = Field(default=0, ge=0)
    on_time_payments: int = Field(default=0, ge=0)


@app.post("/score/reliability", dependencies=[Depends(require_key)])
def reliability(req: ReliabilityRequest):
    """The one reliability formula Matchify uses (the database computes the same): a new player starts at 80 and a
    no-show counts double; late cancellations and unpaid holds lower it, payments made before the session raise it;
    reviews move it by up to 8 points."""
    p, a = req.present_count, req.absent_count
    ontime = 0.5 * req.on_time_payments
    score = 100 * (p + 4 + ontime) / (p + 2 * a + req.late_cancellations + 2 * req.missed_payments + 5 + ontime) + (
        (req.average_rating - 3) * 4 if req.average_rating else 0
    )
    return {"reliability_score": round(max(0.0, min(100.0, score)))}
