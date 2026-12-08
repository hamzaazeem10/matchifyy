# Matchify — AI/ML Module (Bilal's Component)

This folder contains the complete AI/ML layer for Matchify's FYP: 5 features,
each with a trained model (or rule-based logic), served through a single
FastAPI service that the backend team calls over REST.

## Folder contents

```
matchify_ml/
├── generate_data.py          # synthetic dataset generator (matches real Postgres schema)
├── train_noshow.py           # Stage 2: No-Show Prediction (Logistic Regression)
├── improve_recall.py         # Stage 2b: threshold tuning + interaction features
├── recommend.py              # Stage 3: Ground Recommendation (hybrid CF + content-based)
├── demand_prediction.py      # Stage 4: Demand Prediction (linear regression + seasonality)
├── rule_based_features.py    # Stage 5: Reliability Score + Injury Risk (no ML)
├── chatbot_intent.py         # Stage 6: Chatbot intent classification + LLM fallback routing
├── save_models.py            # trains + saves all models as .pkl files
├── app.py                    # FastAPI service exposing everything as REST endpoints
├── models/                   # saved .pkl files (created by save_models.py)
└── *.csv                     # synthetic data (users, grounds, courts, slots, bookings)
```

## How each feature works (viva quick-reference)

### 1. No-Show Prediction
- **Technique:** Logistic Regression, `class_weight='balanced'` (data is 76% Present / 24% Absent)
- **Features:** lead_time_hours, reliability_score, payment_paid, amount, day_of_week
- **Threshold:** 0.40 (not default 0.5) — chosen because missing a real no-show
  (empty ground, lost revenue) is costlier than a false-alarm reminder
- **Result:** ~79% recall on Absent class at this threshold (baseline; will
  improve once trained on real attendance data instead of synthetic)

### 2. Ground Recommendation
- **Technique:** Hybrid — collaborative filtering (user-user cosine similarity
  on booking history) + content-based filtering (ground similarity by sport/city/rating)
- **Cold-start handling:** new users with zero booking history fall back to
  popularity-based recommendations (top-rated grounds)
- **Weights:** 0.6 collaborative + 0.4 content-based (tunable hyperparameter)

### 3. Demand Prediction
- **Technique:** Linear Regression on day-index (trend) + day-of-week dummies (seasonality)
- **Why not ARIMA/LSTM:** ~90 days of data is too little for deep time-series
  models; simplicity is justified and defensible for FYP scope
- **Important:** train/test split is time-ordered (never shuffled) — shuffling
  would leak future information into training, which isn't realistic

### 4. Reliability Score (rule-based, no ML)
- **Formula:** weighted attendance rate, with exponential recency decay
  (30-day half-life) — recent behavior matters more than old behavior
- **Confidence adjustment:** users with <3 bookings get their score shrunk
  toward a neutral 80, so one early no-show doesn't permanently tank a new user's score

### 5. Injury Risk Flagging (rule-based, no ML)
- **Logic:** counts sessions in a rolling 7-day window (4+ = High, 3 = Medium,
  else Low); also escalates if there's a same-day/next-day repeat with no rest gap
- **Honest caveat:** this is a frequency-based proxy, not a medical assessment —
  say this explicitly if asked in viva

### 6. Chatbot — Intent Classification + LLM Fallback
- **Technique:** TF-IDF + linear SVM (same approach as Project 4 NLP sentiment work)
- **5 intents:** booking_query, cancellation, pricing_question, greeting, find_players
- **Confidence threshold:** 0.45 — below this, route to an LLM API instead of
  trusting a low-confidence label. This is the actual "AI" deliverable here;
  the LLM call itself is just an API integration, not something you trained
- **Known limitation:** only 56 training examples currently — accuracy will
  improve once real user queries are collected post-launch and used to retrain

## Running the API

```bash
pip install fastapi uvicorn joblib scikit-learn pandas numpy --break-system-packages
python3 save_models.py        # trains + saves all models (run once, or after retraining)
uvicorn app:app --reload --port 8000
```

Interactive docs at `http://localhost:8000/docs` once running.

## Endpoints (what Sibtain's backend calls)

| Endpoint | Method | Purpose |
|---|---|---|
| `/predict/no-show` | POST | risk score for a booking |
| `/recommend/grounds/{user_id}` | GET | top-N ground recommendations |
| `/predict/demand` | GET | N-day booking forecast |
| `/chatbot/route` | POST | intent + routing decision for a chat message |
| `/score/reliability` | POST | reliability score from present/absent counts |

## Before integration — what's still needed

1. **Real data.** Everything here trains on synthetic data generated to match
   the real Postgres schema exactly (see `generate_data.py`). Once real
   `bookings`/`attendance` rows exist, swap the CSV reads in `save_models.py`
   for a live DB query — the rest of the pipeline doesn't need to change.
2. **API contract confirmation with Sibtain** — confirm request/response
   field names match what his backend expects.
3. **Deployment target** — decide where this FastAPI service actually runs
   (local for dev/testing, or a small cloud host for final submission).
