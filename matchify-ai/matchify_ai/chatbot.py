"""Chatbot: intent classification with an LLM fallback (proposal 6.14, "Chatbot Support Module").

- Scripted flows: TF-IDF (words and character n-grams, which cope with spelling and Roman Urdu) + logistic regression
  (Bilal's original: SVC(probability=True), deprecated in scikit-learn 1.9). The proposal's threshold, 0.65, decides
  between a scripted answer and the fallback; below it the backend offers "did you mean" choices (the next guesses).
- Fallback: a large language model (Groq) with the platform's scope and the user's own facts, told to stay on topic.
- Language: Urdu script and Roman Urdu are detected so the reply can match.
"""
from __future__ import annotations

import logging
import re

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import FeatureUnion, Pipeline
from sklearn.feature_extraction.text import TfidfVectorizer

import config
from .intents import INTENTS, MORE, SCOPE_TOPICS, expanded

log = logging.getLogger("matchify.ai.chatbot")

CONFIDENCE_THRESHOLD = 0.65  # proposal: scripted flow at >= 0.65, LLM below
MAX_MESSAGE = 500

_URDU = re.compile(r"[؀-ۿ]")
_ROMAN = {
    "kya", "hai", "hain", "mujhe", "mera", "meri", "mere", "kaise", "kahan", "kab", "kyun", "nahi", "karna", "karni",
    "karo", "kar", "chahiye", "kitna", "kitne", "aap", "ap", "batao", "hoga", "hogi", "wapas", "paise", "kal", "aaj",
    "ghante", "acha", "koi", "dobara", "lagte", "milega", "milenge", "sakta", "sakti", "shukriya", "bohat", "zyada",
}


def language(text: str) -> str:
    if _URDU.search(text):
        return "ur"
    words = set(re.findall(r"[a-z]+", text.lower()))
    return "ur-roman" if len(words & _ROMAN) >= 1 and len(words) <= 40 and len(words & _ROMAN) / max(len(words), 1) >= 0.15 else "en"


def seed_examples() -> pd.DataFrame:
    """Hand-written examples plus templated ones (marked, so tests use hand-written questions only)."""
    hand = {(t, i) for i, texts in INTENTS.items() for t in texts} | {(t, i) for i, texts in MORE.items() for t in texts}
    rows = [(t, i, (t, i) in hand) for i, texts in expanded().items() for t in texts]
    return pd.DataFrame(rows, columns=["text", "intent", "hand"]).drop_duplicates(["text"]).reset_index(drop=True)


def CLASSIFIER():
    # Compared with a calibrated linear SVM (Bilal's SVC, made calibrated) by 5-fold cross-validation on hand-written
    # questions: similar accuracy (~77%), but logistic regression is confident more often at the 0.65 threshold
    # (answers ~52% of questions by script, ~91% of those correctly; the SVM: 37%).
    return LogisticRegression(C=20, max_iter=3000)


def _pipeline() -> Pipeline:
    features = FeatureUnion(
        [
            ("words", TfidfVectorizer(lowercase=True, ngram_range=(1, 2), sublinear_tf=True)),
            ("chars", TfidfVectorizer(lowercase=True, analyzer="char_wb", ngram_range=(2, 5), sublinear_tf=True)),
        ]
    )
    return Pipeline([("features", features), ("clf", CLASSIFIER())])


def fit(data: pd.DataFrame, weights: np.ndarray | None = None) -> Pipeline:
    model = _pipeline()
    model.fit(data["text"], data["intent"], clf__sample_weight=weights)
    return model


def evaluate(model: Pipeline, data: pd.DataFrame) -> dict:
    pred = model.predict(data["text"])
    proba = model.predict_proba(data["text"]).max(axis=1)
    confident = proba >= CONFIDENCE_THRESHOLD
    return {
        "rows": int(len(data)),
        "accuracy": round(float(accuracy_score(data["intent"], pred)), 3),
        "macro_f1": round(float(f1_score(data["intent"], pred, average="macro")), 3),
        "answered_by_script": round(float(confident.mean()), 3),
        "script_accuracy": round(float((pred[confident] == data["intent"].to_numpy()[confident]).mean()), 3) if confident.any() else None,
    }


def split(data: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Test on hand-written questions only (templated ones would make the score look better than it is)."""
    hand = data[data["hand"]]
    train_hand, test = train_test_split(hand, test_size=0.2, random_state=42, stratify=hand["intent"])
    return pd.concat([train_hand, data[~data["hand"]]]), test


def classify(model: Pipeline, message: str) -> dict:
    text = message.strip()[:MAX_MESSAGE]
    proba = model.predict_proba([text])[0]
    order = np.argsort(-proba)
    classes = model.classes_
    best = float(proba[order[0]])
    return {
        "intent": str(classes[order[0]]),
        "confidence": round(best, 3),
        "scripted": best >= CONFIDENCE_THRESHOLD,
        "alternatives": [{"intent": str(classes[j]), "confidence": round(float(proba[j]), 3)} for j in order[1:3]],
        "language": language(text),
    }


# ---------------------------------------------------------------- LLM fallback
_client = None


def _groq():
    global _client
    if _client is None and config.GROQ_API_KEY:
        try:
            from groq import Groq

            _client = Groq(api_key=config.GROQ_API_KEY, timeout=12.0)
        except Exception:  # pragma: no cover - package missing or bad key
            log.exception("could not start the Groq client")
    return _client


def llm_available() -> bool:
    return bool(config.GROQ_API_KEY)


def system_prompt(context: dict) -> str:
    lang = {"ur": "Urdu (in Urdu script)", "ur-roman": "Roman Urdu (Urdu written in English letters)"}.get(context.get("language", "en"), "English")
    facts = "\n".join(f"- {f}" for f in context.get("facts", [])[:15]) or "- (none)"
    return (
        "You are the Matchify assistant. Matchify is a sports facility booking and player-matching app in Islamabad and "
        "Rawalpindi (futsal, cricket, padel, badminton and more).\n"
        f"You help with: {'; '.join(SCOPE_TOPICS)}.\n"
        "If a question is about anything else, politely say you can only help with Matchify and sports bookings, and don't "
        "answer the off-topic part. Never invent prices, bookings, policies or features: use only the facts below, and when "
        "you don't know, say so and suggest 'Talk to support'. Never ask for passwords or card numbers.\n"
        f"Reply in {lang}, in at most 3 short sentences.\n"
        f"The user is {context.get('name') or 'a user'}, a {context.get('role', 'player').replace('_', ' ')}.\n"
        f"Facts about this user and Matchify right now:\n{facts}"
    )


def llm_reply(message: str, context: dict, history: list[dict] | None = None) -> str | None:
    client = _groq()
    if client is None:
        return None
    messages = [{"role": "system", "content": system_prompt(context)}]
    for turn in (history or [])[-6:]:
        if turn.get("role") in ("user", "assistant") and isinstance(turn.get("content"), str):
            messages.append({"role": turn["role"], "content": turn["content"][:MAX_MESSAGE]})
    messages.append({"role": "user", "content": message.strip()[:MAX_MESSAGE]})
    try:
        extra = {"reasoning_effort": "low"} if config.GROQ_MODEL.startswith("openai/gpt-oss") else {}
        # Reasoning models spend part of the budget thinking, so leave room for a three-sentence answer.
        response = client.chat.completions.create(model=config.GROQ_MODEL, messages=messages, max_tokens=700, temperature=0.3, **extra)
        text = (response.choices[0].message.content or "").strip()
        return text or None
    except Exception:
        log.exception("LLM fallback failed")
        return None
