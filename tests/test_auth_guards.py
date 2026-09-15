"""Regression tests for the auth-enforcement gap closed in db.py/inventory.py/
businesses.py: every one of these used to have zero Depends(get_current_user),
so anyone who had (or guessed) a business_id could read/write/delete another
user's data with no ownership check at all.

These only assert "no token -> 401" -- that's checked by get_current_user
before any Supabase call happens, so it needs no real Supabase connectivity
and no real secrets (see conftest.py / .github/workflows/ci.yml). Ownership
checks (owner -> 200, non-owner -> 403) need a real Supabase project with
real users and are exercised by hand against a live server instead -- see
the plan/build-order notes for how that was verified this session.
"""
import pytest

ENDPOINTS = [
    ("GET", "/transactions/00000000-0000-0000-0000-000000000000"),
    ("POST", "/transactions"),
    ("PATCH", "/transactions/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000"),
    ("DELETE", "/transactions/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000"),
    ("GET", "/inventory/00000000-0000-0000-0000-000000000000"),
    ("POST", "/inventory"),
    ("PATCH", "/inventory/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000"),
    ("DELETE", "/inventory/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000"),
    ("POST", "/inventory/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000/adjust"),
    ("POST", "/inventory/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000/image"),
    ("GET", "/businesses/00000000-0000-0000-0000-000000000000"),
    ("POST", "/businesses"),
    ("PATCH", "/businesses/00000000-0000-0000-0000-000000000000"),
    ("DELETE", "/businesses/00000000-0000-0000-0000-000000000000"),
    ("POST", "/businesses/00000000-0000-0000-0000-000000000000/logo"),
    ("GET", "/chat/history/00000000-0000-0000-0000-000000000000"),
    ("POST", "/chat/stream"),
    ("POST", "/reports/log"),
    ("GET", "/reports/history/00000000-0000-0000-0000-000000000000"),
]


@pytest.mark.parametrize("method,path", ENDPOINTS)
def test_rejects_unauthenticated(client, method, path):
    res = client.request(method, path, json={} if method in ("POST", "PATCH") else None)
    assert res.status_code == 401, f"{method} {path} should require auth, got {res.status_code}: {res.text[:200]}"


@pytest.mark.parametrize("method,path", ENDPOINTS)
def test_rejects_garbage_bearer_token(client, method, path):
    headers = {"Authorization": "Bearer not-a-real-jwt"}
    res = client.request(method, path, json={} if method in ("POST", "PATCH") else None, headers=headers)
    assert res.status_code == 401, f"{method} {path} should reject a garbage token, got {res.status_code}"
