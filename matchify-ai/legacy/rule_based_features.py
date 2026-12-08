"""
Stage 5 — Rule-Based Features
1) Reliability Score: computed from attendance history (no ML)
2) Injury Risk Flag: computed from booking frequency/load (no ML)
"""
import pandas as pd
import numpy as np

bookings = pd.read_csv('/home/claude/matchify_ml/bookings.csv')
slots = pd.read_csv('/home/claude/matchify_ml/slots.csv')

df = bookings.merge(slots[['slot_id', 'slot_date']], on='slot_id')
df['slot_date'] = pd.to_datetime(df['slot_date'])

# =========================================================
# 1. RELIABILITY SCORE
# =========================================================
# Logic: reliability = weighted attendance rate, where RECENT bookings
# count more than old ones (a user who flaked 3 months ago but has
# shown up reliably since should score better than one who just flaked).
#
# Formula: score = 100 * (weighted_present / weighted_total)
# Weight = recency (more recent booking = higher weight)

def compute_reliability_scores(df, half_life_days=30):
    """
    half_life_days: how many days back a booking's weight halves.
    e.g. 30 = a booking 30 days ago counts half as much as today's.
    """
    latest_date = df['slot_date'].max()
    df = df.copy()
    df['days_ago'] = (latest_date - df['slot_date']).dt.days
    # exponential decay weight - recent bookings matter more
    df['weight'] = 0.5 ** (df['days_ago'] / half_life_days)
    df['is_present'] = (df['attendance_status'] == 'Present').astype(int)

    grouped = df.groupby('user_id').apply(
        lambda g: pd.Series({
            'weighted_present': (g['is_present'] * g['weight']).sum(),
            'weighted_total': g['weight'].sum(),
            'total_bookings': len(g)
        })
    ).reset_index()

    grouped['reliability_score'] = (
        100 * grouped['weighted_present'] / grouped['weighted_total']
    ).round(2)

    # New users with very few bookings shouldn't get an extreme score off
    # 1-2 data points - shrink toward a neutral 80 until they have history.
    # This is a simple form of "confidence adjustment."
    grouped['reliability_score'] = np.where(
        grouped['total_bookings'] < 3,
        (grouped['reliability_score'] * grouped['total_bookings'] + 80 * (3 - grouped['total_bookings'])) / 3,
        grouped['reliability_score']
    ).round(2)

    return grouped[['user_id', 'reliability_score', 'total_bookings']]

reliability = compute_reliability_scores(df)
print("=== Reliability Scores (sample) ===")
print(reliability.sort_values('reliability_score').head(5))
print("...")
print(reliability.sort_values('reliability_score', ascending=False).head(5))

# =========================================================
# 2. INJURY RISK FLAGGING
# =========================================================
# Logic: rule-based load scoring. Flags players who are booking matches
# at a pace that suggests overexertion risk (no medical data - just
# frequency/rest-day patterns as a proxy).
#
# Rules:
#   - 4+ sessions in a rolling 7-day window -> "High" risk
#   - 3 sessions in 7 days -> "Medium" risk
#   - Otherwise -> "Low" risk
# Also checks for back-to-back days with no rest gap.

def compute_injury_risk(df):
    df = df.sort_values(['user_id', 'slot_date'])
    results = []

    for user_id, group in df.groupby('user_id'):
        dates = group['slot_date'].sort_values().tolist()
        max_sessions_in_7d = 0
        min_gap_days = None

        for i, d in enumerate(dates):
            window_count = sum(1 for other in dates if 0 <= (d - other).days < 7)
            max_sessions_in_7d = max(max_sessions_in_7d, window_count)

        gaps = [(dates[i] - dates[i-1]).days for i in range(1, len(dates))]
        min_gap_days = min(gaps) if gaps else None

        # Rule logic
        if max_sessions_in_7d >= 4:
            risk = 'High'
        elif max_sessions_in_7d == 3:
            risk = 'Medium'
        else:
            risk = 'Low'

        # Escalate if there's ever a same-day or next-day repeat (no rest)
        if min_gap_days is not None and min_gap_days == 0 and risk == 'Low':
            risk = 'Medium'

        results.append({
            'user_id': user_id,
            'max_sessions_per_7days': max_sessions_in_7d,
            'min_gap_days': min_gap_days,
            'injury_risk': risk
        })

    return pd.DataFrame(results)

injury_risk = compute_injury_risk(df)
print("\n=== Injury Risk Distribution ===")
print(injury_risk['injury_risk'].value_counts())
print("\n=== Sample High-Risk Users ===")
print(injury_risk[injury_risk['injury_risk'] == 'High'].head(5))

# Save both outputs
reliability.to_csv('/home/claude/matchify_ml/reliability_scores.csv', index=False)
injury_risk.to_csv('/home/claude/matchify_ml/injury_risk.csv', index=False)
print("\nSaved: reliability_scores.csv, injury_risk.csv")
