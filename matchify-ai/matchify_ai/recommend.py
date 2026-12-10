"""Facility recommendations (proposal 6.14: hybrid collaborative + content-based filtering).

- Collaborative: item-to-item similarity between facilities, from who books where ("players who play at A also play at
  B"). Bilal's original compared users; item-to-item is the standard choice for live serving, because a player's newest
  booking changes their suggestions immediately without retraining.
- Content-based: the sports the player plays, distance, their usual price and the facility's rating (Bayesian average,
  so one 5-star review doesn't beat fifty 4.6s).
- Weights 0.6 / 0.4 as in the original; the collaborative part fades in as a player's history grows, and new players
  get content and popularity only (the cold-start fallback).
Candidates come from the backend (what Discover would show now), so a facility that opened today can be suggested.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

CF_WEIGHT = 0.6
CONTENT_WEIGHT = 0.4
PRIOR_RATING, PRIOR_REVIEWS = 4.0, 5  # Bayesian rating: pull towards 4.0 as if from 5 reviews


def fit(interactions: pd.DataFrame) -> dict:
    """Item-item cosine similarity and popularity from the interaction table (user, ground, bookings, rating)."""
    if interactions.empty:
        return {"grounds": [], "similarity": np.zeros((0, 0)), "popularity": {}, "users": 0}
    df = interactions.copy()
    # Implicit feedback: more bookings = stronger, a low rating weakens it.
    df["strength"] = np.log1p(df["bookings"].astype(float)) * np.where(df["rating"].fillna(4) <= 2, 0.3, 1.0)
    m = df.pivot_table(index="user_id", columns="ground_id", values="strength", aggfunc="sum", fill_value=0.0)
    grounds = [str(g) for g in m.columns]
    v = m.to_numpy().T  # grounds x users
    norms = np.linalg.norm(v, axis=1, keepdims=True)
    norms[norms == 0] = 1
    unit = v / norms
    sim = unit @ unit.T
    np.fill_diagonal(sim, 0.0)
    popularity = df.groupby("ground_id")["user_id"].nunique()
    pop = {str(k): float(v) for k, v in (popularity / popularity.max()).items()} if len(popularity) else {}
    return {"grounds": grounds, "similarity": sim, "popularity": pop, "users": int(m.shape[0])}


def _bayes(rating: float, reviews: int) -> float:
    return (rating * reviews + PRIOR_RATING * PRIOR_REVIEWS) / (reviews + PRIOR_REVIEWS)


def rank(
    artifact: dict,
    history: pd.DataFrame,
    candidates: pd.DataFrame,
    distances: dict[str, float | None],
    sports: list[str],
    typical_hourly: float | None,
    top_n: int = 5,
) -> list[dict]:
    """history: this player's (ground_id, bookings, rating); candidates: GROUND_FEATURES rows."""
    if candidates.empty:
        return []
    index = {g: i for i, g in enumerate(artifact["grounds"])}
    sim = artifact["similarity"]
    hist = {str(r.ground_id): float(np.log1p(r.bookings)) * (0.3 if (r.rating or 4) <= 2 else 1.0) for r in history.itertuples()}
    n_hist = len(hist)
    cf_weight = CF_WEIGHT * min(1.0, n_hist / 3) if n_hist and len(index) > 1 else 0.0
    content_weight = 1.0 - cf_weight if cf_weight else 1.0
    liked = {s.lower() for s in sports}

    scored = []
    for r in candidates.itertuples():
        gid = str(r.ground_id)
        reasons: list[str] = []
        # collaborative
        cf = 0.0
        best_from = None
        if cf_weight and gid in index:
            for h, w in hist.items():
                if h in index and h != gid:
                    s = float(sim[index[gid], index[h]]) * w
                    if s > cf:
                        best_from = h
                    cf += s
            cf = cf / (sum(hist.values()) or 1)
        # content
        g_sports = {s.lower() for s in (r.sports or [])}
        sport_match = 1.0 if liked & g_sports else (0.5 if not liked else 0.0)
        d = distances.get(gid)
        proximity = 0.5 if d is None else (1.0 if d <= 5 else 0.5 if d <= 10 else max(0.0, 1 - d / 30))
        rating = _bayes(float(r.rating or 0), int(r.reviews or 0)) / 5.0
        if typical_hourly and r.min_hourly:
            price_fit = max(0.0, 1 - abs(float(r.min_hourly) - typical_hourly) / max(typical_hourly, 1))
        else:
            price_fit = 0.5
        content = 0.4 * sport_match + 0.25 * proximity + 0.2 * rating + 0.15 * price_fit
        popularity = artifact["popularity"].get(gid, 0.0)
        score = cf_weight * min(1.0, cf * 3) + content_weight * content + 0.05 * popularity

        if best_from is not None and cf > 0.05:
            reasons.append("similar_players")
        if liked & g_sports:
            reasons.append("your_sport")
        if d is not None and d <= 5:
            reasons.append("nearby")
        if (r.reviews or 0) >= 3 and (r.rating or 0) >= 4.3:
            reasons.append("highly_rated")
        if typical_hourly and price_fit >= 0.8:
            reasons.append("your_price")
        if n_hist == 0 and popularity >= 0.5:
            reasons.append("popular")
        scored.append({
            "ground_id": gid, "score": round(float(score), 4), "reasons": reasons, "already_played": gid in hist,
            # The collaborative part alone (0..1), for the backend's explainable ranking; None when it couldn't apply.
            "cf": round(float(min(1.0, cf * 3)), 4) if cf_weight else None,
        })

    # Somewhere new first; places they already play are still listed after, as they're good suggestions too.
    scored.sort(key=lambda x: (x["already_played"], -x["score"]))
    return scored[:top_n]


def evaluate(interactions: pd.DataFrame, k: int = 5) -> dict | None:
    """Leave-latest-out: hide each player's most recent facility; is it in their top k? Compared with 'most popular'."""
    users = interactions.groupby("user_id")["ground_id"].nunique()
    eligible = users[users >= 2].index
    if len(eligible) < 10:
        return None
    hits = hits_pop = 0
    all_grounds = interactions["ground_id"].astype(str).unique()
    for u in eligible:
        mine = interactions[interactions["user_id"] == u].sort_values("last_date")
        hidden = str(mine.iloc[-1]["ground_id"])
        train = interactions[~((interactions["user_id"] == u) & (interactions["ground_id"].astype(str) == hidden))]
        art = fit(train)
        index = {g: i for i, g in enumerate(art["grounds"])}
        hist = [str(g) for g in mine.iloc[:-1]["ground_id"]]
        scores = {}
        for g in all_grounds:
            if g in hist:
                continue
            s = sum(float(art["similarity"][index[g], index[h]]) for h in hist if g in index and h in index)
            scores[g] = s + 0.01 * art["popularity"].get(g, 0)
        top = sorted(scores, key=scores.get, reverse=True)[:k]
        pop = sorted((g for g in all_grounds if g not in hist), key=lambda g: art["popularity"].get(g, 0), reverse=True)[:k]
        hits += hidden in top
        hits_pop += hidden in pop
    n = len(eligible)
    return {"players": int(n), "hit_rate": round(hits / n, 3), "baseline_hit_rate": round(hits_pop / n, 3), "k": k}


def distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))
