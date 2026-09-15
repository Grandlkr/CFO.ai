import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# So `import main` works when pytest is run from the repo root or elsewhere.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import main  # noqa: E402


# Session-scoped, not per-test: cache.py's Redis client (redis.asyncio) is a
# module-level singleton that binds its connections to whichever event loop
# first touches it. TestClient spins up its own event loop per instantiation
# -- a fresh TestClient() for every test would mean every test after the
# first tries to reuse a connection tied to an already-closed loop
# ("RuntimeError: Event loop is closed"), confirmed directly. The real
# server doesn't have this problem (one process, one persistent loop for its
# whole lifetime) -- this is purely a test-harness artifact of recreating
# the client repeatedly, not a bug in the app.
@pytest.fixture(scope="session")
def client() -> TestClient:
    with TestClient(main.app) as c:
        yield c
