"""
Demand Prediction — Moving Average + Linear Regression
Predicts daily booking demand using trend + day-of-week seasonality.
"""
import pandas as pd
import numpy as np
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, r2_score

bookings = pd.read_csv('/home/claude/matchify_ml/bookings.csv')
slots = pd.read_csv('/home/claude/matchify_ml/slots.csv')

df = bookings.merge(slots[['slot_id', 'slot_date', 'start_hour']], on='slot_id')
df['slot_date'] = pd.to_datetime(df['slot_date'])

# ---------- 1. Aggregate: daily booking counts ----------
# This is our target: how many bookings happened per day
daily = df.groupby('slot_date').size().reset_index(name='booking_count')
daily = daily.sort_values('slot_date').reset_index(drop=True)

# Fill in missing dates (days with 0 bookings) so the time-series is continuous
full_range = pd.date_range(daily['slot_date'].min(), daily['slot_date'].max(), freq='D')
daily = daily.set_index('slot_date').reindex(full_range, fill_value=0).rename_axis('slot_date').reset_index()

print("=== Daily booking counts (first 10 days) ===")
print(daily.head(10))

# ---------- 2. Moving average (smoothing, for visualization/sanity check) ----------
# A 7-day moving average smooths out daily noise so we can see the real trend
daily['ma_7'] = daily['booking_count'].rolling(window=7, min_periods=1).mean()

# ---------- 3. Feature engineering for regression ----------
daily['day_index'] = range(len(daily))              # captures trend (time passing)
daily['day_of_week'] = daily['slot_date'].dt.dayofweek  # 0=Monday ... 6=Sunday
dow_dummies = pd.get_dummies(daily['day_of_week'], prefix='dow', drop_first=True)
daily = pd.concat([daily, dow_dummies], axis=1)

feature_cols = ['day_index'] + list(dow_dummies.columns)
X = daily[feature_cols]
y = daily['booking_count']

# ---------- 4. Train/test split (time-aware, NOT random!) ----------
# IMPORTANT: for time-series, we never shuffle randomly - we train on the
# past and test on the future, mimicking how the model will actually be used.
split_point = int(len(daily) * 0.85)
X_train, X_test = X.iloc[:split_point], X.iloc[split_point:]
y_train, y_test = y.iloc[:split_point], y.iloc[split_point:]

model = LinearRegression()
model.fit(X_train, y_train)
y_pred = model.predict(X_test)

print(f"\n=== Model Performance ===")
print(f"MAE (Mean Absolute Error): {mean_absolute_error(y_test, y_pred):.2f} bookings/day")
print(f"R² Score: {r2_score(y_test, y_pred):.3f}")

# ---------- 5. Which days are busiest? (coefficients) ----------
print("\n=== Day-of-week effect (relative to Monday) ===")
dow_names = ['Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']  # Monday dropped as baseline
coef_df = pd.DataFrame({
    'day': dow_names,
    'effect_on_bookings': model.coef_[1:]  # skip day_index coefficient
}).sort_values('effect_on_bookings', ascending=False)
print(coef_df.to_string(index=False))

# ---------- 6. Predict next 7 days ----------
last_index = daily['day_index'].max()
future_dates = pd.date_range(daily['slot_date'].max() + pd.Timedelta(days=1), periods=7)
future_df = pd.DataFrame({'slot_date': future_dates})
future_df['day_index'] = range(last_index + 1, last_index + 8)
future_df['day_of_week'] = future_df['slot_date'].dt.dayofweek
future_dow_dummies = pd.get_dummies(future_df['day_of_week'], prefix='dow', drop_first=True)
# ensure same columns as training (in case some days missing in this 7-day window)
for col in dow_dummies.columns:
    if col not in future_dow_dummies.columns:
        future_dow_dummies[col] = 0
future_dow_dummies = future_dow_dummies[dow_dummies.columns]
future_X = pd.concat([future_df[['day_index']], future_dow_dummies], axis=1)

future_df['predicted_bookings'] = model.predict(future_X).round(1)
print("\n=== Next 7 Days Forecast ===")
print(future_df[['slot_date', 'predicted_bookings']].to_string(index=False))
