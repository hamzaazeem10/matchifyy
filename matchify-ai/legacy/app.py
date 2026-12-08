"""
Matchify AI/ML API — serves all trained models via REST endpoints.

This is what Sibtain's backend calls. Run with:
    uvicorn app:app --reload --port 8000

Then test at: http://localhost:8000/docs (auto-generated interactive docs)
"""
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from typing import Optional
import joblib
import pandas as pd
import numpy as np
import os
from datetime import date, timedelta
from sklearn.metrics.pairwise import cosine_similarity
from groq import Groq

MODEL_DIR = 'models'

# ---------- LLM client setup ----------
# API key is read from an environment variable, NEVER hardcoded here.
# Set it before running: export GROQ_API_KEY=your_key_here (Linux/Mac)
#                         $env:GROQ_API_KEY="your_key_here" (PowerShell)
# Or put it in a .env file (see .env.example) and load it with python-dotenv.
GROQ_API_KEY = os.environ.get("GROQ_API_KEY")
groq_client = Groq(api_key=GROQ_API_KEY) if GROQ_API_KEY else None

app = FastAPI(title="Matchify AI/ML API", version="1.0")

# ---------- Load all models once at startup (not per-request - important for speed) ----------
noshow_model = joblib.load(f'{MODEL_DIR}/noshow_model.pkl')
noshow_scaler = joblib.load(f'{MODEL_DIR}/noshow_scaler.pkl')
noshow_features = joblib.load(f'{MODEL_DIR}/noshow_features.pkl')

user_item_matrix = joblib.load(f'{MODEL_DIR}/user_item_matrix.pkl')
grounds_ref = joblib.load(f'{MODEL_DIR}/grounds_ref.pkl')
courts_ref = joblib.load(f'{MODEL_DIR}/courts_ref.pkl')

demand_model = joblib.load(f'{MODEL_DIR}/demand_model.pkl')
demand_features = joblib.load(f'{MODEL_DIR}/demand_features.pkl')
demand_last_index = joblib.load(f'{MODEL_DIR}/demand_last_index.pkl')
demand_last_date = joblib.load(f'{MODEL_DIR}/demand_last_date.pkl')

chatbot_model = joblib.load(f'{MODEL_DIR}/chatbot_model.pkl')
chatbot_vectorizer = joblib.load(f'{MODEL_DIR}/chatbot_vectorizer.pkl')

# precompute ground content-similarity for recommendations
ground_sports = courts_ref.groupby('ground_id')['sport_name'].apply(lambda x: ' '.join(x.unique())).reset_index()
ground_profile = grounds_ref.merge(ground_sports, on='ground_id')
sport_dummies = ground_profile['sport_name'].str.get_dummies(sep=' ')
city_dummies = pd.get_dummies(ground_profile['city'], prefix='city')
content_features = pd.concat([sport_dummies, city_dummies, (ground_profile['rating']/5.0).rename('rating_norm')], axis=1)
content_features.index = ground_profile['ground_id']
ground_sim_df = pd.DataFrame(cosine_similarity(content_features), index=content_features.index, columns=content_features.index)
user_sim_df = pd.DataFrame(cosine_similarity(user_item_matrix), index=user_item_matrix.index, columns=user_item_matrix.index)


# ============================================================
# 1. NO-SHOW PREDICTION
# ============================================================
class NoShowRequest(BaseModel):
    lead_time_hours: float
    reliability_score: float
    payment_paid: bool
    amount: float
    day_of_week: str  # "Monday".."Sunday"

@app.post("/predict/no-show")
def predict_no_show(req: NoShowRequest):
    row = {col: 0 for col in noshow_features}
    row['lead_time_hours'] = req.lead_time_hours
    row['reliability_score'] = req.reliability_score
    row['payment_paid'] = int(req.payment_paid)
    row['amount'] = req.amount
    day_col = f'day_{req.day_of_week}'
    if day_col in row:
        row[day_col] = 1

    X = pd.DataFrame([row])[noshow_features]
    X_scaled = noshow_scaler.transform(X)
    proba = noshow_model.predict_proba(X_scaled)[0][1]  # P(Absent)

    # threshold=0.40 chosen deliberately - see Stage 2 discussion:
    # missing a no-show is costlier than a false alarm reminder
    risk_level = "High" if proba >= 0.40 else "Low"
    return {"no_show_probability": round(float(proba), 3), "risk_level": risk_level}


# ============================================================
# 2. GROUND RECOMMENDATION
# ============================================================
@app.get("/recommend/grounds/{user_id}")
def recommend_grounds(user_id: int, top_n: int = 5):
    if user_id not in user_item_matrix.index:
        # cold-start fallback
        popular = grounds_ref.sort_values('rating', ascending=False).head(top_n)
        return {
            "method": "popularity_fallback (cold-start)",
            "recommendations": popular[['ground_id', 'ground_name', 'city', 'rating']].to_dict('records')
        }

    # collaborative
    similar_users = user_sim_df[user_id].drop(user_id).sort_values(ascending=False).head(10)
    collab_scores = {}
    for sim_user, sim_score in similar_users.items():
        for ground_id, count in user_item_matrix.loc[sim_user].items():
            if count > 0:
                collab_scores[ground_id] = collab_scores.get(ground_id, 0) + sim_score * count
    already_booked = user_item_matrix.loc[user_id]
    already_booked_ids = already_booked[already_booked > 0].index
    collab_scores = {g: s for g, s in collab_scores.items() if g not in already_booked_ids}
    collab_ranked = sorted(collab_scores.items(), key=lambda x: x[1], reverse=True)[:10]

    # content-based
    content_scores = {}
    for g in already_booked_ids:
        for sim_g, sim_score in ground_sim_df[g].drop(g).items():
            if sim_g not in already_booked_ids:
                content_scores[sim_g] = content_scores.get(sim_g, 0) + sim_score
    content_ranked = sorted(content_scores.items(), key=lambda x: x[1], reverse=True)[:10]

    combined = {}
    for rank, (g, _) in enumerate(collab_ranked):
        combined[g] = combined.get(g, 0) + 0.6 * (len(collab_ranked) - rank)
    for rank, (g, _) in enumerate(content_ranked):
        combined[g] = combined.get(g, 0) + 0.4 * (len(content_ranked) - rank)

    top_ids = [g for g, s in sorted(combined.items(), key=lambda x: x[1], reverse=True)[:top_n]]
    recs = grounds_ref[grounds_ref['ground_id'].isin(top_ids)]
    return {
        "method": "hybrid",
        "recommendations": recs[['ground_id', 'ground_name', 'city', 'rating']].to_dict('records')
    }


# ============================================================
# 3. DEMAND PREDICTION
# ============================================================
@app.get("/predict/demand")
def predict_demand(days_ahead: int = 7):
    future_dates = pd.date_range(demand_last_date + pd.Timedelta(days=1), periods=days_ahead)
    future_df = pd.DataFrame({'slot_date': future_dates})
    future_df['day_index'] = range(demand_last_index + 1, demand_last_index + 1 + days_ahead)
    future_df['day_of_week'] = future_df['slot_date'].dt.dayofweek
    dow_cols = [c for c in demand_features if c.startswith('dow_')]
    dow_dummies = pd.get_dummies(future_df['day_of_week'], prefix='dow')
    for col in dow_cols:
        if col not in dow_dummies.columns:
            dow_dummies[col] = 0
    dow_dummies = dow_dummies.reindex(columns=dow_cols, fill_value=0)
    X_future = pd.concat([future_df[['day_index']], dow_dummies], axis=1)[demand_features]

    predictions = demand_model.predict(X_future).round(1)
    return {
        "forecast": [
            {"date": str(d.date()), "predicted_bookings": max(0, float(p))}
            for d, p in zip(future_df['slot_date'], predictions)
        ]
    }


# ============================================================
# 4. CHATBOT INTENT ROUTING + LLM FALLBACK
# ============================================================
CONFIDENCE_THRESHOLD = 0.45
GROQ_MODEL = "llama-3.3-70b-versatile"  # free tier on Groq

SYSTEM_PROMPT = (
    "You are Matchify's assistant - a sports ground booking and matchmaking app. "
    "You ONLY answer questions related to: booking sports grounds/courts, "
    "finding players or teams, match scheduling, sports (football, cricket, "
    "padel, tennis, basketball), pricing for bookings, cancellations, player "
    "reliability/ratings, tournaments, and using the Matchify platform. "
    "\n\n"
    "If a user asks about anything outside this scope (general knowledge, "
    "other topics, coding help, personal advice, etc.), politely decline and "
    "redirect them back to what you can help with - do not answer the "
    "off-topic question even partially. "
    "\n\n"
    "Keep answers short (2-3 sentences max) and friendly."
)

class ChatRequest(BaseModel):
    message: str

def call_llm_fallback(message: str) -> str:
    """Calls Groq's API when the local intent classifier isn't confident.
    Returns a plain-text reply, or a safe fallback string if the call fails
    (e.g. missing API key, network issue, rate limit)."""
    if groq_client is None:
        return "Sorry, I couldn't understand that. Could you rephrase? (LLM not configured)"
    try:
        response = groq_client.chat.completions.create(
            model=GROQ_MODEL,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": message},
            ],
            max_tokens=300,
            temperature=0.5,
        )
        return response.choices[0].message.content
    except Exception as e:
        # Never let an LLM API failure crash the whole chatbot response -
        # degrade gracefully instead.
        return f"Sorry, I'm having trouble answering that right now. (error: {str(e)[:100]})"

@app.post("/chatbot/route")
def route_chat_message(req: ChatRequest):
    vec = chatbot_vectorizer.transform([req.message])
    proba = chatbot_model.predict_proba(vec)[0]
    best_idx = np.argmax(proba)
    best_intent = chatbot_model.classes_[best_idx]
    confidence = float(proba[best_idx])

    if confidence < CONFIDENCE_THRESHOLD:
        llm_reply = call_llm_fallback(req.message)
        return {
            "route": "LLM_FALLBACK",
            "reason": f"low confidence ({confidence:.2f})",
            "closest_guess": best_intent,
            "reply": llm_reply
        }
    return {"route": "INTENT_HANDLER", "intent": best_intent, "confidence": round(confidence, 2)}


# ============================================================
# 5. RELIABILITY SCORE (rule-based, computed on demand)
# ============================================================
class ReliabilityRequest(BaseModel):
    present_count: int
    absent_count: int

@app.post("/score/reliability")
def compute_reliability(req: ReliabilityRequest):
    total = req.present_count + req.absent_count
    if total == 0:
        return {"reliability_score": 80.0, "note": "no history - neutral default"}
    raw_score = 100 * req.present_count / total
    if total < 3:
        raw_score = (raw_score * total + 80 * (3 - total)) / 3
    return {"reliability_score": round(raw_score, 2)}


@app.get("/")
def health_check():
    return {"status": "ok", "service": "Matchify AI/ML API"}
