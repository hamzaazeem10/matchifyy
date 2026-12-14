"""Settings, from environment variables (or a .env file next to this one)."""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent


def _load_dotenv() -> None:
    env = BASE_DIR / ".env"
    if not env.exists():
        return
    for line in env.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.split(" #", 1)[0].strip().strip('"').strip("'")
        os.environ.setdefault(key.strip(), value)


_load_dotenv()

# Where the real data lives. Read-only: the service never writes to the database.
DATABASE_URL = os.environ.get("AI_DATABASE_URL", "")
# A libpq sslmode (disable, prefer, require, verify-full), or true/false like the backend's DATABASE_SSL.
_ssl = os.environ.get("AI_DATABASE_SSL", "").strip().lower()
DATABASE_SSL = {"true": "require", "1": "require", "on": "require", "false": "disable", "0": "disable", "off": "disable"}.get(
    _ssl, _ssl or ("require" if "supabase" in DATABASE_URL else "prefer")
)

# Only the backend calls this service; it sends this key as X-API-Key. Empty = only requests from this machine (local development).
API_KEY = os.environ.get("AI_API_KEY", "")
ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip()]

# On Vercel only /tmp is writable, and it is emptied when an instance stops: models are retrained on a cold start.
MODEL_DIR = Path(
    os.environ.get("MATCHIFY_MODEL_DIR") or ("/tmp/matchify-models" if os.environ.get("VERCEL") else BASE_DIR / "models")
)

# Optional LLM fallback for the chatbot (Groq). Without a key the chatbot still answers its scripted topics.
GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "")
# llama-3.3-70b-versatile was shut down by Groq on 16 Aug 2026; gpt-oss-120b is their recommended replacement.
GROQ_MODEL = os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b")

# on: while real data is thin, the no-show and demand models also learn from synthetic rows (their share shrinks as
# real data grows, see blend.py). off: they learn from real data only and aren't trained until there is enough of it
# (MIN_REAL_ROWS); meanwhile no model is served and the app's rule-based answers are used.
SYNTHETIC_TRAINING = os.environ.get("SYNTHETIC_TRAINING", "on").strip().lower() != "off"
MIN_REAL_ROWS = {
    "noshow": int(os.environ.get("NOSHOW_MIN_REAL_ROWS", 200)),
    "demand": int(os.environ.get("DEMAND_MIN_REAL_ROWS", 1000)),
}

# How much real data it takes before synthetic data is no longer used (per model).
REAL_DATA_TARGET = {
    "noshow": int(os.environ.get("NOSHOW_REAL_TARGET", 600)),
    "demand": int(os.environ.get("DEMAND_REAL_TARGET", 3000)),
    "chatbot": int(os.environ.get("CHATBOT_REAL_TARGET", 1500)),
}
