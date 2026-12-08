"""
Save all trained models + preprocessing objects to disk for API serving.
Run this once (or whenever retraining on new data) - the FastAPI app
loads these .pkl files at startup rather than retraining live.
"""
import pandas as pd
import numpy as np
import joblib
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression, LinearRegression
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.svm import SVC

DATA_DIR = '/home/claude/matchify_ml'
MODEL_DIR = '/home/claude/matchify_ml/models'
import os
os.makedirs(MODEL_DIR, exist_ok=True)

# =========================================================
# 1. NO-SHOW MODEL
# =========================================================
bookings = pd.read_csv(f'{DATA_DIR}/bookings.csv')
bookings['target'] = (bookings['attendance_status'] == 'Absent').astype(int)
bookings['payment_paid'] = (bookings['payment_status'] == 'Paid').astype(int)
day_dummies = pd.get_dummies(bookings['day_of_week'], prefix='day', drop_first=True)
bookings_ns = pd.concat([bookings, day_dummies], axis=1)
feature_cols_ns = ['lead_time_hours', 'reliability_score', 'payment_paid', 'amount'] + list(day_dummies.columns)

X = bookings_ns[feature_cols_ns]
y = bookings_ns['target']
X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42, stratify=y)

scaler_ns = StandardScaler()
X_train_scaled = scaler_ns.fit_transform(X_train)
noshow_model = LogisticRegression(class_weight='balanced', random_state=42)
noshow_model.fit(X_train_scaled, y_train)

joblib.dump(noshow_model, f'{MODEL_DIR}/noshow_model.pkl')
joblib.dump(scaler_ns, f'{MODEL_DIR}/noshow_scaler.pkl')
joblib.dump(feature_cols_ns, f'{MODEL_DIR}/noshow_features.pkl')
print("Saved: no-show model")

# =========================================================
# 2. RECOMMENDATION DATA (precomputed matrices, not a "model" per se)
# =========================================================
slots = pd.read_csv(f'{DATA_DIR}/slots.csv')
courts = pd.read_csv(f'{DATA_DIR}/courts.csv')
grounds = pd.read_csv(f'{DATA_DIR}/grounds.csv')

df_rec = bookings.merge(slots[['slot_id', 'court_id']], on='slot_id')
df_rec = df_rec.merge(courts[['court_id', 'ground_id', 'sport_name']], on='court_id')
df_rec = df_rec.merge(grounds[['ground_id', 'city', 'rating']], on='ground_id')

interaction = df_rec.groupby(['user_id', 'ground_id']).size().reset_index(name='booking_count')
user_item_matrix = interaction.pivot(index='user_id', columns='ground_id', values='booking_count').fillna(0)

joblib.dump(user_item_matrix, f'{MODEL_DIR}/user_item_matrix.pkl')
joblib.dump(grounds, f'{MODEL_DIR}/grounds_ref.pkl')
joblib.dump(courts, f'{MODEL_DIR}/courts_ref.pkl')
print("Saved: recommendation data")

# =========================================================
# 3. DEMAND PREDICTION MODEL
# =========================================================
df_demand = bookings.merge(slots[['slot_id', 'slot_date']], on='slot_id')
df_demand['slot_date'] = pd.to_datetime(df_demand['slot_date'])
daily = df_demand.groupby('slot_date').size().reset_index(name='booking_count')
full_range = pd.date_range(daily['slot_date'].min(), daily['slot_date'].max(), freq='D')
daily = daily.set_index('slot_date').reindex(full_range, fill_value=0).rename_axis('slot_date').reset_index()
daily['day_index'] = range(len(daily))
daily['day_of_week'] = daily['slot_date'].dt.dayofweek
dow_dummies = pd.get_dummies(daily['day_of_week'], prefix='dow', drop_first=True)
daily = pd.concat([daily, dow_dummies], axis=1)
feature_cols_demand = ['day_index'] + list(dow_dummies.columns)

demand_model = LinearRegression()
demand_model.fit(daily[feature_cols_demand], daily['booking_count'])

joblib.dump(demand_model, f'{MODEL_DIR}/demand_model.pkl')
joblib.dump(feature_cols_demand, f'{MODEL_DIR}/demand_features.pkl')
joblib.dump(int(daily['day_index'].max()), f'{MODEL_DIR}/demand_last_index.pkl')
joblib.dump(daily['slot_date'].max(), f'{MODEL_DIR}/demand_last_date.pkl')
print("Saved: demand prediction model")

# =========================================================
# 4. CHATBOT INTENT MODEL
# =========================================================
training_data = [
    ("how do I book a ground", "booking_query"), ("I want to reserve a court for tomorrow", "booking_query"),
    ("can I book a football ground this weekend", "booking_query"), ("show me available slots", "booking_query"),
    ("book cricket ground near me", "booking_query"), ("I need to reserve a court", "booking_query"),
    ("what slots are free tonight", "booking_query"), ("reserve a tennis court for me", "booking_query"),
    ("can I get a slot this evening", "booking_query"), ("book me a padel court", "booking_query"),
    ("is any court open right now", "booking_query"), ("I'd like to make a reservation", "booking_query"),
    ("looking to book a ground for Sunday", "booking_query"), ("get me a slot for basketball", "booking_query"),
    ("how do I cancel my booking", "cancellation"), ("I want to cancel my reservation", "cancellation"),
    ("cancel my match please", "cancellation"), ("how to get a refund for cancelled booking", "cancellation"),
    ("I need to cancel", "cancellation"), ("undo my booking", "cancellation"),
    ("please cancel my slot for today", "cancellation"), ("I can't make it, cancel please", "cancellation"),
    ("remove my reservation", "cancellation"), ("what is your cancellation policy", "cancellation"),
    ("can I get my money back if I cancel", "cancellation"), ("cancel booking number 452", "cancellation"),
    ("how much does it cost per hour", "pricing_question"), ("what is the price for tennis court", "pricing_question"),
    ("is there a discount for regular players", "pricing_question"), ("how much for football ground booking", "pricing_question"),
    ("what are your rates", "pricing_question"), ("how much do I need to pay", "pricing_question"),
    ("what's the hourly rate", "pricing_question"), ("do you have any offers or discounts", "pricing_question"),
    ("pricing for cricket ground", "pricing_question"), ("cost of booking a court for 2 hours", "pricing_question"),
    ("hi", "greeting"), ("hello", "greeting"), ("hey there", "greeting"), ("good morning", "greeting"),
    ("assalam o alaikum", "greeting"), ("hey", "greeting"), ("hi there", "greeting"), ("good evening", "greeting"),
    ("salam", "greeting"), ("yo", "greeting"),
    ("I need players for my match", "find_players"), ("looking for teammates", "find_players"),
    ("find me a team to play with", "find_players"), ("can I join a public match", "find_players"),
    ("need one more player for cricket", "find_players"), ("anyone want to join my football match", "find_players"),
    ("looking to join a game this weekend", "find_players"), ("need 2 more players for basketball", "find_players"),
    ("find a match I can join", "find_players"), ("who wants to play tennis with me", "find_players"),
]
df_train = pd.DataFrame(training_data, columns=['text', 'intent'])

vectorizer = TfidfVectorizer(lowercase=True, stop_words='english', ngram_range=(1, 2))
X_chat = vectorizer.fit_transform(df_train['text'])
y_chat = df_train['intent']

chatbot_model = SVC(kernel='linear', probability=True, random_state=42)
chatbot_model.fit(X_chat, y_chat)

joblib.dump(chatbot_model, f'{MODEL_DIR}/chatbot_model.pkl')
joblib.dump(vectorizer, f'{MODEL_DIR}/chatbot_vectorizer.pkl')
print("Saved: chatbot intent model")

print("\nAll models saved to:", MODEL_DIR)
print(os.listdir(MODEL_DIR))
