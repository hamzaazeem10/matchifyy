"""
Stage 6 — Chatbot: Intent Classification + LLM Fallback Routing
"""
import pandas as pd
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.svm import SVC
from sklearn.model_selection import train_test_split
from sklearn.metrics import classification_report

# ---------- 1. Training data: intent examples ----------
# In production this would grow from real user queries. For now, hand-crafted
# examples per intent - similar structure to how you built the NLP sentiment
# training set in Project 4. Expanded to ~15 examples/intent - still small,
# but enough to demonstrate the pipeline meaningfully.
training_data = [
    # booking_query
    ("how do I book a ground", "booking_query"),
    ("I want to reserve a court for tomorrow", "booking_query"),
    ("can I book a football ground this weekend", "booking_query"),
    ("show me available slots", "booking_query"),
    ("book cricket ground near me", "booking_query"),
    ("I need to reserve a court", "booking_query"),
    ("what slots are free tonight", "booking_query"),
    ("reserve a tennis court for me", "booking_query"),
    ("can I get a slot this evening", "booking_query"),
    ("book me a padel court", "booking_query"),
    ("is any court open right now", "booking_query"),
    ("I'd like to make a reservation", "booking_query"),
    ("looking to book a ground for Sunday", "booking_query"),
    ("get me a slot for basketball", "booking_query"),

    # cancellation
    ("how do I cancel my booking", "cancellation"),
    ("I want to cancel my reservation", "cancellation"),
    ("cancel my match please", "cancellation"),
    ("how to get a refund for cancelled booking", "cancellation"),
    ("I need to cancel", "cancellation"),
    ("undo my booking", "cancellation"),
    ("please cancel my slot for today", "cancellation"),
    ("I can't make it, cancel please", "cancellation"),
    ("remove my reservation", "cancellation"),
    ("what is your cancellation policy", "cancellation"),
    ("can I get my money back if I cancel", "cancellation"),
    ("cancel booking number 452", "cancellation"),

    # pricing_question
    ("how much does it cost per hour", "pricing_question"),
    ("what is the price for tennis court", "pricing_question"),
    ("is there a discount for regular players", "pricing_question"),
    ("how much for football ground booking", "pricing_question"),
    ("what are your rates", "pricing_question"),
    ("how much do I need to pay", "pricing_question"),
    ("what's the hourly rate", "pricing_question"),
    ("do you have any offers or discounts", "pricing_question"),
    ("pricing for cricket ground", "pricing_question"),
    ("cost of booking a court for 2 hours", "pricing_question"),

    # greeting
    ("hi", "greeting"),
    ("hello", "greeting"),
    ("hey there", "greeting"),
    ("good morning", "greeting"),
    ("assalam o alaikum", "greeting"),
    ("hey", "greeting"),
    ("hi there", "greeting"),
    ("good evening", "greeting"),
    ("salam", "greeting"),
    ("yo", "greeting"),

    # find_players
    ("I need players for my match", "find_players"),
    ("looking for teammates", "find_players"),
    ("find me a team to play with", "find_players"),
    ("can I join a public match", "find_players"),
    ("need one more player for cricket", "find_players"),
    ("anyone want to join my football match", "find_players"),
    ("looking to join a game this weekend", "find_players"),
    ("need 2 more players for basketball", "find_players"),
    ("find a match I can join", "find_players"),
    ("who wants to play tennis with me", "find_players"),
]

df_train = pd.DataFrame(training_data, columns=['text', 'intent'])
print(f"Training examples: {len(df_train)}, Intents: {df_train['intent'].nunique()}")
print(df_train['intent'].value_counts())

# ---------- 2. TF-IDF + SVM pipeline ----------
# Same approach as Project 4 (NLP sentiment): TF-IDF converts text to
# numeric vectors, SVM classifies. SVC(probability=True) is needed so
# we get confidence scores, not just hard labels.
vectorizer = TfidfVectorizer(lowercase=True, stop_words='english', ngram_range=(1, 2))
X = vectorizer.fit_transform(df_train['text'])
y = df_train['intent']

X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.25, random_state=42, stratify=y
)

model = SVC(kernel='linear', probability=True, random_state=42)
model.fit(X_train, y_train)

y_pred = model.predict(X_test)
print("\n=== Classification Report (small test set - illustrative) ===")
print(classification_report(y_test, y_pred, zero_division=0))

# ---------- 3. Confidence-threshold routing function ----------
CONFIDENCE_THRESHOLD = 0.45  # below this, route to LLM instead of trusting the label

def classify_intent(message):
    """
    Returns either a confident intent label, or 'LLM_FALLBACK' if the
    model isn't sure - the calling code would then forward the message
    to an LLM API with conversation context.
    """
    vec = vectorizer.transform([message])
    proba = model.predict_proba(vec)[0]
    best_idx = np.argmax(proba)
    best_intent = model.classes_[best_idx]
    confidence = proba[best_idx]

    if confidence < CONFIDENCE_THRESHOLD:
        return {
            'route': 'LLM_FALLBACK',
            'reason': f'low confidence ({confidence:.2f})',
            'closest_guess': best_intent
        }
    else:
        return {
            'route': 'INTENT_HANDLER',
            'intent': best_intent,
            'confidence': round(float(confidence), 2)
        }

# ---------- 5. What LLM_FALLBACK actually does in production ----------
# Placeholder showing the real integration - this file only classifies
# intent locally. When route == 'LLM_FALLBACK', your FastAPI backend
# would call an LLM API with context, e.g.:
#
#   if result['route'] == 'LLM_FALLBACK':
#       response = call_llm_api(
#           system_prompt="You are Matchify's booking assistant...",
#           user_message=msg,
#           context={'user_id': user_id, 'recent_bookings': [...]}
#       )
#   else:
#       response = INTENT_HANDLERS[result['intent']](msg, user_id)
#
# This routing logic itself is the AI/ML deliverable for this feature -
# the LLM call is just an API integration, not something you train.
test_messages = [
    "can I book a badminton court for Friday evening",   # clear booking_query
    "what's your cancellation policy",                    # clear cancellation
    "yo whats good",                                       # ambiguous -> should fallback
    "does the ground have parking and changing rooms",    # out-of-scope -> should fallback
    "hey",                                                  # clear greeting
]

print("\n=== Routing Test ===")
for msg in test_messages:
    result = classify_intent(msg)
    print(f"'{msg}'\n  -> {result}\n")
