# Matchify AI service

The machine-learning part of Matchify (proposal module 6.14): no-show prediction, demand forecasting, facility
recommendations and the chat assistant's intent classifier. It is a small FastAPI service that **only the Matchify
backend calls**. The browser never talks to it, so its key stays on the server and every AI feature in the app keeps
working (with simpler rule-based answers) when this service is slow or down.

Built on **Bilal's AI/ML module** (kept unchanged in `legacy/`, with his original README and a review of it). His
designs are all still here: the no-show model and its explanation of each prediction, the time-based demand
forecast, the hybrid recommender with a cold-start fallback, and confidence-threshold routing for the chatbot. What
changed is where the data comes from and how a model goes live.

## Trained on Matchify's own data

Version 1 learnt from synthetic data only, so its scores said nothing about real players. Now every model reads the
real bookings, attendance, slots and chat questions (read-only) and:

1. **Blends real with synthetic data while real data is thin.** Real rows get `share = min(1, real rows / target)` of
   the training weight (targets: 600 attended-or-missed sessions, 3,000 past slots, 1,500 labelled questions). With
   60 real sessions the model is 10% real; from 600 on, synthetic data isn't used at all.
2. **Tests itself on the newest real data, never trained on.** The newest 20% of sessions (and the newest days of
   slots) are held out, in time order, because the model has to predict the future, not the past. A naive baseline
   (everyone gets the average rate) is scored too, so the report shows whether the model actually helps.
3. **Only goes live if it is at least as good as the live model** on that same holdout (log loss for no-show and
   demand, macro-F1 for the chatbot). Otherwise the live model stays and the attempt is kept with the reason.
   Until there is enough real data for a fair test, a new model replaces the live one only when it has seen more
   real data.
4. **Retrains in the background** every week (the backend asks on Sunday at 3 AM by default) and whenever an admin
   presses *Retrain* on the AI page. Predictions keep being served from the old models during the run; the new ones
   are swapped in when it finishes.

Every version is kept on disk with what it learnt from, its scores and the decision (`models/<name>/<version>/meta.json`;
the last 20 per model), and the admin AI page shows them.

## The models

| Model | What it does | How |
| --- | --- | --- |
| No-show | Chance that a booking ends in a no-show, with up to three reasons ("not paid in advance", "missed earlier sessions", "booked in the last 3 hours") | Logistic regression on 12 features of the booking and the player's **earlier** sessions only (no leakage). Not class-weighted, so 0.6 really means about 60%. The backend reminds the player 2 hours before at ≥ 0.50 and tells the owner at ≥ 0.60 (proposal thresholds); Medium starts at 0.40. |
| Demand | Chance each upcoming slot gets booked, expected bookings per day, a day × hour heat map, and a "busy day tomorrow" flag (≥ 1.3 × a usual day, and at least 3) | Logistic regression per slot on facility, sport, day, hour, length and price against the court's normal price. |
| Recommendations | Facilities a player may like, with reasons | Item-item collaborative filtering (players who booked here also booked there) blended with content: their sports, distance, a Bayesian rating and their usual price. New players get content and popularity. Places they already play come after new ones. |
| Chat assistant | Which of 31 topics a question is about (English, Roman Urdu and Urdu): bookings, payments, sports, Matchify's AI features, owner tools, complaints and more | TF-IDF on words and character n-grams, logistic regression; held-out accuracy 0.74 on hand-written questions. The backend combines it with its own rules: at ≥ 0.65 confidence it answers with a scripted reply built from the user's own data; below that it asks its language model (Groq or Gemini, configured in the **backend**) or offers "did you mean" choices. Admins label uncertain questions, and those labels and answers marked helpful become training data. |

### No-show evaluation: synthetic sandbox (not real-world performance)

`python -m matchify_ai.noshow_sandbox` runs the evaluation on **synthetic** data from a generator with a known answer
(a hidden per-player tendency drawn from Beta(2, 4), history drawn from it, lead time, weekend, evening, reminder,
deposit, first booking, confirmation and reply time; labels drawn from a sigmoid with the intercept solved for about
33% no-shows). 20,000 rows per seed, stratified 60/20/20 split, 5-fold CV on the training part, threshold chosen on
validation, test set used once. The sandbox is never imported by training or prediction.

| Seed | No-shows | Majority baseline | Bayes ceiling | LR test acc | LR AUC | LR prec / rec / F1 | HGB test acc | LR low-history / with history |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 42 | 32.7% | 0.673 | 0.867 | **0.830** | 0.886 | 0.797 / 0.643 / 0.712 | 0.825 | 0.796 (162) / 0.831 (3,838) |
| 7 | 33.5% | 0.665 | 0.865 | **0.814** | 0.886 | 0.776 / 0.624 / 0.692 | 0.819 | 0.760 (146) / 0.816 (3,854) |
| 2026 | 32.9% | 0.671 | 0.864 | **0.831** | 0.899 | 0.803 / 0.642 / 0.714 | 0.829 | 0.841 (157) / 0.830 (3,843) |

Logistic regression clears 80% on all three seeds, 14–17 points above "everyone shows up" and 3–5 points under the
ceiling no model can beat. Gradient boosting is no better. **These numbers describe the generator, not Matchify:** a
synthetic score only shows that the evaluation method works when the data carries signal. Two of the sandbox's
strongest signals (tapping "confirm" and reply time) aren't collected by Matchify today, so the production model can't
use them.

The real result comes from `noshow.experiment(real, "real")`, run at every retrain and stored as `accuracy_report` in
the model's `meta.json`: time-ordered 60/20/20 split, model chosen on validation, threshold with the best validation
accuracy (and, separately, the one with the best no-show F1 for reminders), then one look at the newest sessions,
with the majority baseline and low-history accuracy beside it. It reports `insufficient_data` until there are 200
labelled sessions with 20+ no-shows, and the 80% target only counts on real data that also beats the baseline.

Reliability is not a model: the app uses one formula everywhere (the database computes it), and
`POST /score/reliability` returns the same number.

## Run it

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # fill in AI_DATABASE_URL and AI_API_KEY
uvicorn app:app --port 8000   # API docs at http://localhost:8000/docs
```

On first start it trains every model (a few seconds) and saves them to `MATCHIFY_MODEL_DIR`. In the backend set
`AI_SERVICE_URL=http://localhost:8000` and the same `AI_API_KEY`, and `AI_JOBS=on` for the smart notifications.

In production, run it with a persistent disk for `MATCHIFY_MODEL_DIR` and one worker
(`uvicorn app:app --host 0.0.0.0 --port 8000 --workers 1`): retraining runs inside the process.

### A read-only database user

`readonly_user.sql` creates `matchify_ai`, which can only read the tables the models learn from (with a 2-minute
query limit). Run it once in the Supabase SQL editor, change the password, and use that user in `AI_DATABASE_URL`.
The service also opens every connection read-only, so it cannot change data even with a stronger user.

## Endpoints

All but `/health` need the `X-API-Key` header.

| | |
| --- | --- |
| `GET /health` | Status, which models are loaded, whether the database and the LLM are set up |
| `GET /models` | For each model: the live version, what it learnt from, its scores, the decision, and recent attempts |
| `POST /admin/retrain` | `{models?, reason?}` starts a background run (202; 409 while one is running). `GET` shows its progress |
| `POST /predict/no-show` | `{booking_ids}` → probability, level, reasons, `send_reminder`, `alert_owner` |
| `POST /predict/demand` | `{ground_ids, days}` → per facility: slots, daily expected bookings, heat map, surge flag |
| `POST /recommend/grounds` | `{user_id, candidates: [{ground_id, distance_km}], top_n}` → ranked, with reason codes |
| `POST /chatbot/classify` | `{message}` → intent, confidence, whether to answer by script, alternatives, language |
| `POST /chatbot/reply` | `{message, language, name, role, facts, history}` → a Groq answer (null without `GROQ_API_KEY`). Kept for compatibility: the backend now calls Groq/Gemini itself and doesn't use this endpoint |
| `POST /score/reliability` | `{present_count, absent_count, average_rating?}` → the app's reliability score |

## Tests

```bash
pip install -r requirements-dev.txt
pytest                                                    # models, retraining gate, API (no database needed)
MATCHIFY_TEST_DATABASE_URL=postgresql://... pytest        # also checks the queries against a real database
```

## Limits worth knowing

- Until real data passes the targets above, much of what the no-show and demand models know comes from synthetic data
  designed to behave sensibly. The admin AI page shows each model's real-data share, so this is never hidden.
- The demand model is per facility and per hour; it doesn't know about holidays, weather or tournaments.
- Recommendations need players who booked two or more facilities before collaborative filtering adds anything; until
  then the content-based part does the work.
