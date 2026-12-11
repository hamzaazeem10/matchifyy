"""The synthetic no-show sandbox: honest splits, no leakage, and it stays out of production."""
import pathlib

import numpy as np
import pytest

from matchify_ai import noshow, noshow_sandbox as sb, synthetic


def test_generator_is_reproducible_and_calibrated():
    a, bayes, p = sb.generate(6000, seed=5)
    b, bayes2, _ = sb.generate(6000, seed=5)
    assert a.equals(b) and bayes == bayes2
    assert abs(a.y.mean() - sb.TARGET_NOSHOW_RATE) < 0.03
    assert abs(p.mean() - sb.TARGET_NOSHOW_RATE) < 0.005  # intercept solved for ~32.8%
    assert 0.80 < bayes < 0.92  # ceiling is a property of the generator, measured, not assumed


def test_model_sees_only_observable_columns():
    df, _, _ = sb.generate(500, seed=1)
    assert list(df.columns) == sb.OBSERVABLE + ["y"]  # hidden tendency u and true probability p are never returned
    X = sb.features(df)
    assert "y" not in X.columns
    # Features of one row depend only on that row: shuffling the labels changes nothing in X.
    assert sb.features(df.assign(y=np.random.default_rng(0).permutation(df.y))).equals(X)


def test_held_out_result_beats_baseline_and_stays_under_the_ceiling():
    r = sb.evaluate(seed=3, n=8000)
    assert r["source"] == "synthetic"
    assert r["split"] == {"train": 4800, "validation": 1600, "test": 1600}
    lr = r["logistic"]
    assert lr["accuracy"] > r["majority_baseline_accuracy"] + 0.08
    assert lr["accuracy"] <= r["bayes_ceiling_accuracy"] + 0.02  # beating the ceiling would mean leakage
    assert 0.2 <= lr["threshold"] <= 0.8
    assert r["logistic_low_history"]["rows"] + r["logistic_with_history"]["rows"] == 1600


def test_sandbox_never_reaches_production_training_or_serving():
    root = pathlib.Path(__file__).resolve().parents[1]
    for f in [root / "app.py", *(root / "matchify_ai").glob("*.py")]:
        if f.name != "noshow_sandbox.py":
            assert "noshow_sandbox" not in f.read_text(encoding="utf-8"), f.name


def test_real_data_experiment_picks_the_accuracy_threshold_on_validation():
    r = noshow.experiment(synthetic.noshow_rows(3000, seed=11), "synthetic")
    t, f = r["test"], r["test_at_f1_threshold"]
    # The old report used the F1 threshold (0.24 here) and fell below the majority baseline; the accuracy threshold doesn't.
    assert t["accuracy"] >= t["majority_baseline_accuracy"] - 0.02
    assert f["accuracy"] < t["accuracy"]
    hb = r["test_by_history"]
    assert hb["low_history"]["rows"] + hb["with_history"]["rows"] == 600
    assert r["target_met"] is False


@pytest.mark.parametrize("objective", ["f1", "accuracy"])
def test_threshold_search_is_validation_only_and_bounded(objective):
    y = np.array([0] * 70 + [1] * 30)
    p = np.r_[np.linspace(0, 0.35, 70), np.linspace(0.6, 1, 30)]
    t = noshow._best_threshold(y, p, objective)
    assert 0.35 <= t <= 0.6 and ((p >= t + 1e-9) == y).all()
