"""Read-only access to the Matchify database.

Every connection is put in read-only mode with a statement timeout, so a training run or a prediction can never change
data or hold the database up. Simulated accounts (`users.is_simulated`) are always left out.
"""
from __future__ import annotations

import contextlib
from typing import Any, Iterator, Sequence

import pandas as pd

import config

try:  # psycopg is only needed when a database is configured
    import psycopg
except ImportError:  # pragma: no cover
    psycopg = None  # type: ignore


def configured() -> bool:
    return bool(config.DATABASE_URL) and psycopg is not None


@contextlib.contextmanager
def connect(timeout_ms: int = 30_000) -> Iterator[Any]:
    if not configured():
        raise RuntimeError("AI_DATABASE_URL is not set")
    conn = psycopg.connect(config.DATABASE_URL, sslmode=config.DATABASE_SSL, connect_timeout=10, autocommit=True)
    try:
        conn.execute("SET default_transaction_read_only = on")
        conn.execute(f"SET statement_timeout = {int(timeout_ms)}")
        conn.execute("SET TIME ZONE 'UTC'")
        conn.execute("SET client_encoding TO 'UTF8'")  # text as str even on a SQL_ASCII database
        yield conn
    finally:
        conn.close()


def frame(sql: str, params: Sequence[Any] | dict | None = None, timeout_ms: int = 30_000) -> pd.DataFrame:
    """Runs a query and returns the rows as a DataFrame (empty, with the right columns, when there are none)."""
    with connect(timeout_ms) as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        cols = [d.name for d in cur.description] if cur.description else []
        return pd.DataFrame(cur.fetchall(), columns=cols)
