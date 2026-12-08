"""Demand prediction: how likely each upcoming slot is to be booked, per facility and hour.

Technique: logistic regression on past slots (booked or not) with the facility, sport, day of week, hour and price
(relative to the court's normal price, so peak pricing is taken into account). Bilal's original model forecast one
platform-wide daily total with a linear trend; the proposal asks for "expected demand per time slot ... per ground", which
this does. A facility the model hasn't seen yet uses the platform-wide pattern for its sport, day and hour.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

SURGE_FACTOR = 1.3  # tomorrow is a surge when expected bookings are 30% above a usual day
SURGE_MINIMUM = 3  # ...and at least this many (a jump from 1 to 2 isn't a surge)


def prepare(df: pd.DataFrame) -> pd.DataFrame:
    """Real rows from the queries -> the shared columns (synthetic rows already have them)."""
    out = pd.DataFrame(
        {
            "ground_key": "g" + df["ground_id"].astype(str),
            "sport": df["sport"].astype(str),
            "dow": pd.to_numeric(df["dow"]).astype(int),
            "hour": pd.to_numeric(df["hour"]).astype(int),
            "hours": pd.to_numeric(df["hours"]).astype(float),
            "price_ratio": (pd.to_numeric(df["price"]) / pd.to_numeric(df["normal_price"]).replace(0, np.nan)).fillna(1.0),
        }
    )
    if "booked" in df:
        out["booked"] = pd.to_numeric(df["booked"]).astype(int)
    if "slot_date" in df:
        out["slot_date"] = pd.to_datetime(df["slot_date"])
    return out


def _design(df: pd.DataFrame, columns: list[str] | None = None) -> tuple[pd.DataFrame, list[str]]:
    parts = [
        pd.get_dummies(df["ground_key"], prefix="g", dtype=float),
        pd.get_dummies(df["sport"].str.lower(), prefix="sport", dtype=float),
        pd.get_dummies(df["dow"], prefix="dow", dtype=float),
        pd.get_dummies(df["hour"].clip(6, 23), prefix="h", dtype=float),
        pd.DataFrame(
            {
                "weekend": df["dow"].isin([6, 7]).astype(float),
                "log_price_ratio": np.log(df["price_ratio"].clip(0.3, 3.0)),
                "hours": df["hours"].clip(0.25, 4.0),
            },
            index=df.index,
        ),
    ]
    X = pd.concat(parts, axis=1)
    if columns is None:
        columns = list(X.columns)
    return X.reindex(columns=columns, fill_value=0.0), columns


def fit(data: pd.DataFrame, weights: np.ndarray | None = None) -> dict:
    X, columns = _design(data)
    model = LogisticRegression(C=1.0, max_iter=2000)
    model.fit(X, data["booked"].astype(int), sample_weight=weights)
    return {"model": model, "columns": columns}


def probabilities(artifact: dict, rows: pd.DataFrame) -> np.ndarray:
    if rows.empty:
        return np.array([])
    X, _ = _design(rows, artifact["columns"])
    return artifact["model"].predict_proba(X)[:, 1]


def evaluate(artifact: dict, data: pd.DataFrame) -> dict:
    y = data["booked"].astype(int).to_numpy()
    p = probabilities(artifact, data)
    out = {
        "rows": int(len(y)),
        "booked_rate": round(float(y.mean()), 3),
        "predicted_rate": round(float(p.mean()), 3),
        "log_loss": round(float(log_loss(y, p, labels=[0, 1])), 4),
        "brier": round(float(brier_score_loss(y, p)), 4),
    }
    if len(set(y)) == 2:
        out["auc"] = round(float(roc_auc_score(y, p)), 3)
    return out


def baseline_metrics(train: pd.DataFrame, test: pd.DataFrame) -> dict:
    """The naive forecast: each facility-hour's past booking rate."""
    rates = train.groupby(["ground_key", "hour"])["booked"].mean()
    overall = float(train["booked"].mean()) if len(train) else 0.3
    p = np.array([rates.get((g, h), overall) for g, h in zip(test["ground_key"], test["hour"])]).clip(0.01, 0.99)
    y = test["booked"].astype(int).to_numpy()
    return {"log_loss": round(float(log_loss(y, p, labels=[0, 1])), 4), "brier": round(float(brier_score_loss(y, p)), 4)}


def split_by_time(real: pd.DataFrame, minimum_rows: int = 200, minimum_days: int = 14) -> tuple[pd.DataFrame, pd.DataFrame | None]:
    if len(real) < minimum_rows or real["slot_date"].nunique() < minimum_days:
        return real, None
    days = sorted(real["slot_date"].unique())
    cut = days[-max(3, math.ceil(len(days) * 0.2))]
    train, test = real[real["slot_date"] < cut], real[real["slot_date"] >= cut]
    if test["booked"].nunique() < 2 or train.empty:
        return real, None
    return train, test


def forecast(artifact: dict, upcoming: pd.DataFrame, typical: dict[str, float], today: str) -> dict:
    """Per facility: each upcoming slot's chance, expected bookings per day, a day x hour heat map and a surge flag."""
    result: dict[str, dict] = {}
    if upcoming.empty:
        return result
    rows = prepare(upcoming)
    probs = probabilities(artifact, rows)
    upcoming = upcoming.assign(probability=np.where(upcoming["booked"].astype(int) == 1, 1.0, probs))
    upcoming["date"] = pd.to_datetime(upcoming["slot_date"]).dt.strftime("%Y-%m-%d")
    tomorrow = (pd.Timestamp(today) + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
    for gid, g in upcoming.groupby("ground_id"):
        daily = g.groupby("date").agg(expected=("probability", "sum"), booked=("booked", "sum"), slots=("slot_id", "count")).reset_index()
        heat = g.assign(hour=g["hour"].astype(int)).groupby(["dow", "hour"])["probability"].mean().reset_index()
        usual = float(typical.get(str(gid), 0.0))
        t = daily[daily["date"] == tomorrow]
        expected_tomorrow = float(t["expected"].iloc[0]) if len(t) else 0.0
        result[str(gid)] = {
            "slots": [
                {"slot_id": str(r.slot_id), "date": r.date, "start_time": str(r.start_time)[:5], "probability": round(float(r.probability), 3), "booked": bool(r.booked)}
                for r in g.itertuples()
            ],
            "daily": [
                {"date": r.date, "expected_bookings": round(float(r.expected), 1), "booked": int(r.booked), "slots": int(r.slots)}
                for r in daily.itertuples()
            ],
            "heatmap": [{"dow": int(r.dow), "hour": int(r.hour), "score": round(float(r.probability), 3)} for r in heat.itertuples()],
            "typical_per_day": round(usual, 1),
            "surge_tomorrow": expected_tomorrow >= max(SURGE_MINIMUM, SURGE_FACTOR * usual) and usual > 0,
            "expected_tomorrow": round(expected_tomorrow, 1),
        }
    return result
