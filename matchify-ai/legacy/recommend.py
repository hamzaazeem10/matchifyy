"""
Ground Recommendation System — Hybrid (Collaborative + Content-Based)
"""
import pandas as pd
import numpy as np
from sklearn.metrics.pairwise import cosine_similarity

bookings = pd.read_csv('/home/claude/matchify_ml/bookings.csv')
slots = pd.read_csv('/home/claude/matchify_ml/slots.csv')
courts = pd.read_csv('/home/claude/matchify_ml/courts.csv')
grounds = pd.read_csv('/home/claude/matchify_ml/grounds.csv')

# ---------- 1. Link bookings to grounds ----------
# bookings only has slot_id -> need to trace slot_id -> court_id -> ground_id
df = bookings.merge(slots[['slot_id', 'court_id']], on='slot_id')
df = df.merge(courts[['court_id', 'ground_id', 'sport_name']], on='court_id')
df = df.merge(grounds[['ground_id', 'city', 'rating']], on='ground_id')

# ---------- 2. Build User-Item interaction matrix ----------
# "Interaction strength" = how many times a user booked at that ground.
# More bookings at a ground = stronger implicit preference signal
# (we don't have explicit star-ratings per user here, so booking count
# is our proxy for "liked it enough to come back").
interaction = df.groupby(['user_id', 'ground_id']).size().reset_index(name='booking_count')
user_item_matrix = interaction.pivot(index='user_id', columns='ground_id', values='booking_count').fillna(0)

print("=== User-Item Matrix shape ===")
print(user_item_matrix.shape, "(users x grounds)")
print(user_item_matrix.iloc[:5, :6])

# ---------- 3. Collaborative Filtering: user-user similarity ----------
# cosine_similarity measures how "alike" two users' booking patterns are,
# regardless of magnitude (a user who books a lot and one who books a
# little, but in the same grounds proportionally, still look similar)
user_similarity = cosine_similarity(user_item_matrix)
user_sim_df = pd.DataFrame(user_similarity, index=user_item_matrix.index, columns=user_item_matrix.index)

def collaborative_recommend(user_id, top_n=5):
    """Find similar users, recommend grounds THEY liked that this user hasn't tried."""
    if user_id not in user_sim_df.index:
        return None  # cold-start case

    # top 10 most similar users (excluding self)
    similar_users = user_sim_df[user_id].drop(user_id).sort_values(ascending=False).head(10)

    # weighted score: sum of (similarity * their booking_count) across similar users
    scores = {}
    for sim_user, sim_score in similar_users.items():
        sim_user_bookings = user_item_matrix.loc[sim_user]
        for ground_id, count in sim_user_bookings.items():
            if count > 0:
                scores[ground_id] = scores.get(ground_id, 0) + sim_score * count

    # remove grounds the user already booked
    already_booked = user_item_matrix.loc[user_id]
    already_booked_ids = already_booked[already_booked > 0].index
    scores = {g: s for g, s in scores.items() if g not in already_booked_ids}

    ranked = sorted(scores.items(), key=lambda x: x[1], reverse=True)[:top_n]
    return [g for g, s in ranked]

# ---------- 4. Content-Based Filtering ----------
# Build a ground "profile" from sport types offered + city + rating.
# One-hot encode sport, combine with normalized rating.
ground_sports = courts.groupby('ground_id')['sport_name'].apply(lambda x: ' '.join(x.unique())).reset_index()
ground_profile = grounds.merge(ground_sports, on='ground_id')

sport_dummies = ground_profile['sport_name'].str.get_dummies(sep=' ')
city_dummies = pd.get_dummies(ground_profile['city'], prefix='city')
content_features = pd.concat([
    sport_dummies,
    city_dummies,
    (ground_profile['rating'] / 5.0).rename('rating_norm')  # normalize to 0-1 to match dummy scale
], axis=1)
content_features.index = ground_profile['ground_id']

ground_similarity = cosine_similarity(content_features)
ground_sim_df = pd.DataFrame(ground_similarity, index=content_features.index, columns=content_features.index)

def content_based_recommend(user_id, top_n=5):
    """Find grounds similar (by sport/city/rating) to what this user already booked."""
    user_bookings = user_item_matrix.loc[user_id]
    booked_grounds = user_bookings[user_bookings > 0].index

    if len(booked_grounds) == 0:
        return None  # cold-start case

    scores = {}
    for g in booked_grounds:
        similar_grounds = ground_sim_df[g].drop(g)
        for sim_g, sim_score in similar_grounds.items():
            if sim_g not in booked_grounds:
                scores[sim_g] = scores.get(sim_g, 0) + sim_score

    ranked = sorted(scores.items(), key=lambda x: x[1], reverse=True)[:top_n]
    return [g for g, s in ranked]

# ---------- 5. Hybrid: combine both, with cold-start fallback ----------
def hybrid_recommend(user_id, top_n=5, w_collab=0.6, w_content=0.4):
    collab = collaborative_recommend(user_id, top_n=10) or []
    content = content_based_recommend(user_id, top_n=10) or []

    if not collab and not content:
        # true cold-start: user has zero bookings -> fall back to popularity
        popular = grounds.sort_values('rating', ascending=False)['ground_id'].head(top_n).tolist()
        return popular, "popularity_fallback (cold-start)"

    combined_scores = {}
    for rank, g in enumerate(collab):
        combined_scores[g] = combined_scores.get(g, 0) + w_collab * (len(collab) - rank)
    for rank, g in enumerate(content):
        combined_scores[g] = combined_scores.get(g, 0) + w_content * (len(content) - rank)

    ranked = sorted(combined_scores.items(), key=lambda x: x[1], reverse=True)[:top_n]
    return [g for g, s in ranked], "hybrid"

# ---------- Test it ----------
test_user = user_item_matrix.index[0]
recs, method = hybrid_recommend(test_user)
print(f"\n=== Recommendations for user {test_user} ({method}) ===")
print(grounds[grounds['ground_id'].isin(recs)][['ground_id', 'ground_name', 'city', 'rating']])

# Cold-start test with a fake unseen user_id
fake_new_user = 99999
recs_cold, method_cold = hybrid_recommend(fake_new_user) if fake_new_user in user_item_matrix.index else (
    grounds.sort_values('rating', ascending=False)['ground_id'].head(5).tolist(), "popularity_fallback (cold-start)"
)
print(f"\n=== Recommendations for brand-new user ({method_cold}) ===")
print(grounds[grounds['ground_id'].isin(recs_cold)][['ground_id', 'ground_name', 'city', 'rating']])
