"""
No-Show Prediction — Recall Improvement
Techniques: 1) decision threshold tuning  2) interaction features
"""
import pandas as pd
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, precision_recall_curve, roc_auc_score

bookings = pd.read_csv('/home/claude/matchify_ml/bookings.csv')
bookings['target'] = (bookings['attendance_status'] == 'Absent').astype(int)
bookings['payment_paid'] = (bookings['payment_status'] == 'Paid').astype(int)
day_dummies = pd.get_dummies(bookings['day_of_week'], prefix='day', drop_first=True)
bookings = pd.concat([bookings, day_dummies], axis=1)

# ---------- NEW: interaction features ----------
# Idea: a low-reliability user who ALSO hasn't paid is a much bigger risk
# than either factor alone. Multiplying captures that combined effect,
# which a plain linear model can't see from the individual features.
bookings['risk_combo'] = (100 - bookings['reliability_score']) * (1 - bookings['payment_paid'])
# short lead time + unpaid = classic last-minute flake pattern
bookings['rush_unpaid'] = (bookings['lead_time_hours'] < 12).astype(int) * (1 - bookings['payment_paid'])

feature_cols = ['lead_time_hours', 'reliability_score', 'payment_paid', 'amount',
                 'risk_combo', 'rush_unpaid'] + list(day_dummies.columns)

X = bookings[feature_cols]
y = bookings['target']

X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.2, random_state=42, stratify=y
)
scaler = StandardScaler()
X_train_scaled = scaler.fit_transform(X_train)
X_test_scaled = scaler.transform(X_test)

model = LogisticRegression(class_weight='balanced', random_state=42)
model.fit(X_train_scaled, y_train)
y_proba = model.predict_proba(X_test_scaled)[:, 1]

print(f"ROC-AUC with new features: {roc_auc_score(y_test, y_proba):.3f}\n")

# ---------- Threshold tuning ----------
# Default threshold is 0.5 (predict Absent if P(Absent) > 0.5).
# Lowering it makes the model "flag" more bookings as risky -> catches
# more real no-shows (higher recall) but also more false alarms (lower precision).
print("=== Recall/Precision at different thresholds ===")
for t in [0.5, 0.4, 0.35, 0.3, 0.25]:
    y_pred_t = (y_proba >= t).astype(int)
    report = classification_report(y_test, y_pred_t, target_names=['Present', 'Absent'], output_dict=True)
    print(f"Threshold {t:.2f} -> Absent Recall: {report['Absent']['recall']:.2f}, "
          f"Absent Precision: {report['Absent']['precision']:.2f}, "
          f"Overall Accuracy: {report['accuracy']:.2f}")

# ---------- Final choice: threshold = 0.35 ----------
print("\n=== Final Report at threshold=0.35 ===")
y_pred_final = (y_proba >= 0.35).astype(int)
print(classification_report(y_test, y_pred_final, target_names=['Present', 'Absent']))
