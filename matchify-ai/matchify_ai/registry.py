"""Model versions on disk, and which one is live.

models/<name>/<version>/model.joblib   the trained artifact
models/<name>/<version>/meta.json      when, on what data, the scores, and whether it was promoted (and why)
models/<name>/current                  the live version

A new version only becomes live when it scores at least as well as the live one on the same recent real data
(see training.py). Every attempt is kept, so the history can be shown (and defended in a viva).
Only load model files this service wrote itself: joblib files can run code when loaded.
"""
from __future__ import annotations

import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib

import config

KEEP_VERSIONS = 20


def _dir(name: str) -> Path:
    d = config.MODEL_DIR / name
    d.mkdir(parents=True, exist_ok=True)
    return d


def new_version() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")


def save(name: str, version: str, artifact: Any, meta: dict) -> None:
    d = _dir(name) / version
    d.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, d / "model.joblib")
    (d / "meta.json").write_text(json.dumps(meta, indent=2, default=str), encoding="utf-8")
    _prune(name)


def promote(name: str, version: str) -> None:
    tmp = _dir(name) / "current.tmp"
    tmp.write_text(version, encoding="utf-8")
    os.replace(tmp, _dir(name) / "current")  # atomic


def current_version(name: str) -> str | None:
    f = _dir(name) / "current"
    if not f.exists():
        return None
    v = f.read_text(encoding="utf-8").strip()
    return v if (_dir(name) / v / "model.joblib").exists() else None


def load(name: str, version: str | None = None) -> tuple[Any, dict] | None:
    v = version or current_version(name)
    if not v:
        return None
    d = _dir(name) / v
    return joblib.load(d / "model.joblib"), meta(name, v)


def meta(name: str, version: str) -> dict:
    f = _dir(name) / version / "meta.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}


def history(name: str, limit: int = 10) -> list[dict]:
    versions = sorted((p.name for p in _dir(name).iterdir() if p.is_dir()), reverse=True)[:limit]
    return [meta(name, v) for v in versions]


def _prune(name: str) -> None:
    live = current_version(name)
    versions = sorted((p for p in _dir(name).iterdir() if p.is_dir()), reverse=True)
    for p in versions[KEEP_VERSIONS:]:
        if p.name != live:
            shutil.rmtree(p, ignore_errors=True)
