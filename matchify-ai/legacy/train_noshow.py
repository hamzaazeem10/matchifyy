"""
No-Show Prediction — Logistic Regression
Predicts attendance_status (Present/Absent) from booking features.
"""
import pandas as pd
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, confusion_matrix, roc_auc_score

# ---------- 1. Load data ----------
bookings = pd.read_csv('/home/claude/matchify_ml/bookings.csv')

# ---------- 2. Feature engineering ----------
# Target: 1 = Absent (no-show), 0 = Present
bookings['target'] = (bookings['attendance_status'] == 'Absent').astype(int)

# Encode categorical payment_status as binary
bookings['payment_paid'] = (bookings['payment_status'] == 'Paid').astype(int)

# One-hot encode day_of_week (weekday matters — Fri/Sat/Sun patterns)
day_dummies = pd.get_dummies(bookings['day_of_week'], prefix='day', drop_first=True)
bookings = pd.concat([bookings, day_dummies], axis=1)

feature_cols = ['lead_time_hours', 'reliability_score', 'payment_paid', 'amount'] + list(day_dummies.columns)

X = bookings[feature_cols]
y = bookings['target']

# ---------- 3. Train/test split ----------
# stratify=y keeps the 76/24 class ratio consistent in both splits
X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.2, random_state=42, stratify=y
)

# ---------- 4. Scale features ----------
# Logistic regression is distance/gradient-based, so features on different
# scales (amount ~2000, lead_time_hours ~30) can bias the model. Scaling
# puts everything on comparable footing.
scaler = StandardScaler()
X_train_scaled = scaler.fit_transform(X_train)
X_test_scaled = scaler.transform(X_test)

# ---------- 5. Train model ----------
# class_weight='balanced' compensates for the 76/24 imbalance — without it,
# the model could just predict "Present" every time and still look ~76% accurate.
model = LogisticRegression(class_weight='balanced', random_state=42)
model.fit(X_train_scaled, y_train)

# ---------- 6. Evaluate ----------
y_pred = model.predict(X_test_scaled)
y_proba = model.predict_proba(X_test_scaled)[:, 1]

print("=== Classification Report ===")
print(classification_report(y_test, y_pred, target_names=['Present', 'Absent']))

print("=== Confusion Matrix ===")
print("            Predicted Present  Predicted Absent")
cm = confusion_matrix(y_test, y_pred)
print(f"Actual Present     {cm[0][0]:>10}       {cm[0][1]:>10}")
print(f"Actual Absent      {cm[1][0]:>10}       {cm[1][1]:>10}")

print(f"\nROC-AUC Score: {roc_auc_score(y_test, y_proba):.3f}")

# ---------- 7. Feature importance (coefficients) ----------
print("\n=== Feature Coefficients (higher = pushes toward Absent) ===")
coef_df = pd.DataFrame({
    'feature': feature_cols,
    'coefficient': model.coef_[0]
}).sort_values('coefficient', ascending=False)
print(coef_df.to_string(index=False))
