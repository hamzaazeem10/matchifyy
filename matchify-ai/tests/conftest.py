"""Test settings, applied before the service's modules are imported: a temporary model folder, an API key, and no
database (unless MATCHIFY_TEST_DATABASE_URL points at a Matchify database, for the integration tests)."""
import os
import sys
import tempfile
from pathlib import Path

os.environ["MATCHIFY_MODEL_DIR"] = tempfile.mkdtemp(prefix="matchify-models-")
os.environ["AI_API_KEY"] = "test-key"
os.environ["AI_DATABASE_URL"] = os.environ.get("MATCHIFY_TEST_DATABASE_URL", "")
os.environ.setdefault("AI_DATABASE_SSL", "disable")
os.environ["GROQ_API_KEY"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
