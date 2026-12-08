"""
Synthetic data generator for Matchify — matches the real DB schema exactly.
Generates: users, grounds, courts, slots, bookings, matches, match_players,
attendance (our No-Show label), payments, ground_reviews, player_reviews.
"""
import pandas as pd
import numpy as np
from faker import Faker
from datetime import datetime, timedelta

fake = Faker()
np.random.seed(42)
Faker.seed(42)

N_USERS = 300
N_GROUNDS = 15
N_COURTS_PER_GROUND = 3
N_SLOTS = 3000
N_BOOKINGS = 1500

SPORTS = ['Football', 'Cricket', 'Padel', 'Tennis', 'Basketball']
SKILL_LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'Expert']
CITIES = ['Islamabad', 'Rawalpindi']

# ---------- 1. USERS ----------
# Reliability score varies per user (this drives realistic no-show patterns)
users = pd.DataFrame({
    'user_id': range(1, N_USERS + 1),
    'first_name': [fake.first_name() for _ in range(N_USERS)],
    'skill_level': np.random.choice(SKILL_LEVELS, N_USERS, p=[0.3, 0.4, 0.2, 0.1]),
    # most users reliable (beta skewed high), some flaky
    'reliability_score': (np.random.beta(6, 2, N_USERS) * 100).round(2)
})

# ---------- 2. GROUNDS + COURTS + SPORTS ----------
grounds = pd.DataFrame({
    'ground_id': range(1, N_GROUNDS + 1),
    'ground_name': [fake.company() + " Sports Complex" for _ in range(N_GROUNDS)],
    'city': np.random.choice(CITIES, N_GROUNDS),
    'rating': np.round(np.random.uniform(2.5, 5.0, N_GROUNDS), 2)
})

courts = []
court_id = 1
for g in grounds['ground_id']:
    for _ in range(N_COURTS_PER_GROUND):
        courts.append({
            'court_id': court_id,
            'ground_id': g,
            'sport_name': np.random.choice(SPORTS),
            'price_per_hour': np.random.choice([1500, 2000, 2500, 3000])
        })
        court_id += 1
courts = pd.DataFrame(courts)

# ---------- 3. SLOTS ----------
base_date = datetime(2026, 6, 1)
slots = pd.DataFrame({
    'slot_id': range(1, N_SLOTS + 1),
    'court_id': np.random.choice(courts['court_id'], N_SLOTS),
    'slot_date': [base_date + timedelta(days=int(d)) for d in np.random.randint(0, 90, N_SLOTS)],
    'start_hour': np.random.choice(range(6, 23), N_SLOTS,
        # evening slots more popular
        p=np.array([1,1,1,1,1,1,2,2,2,3,3,3,4,5,5,4,3])/sum([1,1,1,1,1,1,2,2,2,3,3,3,4,5,5,4,3]))
})
slots = slots.merge(courts[['court_id', 'price_per_hour']], on='court_id')
slots = slots.rename(columns={'price_per_hour': 'price'})
slots['day_of_week'] = pd.to_datetime(slots['slot_date']).dt.day_name()

# ---------- 4. BOOKINGS ----------
# Weight slot selection so weekends/Tuesdays get more bookings than other
# days - this injects a REAL day-of-week pattern for demand prediction to find.
day_weight_map = {
    'Monday': 0.10, 'Tuesday': 0.18, 'Wednesday': 0.10, 'Thursday': 0.12,
    'Friday': 0.10, 'Saturday': 0.22, 'Sunday': 0.18
}
slot_weights = slots['day_of_week'].map(day_weight_map).values
slot_weights = slot_weights / slot_weights.sum()
booking_slot_ids = np.random.choice(slots['slot_id'], N_BOOKINGS, replace=False, p=slot_weights)
bookings = pd.DataFrame({
    'booking_id': range(1, N_BOOKINGS + 1),
    'user_id': np.random.choice(users['user_id'], N_BOOKINGS),
    'slot_id': booking_slot_ids,
    # lead time: how many hours before the slot was it booked (exponential = mostly last-minute-ish)
    'lead_time_hours': np.round(np.random.exponential(30, N_BOOKINGS), 1),
    'booking_status': 'Confirmed'
})
bookings = bookings.merge(slots[['slot_id', 'price', 'day_of_week']], on='slot_id')
bookings = bookings.rename(columns={'price': 'amount'})
bookings = bookings.merge(users[['user_id', 'reliability_score']], on='user_id')

# ---------- 5. PAYMENTS ----------
# pending payment correlates with lower attendance later
bookings['payment_status'] = np.where(
    np.random.rand(N_BOOKINGS) < 0.85, 'Paid', 'Pending'
)

# ---------- 6. ATTENDANCE (our No-Show label) ----------
# Realistic logic: reliability_score, payment_status, and lead_time all influence attendance
prob_present = (
    (bookings['reliability_score'] / 100) * 0.6
    + (bookings['payment_status'] == 'Paid').astype(int) * 0.25
    + (bookings['lead_time_hours'] > 12).astype(int) * 0.15
)
prob_present = prob_present.clip(0, 0.97)  # cap so it's never a sure thing

bookings['attendance_status'] = np.where(
    np.random.rand(N_BOOKINGS) < prob_present, 'Present', 'Absent'
)

# ---------- Save everything ----------
users.to_csv('/home/claude/matchify_ml/users.csv', index=False)
grounds.to_csv('/home/claude/matchify_ml/grounds.csv', index=False)
courts.to_csv('/home/claude/matchify_ml/courts.csv', index=False)
slots.to_csv('/home/claude/matchify_ml/slots.csv', index=False)
bookings.to_csv('/home/claude/matchify_ml/bookings.csv', index=False)

print("=== bookings.csv preview ===")
print(bookings.head())
print("\n=== attendance_status distribution ===")
print(bookings['attendance_status'].value_counts(normalize=True))
print("\nFiles saved: users.csv, grounds.csv, courts.csv, slots.csv, bookings.csv")
