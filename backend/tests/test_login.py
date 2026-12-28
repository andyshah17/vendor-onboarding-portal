"""Tests for login over HTTP: /login, /logout, /me and the sign-in check
on every other route (app/main.py).

All tests here are marked real_login, so the "always signed in"
stand-in from conftest.py is NOT used: the real cookie check runs,
against the test database. The database side is tested in
test_accounts.py.
"""

from __future__ import annotations

import dataclasses
import json
from datetime import datetime, timedelta

import pytest
from fastapi.routing import APIRoute

from app.accounts import add_admin
from app.auth import LOGIN_FAILED, SESSION_COOKIE, token_hash
from app import main
from app.main import app, get_settings, require_admin
from tests.test_api_edit_delete import put
from tests.test_api_read import created
from tests.test_api_vendors import client  # noqa: F401  (client is a fixture)
from tests.test_vendors import count, valid_data

pytestmark = pytest.mark.real_login

PASSWORD = "Secret123"
SIGN_IN = {"error": "Please sign in."}
WRONG = {"error": LOGIN_FAILED}

# The only routes anyone may call without signing in.
OPEN_PATHS = {"/login", "/logout"}


@pytest.fixture
def admin(make_conn):
    """An admin named "Angad" in the test database; returns the name."""
    assert add_admin(make_conn(), "Angad", PASSWORD) == {}
    return "Angad"


def login(client, username="Angad", password=PASSWORD):  # noqa: F811
    """POST /login. The body is built with json.dumps, which writes any
    character as an escape such as "\\ud800". httpx's own json= cannot
    send a lone surrogate at all, and these tests need to."""
    body = json.dumps({"username": username, "password": password})
    return client.post("/login", content=body.encode("ascii"),
                       headers={"content-type": "application/json"})


def set_cookie_header(resp) -> str:
    """The one Set-Cookie header of a response."""
    headers = resp.headers.get_list("set-cookie")
    assert len(headers) == 1, headers
    return headers[0]


# ---------------------------------------------------------------------------
# Every route is protected
# ---------------------------------------------------------------------------

def api_routes():
    return [r for r in app.routes if isinstance(r, APIRoute)]


def test_every_route_except_login_and_logout_requires_a_signed_in_admin():
    # Fails if someone adds a route and forgets the sign-in check.
    for route in api_routes():
        calls = [d.call for d in route.dependant.dependencies]
        if route.path in OPEN_PATHS:
            assert require_admin not in calls, route.path
        else:
            assert require_admin in calls, route.path


def test_the_route_walk_sees_every_route():
    # Guards the test above: it must really see the routes.
    paths = {r.path for r in api_routes()}
    assert {"/vendors", "/vendors/export", "/vendors/{vendor_id}", "/audit-log",
            "/documents/{document_id}", "/login", "/logout", "/me"} <= paths


def test_every_protected_route_answers_401_when_signed_out(client, db):  # noqa: F811
    for route in api_routes():
        if route.path in OPEN_PATHS:
            continue
        path = route.path.replace("{vendor_id}", "1").replace("{document_id}", "1")
        for method in route.methods:
            resp = client.request(method, path)
            assert resp.status_code == 401, (method, path)
            assert resp.json() == SIGN_IN, (method, path)


def test_signed_out_create_is_401_even_with_form_errors(client, db):  # noqa: F811
    # Signing in is checked first: a stranger learns nothing about the form.
    resp = client.post("/vendors", data={"email": "bad"})
    assert resp.status_code == 401
    assert resp.json() == SIGN_IN
    assert count(db, "vendors") == 0


# ---------------------------------------------------------------------------
# The whole flow
# ---------------------------------------------------------------------------

def test_login_then_protected_call_then_logout_then_refused(client, admin):  # noqa: F811
    resp = login(client)
    assert resp.status_code == 200
    assert resp.json() == {"username": "Angad"}
    assert client.get("/vendors").status_code == 200
    assert client.get("/me").json() == {"username": "Angad"}

    assert client.post("/logout").status_code == 204
    resp = client.get("/vendors")
    assert resp.status_code == 401
    assert resp.json() == SIGN_IN


def test_logout_deletes_the_session_row(client, db, admin):  # noqa: F811
    login(client)
    assert count(db, "sessions") == 1
    client.post("/logout")
    assert count(db, "sessions") == 0


def test_old_cookie_is_refused_after_logout(client, admin):  # noqa: F811
    # The session ends on the server, not only in this browser.
    token = login(client).cookies[SESSION_COOKIE]
    client.post("/logout")
    client.cookies.set(SESSION_COOKIE, token)
    assert client.get("/me").status_code == 401


def test_logout_when_signed_out_is_still_204(client, db):  # noqa: F811
    resp = client.post("/logout")
    assert resp.status_code == 204
    assert resp.content == b""


def test_logout_with_an_unknown_cookie_is_204(client, db):  # noqa: F811
    client.cookies.set(SESSION_COOKIE, "made-up")
    assert client.post("/logout").status_code == 204


def test_logout_clears_the_cookie(client, admin):  # noqa: F811
    login(client)
    header = set_cookie_header(client.post("/logout"))
    assert header.startswith(f'{SESSION_COOKIE}="";') or header.startswith(f"{SESSION_COOKIE}=;")
    assert "Max-Age=0" in header
    assert "Path=/" in header


# ---------------------------------------------------------------------------
# GET /me
# ---------------------------------------------------------------------------

def test_me_when_signed_out_is_401(client, db):  # noqa: F811
    resp = client.get("/me")
    assert resp.status_code == 401
    assert resp.json() == SIGN_IN


def test_me_gives_the_username_as_stored(client, admin):  # noqa: F811
    login(client, username="angad")
    assert client.get("/me").json() == {"username": "Angad"}


# ---------------------------------------------------------------------------
# POST /login
# ---------------------------------------------------------------------------

def test_wrong_password_and_unknown_name_give_the_same_answer(client, admin):  # noqa: F811
    wrong_password = login(client, password="Wrong1234")
    unknown_name = login(client, username="nobody")
    for resp in (wrong_password, unknown_name):
        assert resp.status_code == 401
        assert resp.json() == WRONG
        assert "set-cookie" not in resp.headers


def test_spaces_around_the_name_and_another_case_still_sign_in(client, admin):  # noqa: F811
    resp = login(client, username="  ANGAD  ")
    assert resp.status_code == 200
    assert resp.json() == {"username": "Angad"}


def test_password_is_case_sensitive(client, admin):  # noqa: F811
    assert login(client, password=PASSWORD.upper()).status_code == 401


def test_missing_fields_are_422_field_errors(client, db):  # noqa: F811
    resp = client.post("/login", json={})
    assert resp.status_code == 422
    assert resp.json() == {"errors": {
        "username": "Enter your username.",
        "password": "Enter your password.",
    }}


def test_blank_fields_are_422_field_errors(client, db):  # noqa: F811
    resp = client.post("/login", json={"username": "   ", "password": ""})
    assert resp.status_code == 422
    assert set(resp.json()["errors"]) == {"username", "password"}


def test_login_with_no_body_is_422_field_errors(client, db):  # noqa: F811
    resp = client.post("/login")
    assert resp.status_code == 422
    assert set(resp.json()["errors"]) == {"username", "password"}


def test_login_with_a_number_as_username_is_422(client, db):  # noqa: F811
    resp = client.post("/login", json={"username": 123, "password": PASSWORD})
    assert resp.status_code == 422
    assert resp.json() == {"errors": {"username": "Invalid value."}}


def test_login_with_a_form_instead_of_json_is_422(client, db):  # noqa: F811
    resp = client.post("/login", data={"username": "Angad", "password": PASSWORD})
    assert resp.status_code == 422
    assert "errors" in resp.json()


def test_each_login_starts_a_new_session(client, db, admin):  # noqa: F811
    first = login(client).cookies[SESSION_COOKIE]
    second = login(client).cookies[SESSION_COOKIE]
    assert first != second
    assert count(db, "sessions") == 2


# ---------------------------------------------------------------------------
# The cookie
# ---------------------------------------------------------------------------

def test_cookie_attributes(client, admin):  # noqa: F811
    header = set_cookie_header(login(client))
    parts = [p.strip() for p in header.split(";")]
    name, _, token = parts[0].partition("=")
    assert name == SESSION_COOKIE and len(token) >= 43
    attributes = {p.lower() for p in parts[1:]}
    assert "httponly" in attributes
    assert "samesite=lax" in attributes
    assert "path=/" in attributes
    assert "max-age=28800" in attributes    # 8 hours
    assert "secure" not in attributes       # COOKIE_SECURE defaults to false


def test_cookie_is_secure_when_the_setting_says_so(client, admin):  # noqa: F811
    secure = dataclasses.replace(get_settings(), cookie_secure=True)
    app.dependency_overrides[get_settings] = lambda: secure
    header = set_cookie_header(login(client))
    assert "secure" in {p.strip().lower() for p in header.split(";")}


def test_logout_cookie_is_secure_when_the_setting_says_so(client, admin):  # noqa: F811
    secure = dataclasses.replace(get_settings(), cookie_secure=True)
    app.dependency_overrides[get_settings] = lambda: secure
    header = set_cookie_header(client.post("/logout"))
    assert "secure" in {p.strip().lower() for p in header.split(";")}


def test_database_keeps_only_the_hash_of_the_cookie(client, db, admin):  # noqa: F811
    token = login(client).cookies[SESSION_COOKIE]
    with db.cursor() as cur:
        cur.execute("SELECT token_hash FROM sessions")
        assert cur.fetchone()["token_hash"] == token_hash(token)


# ---------------------------------------------------------------------------
# Refused cookies
# ---------------------------------------------------------------------------

def test_unknown_cookie_is_refused(client, db):  # noqa: F811
    client.cookies.set(SESSION_COOKIE, "made-up-token")
    resp = client.get("/vendors")
    assert resp.status_code == 401
    assert resp.json() == SIGN_IN


def test_tampered_cookie_is_refused(client, admin):  # noqa: F811
    token = login(client).cookies[SESSION_COOKIE]
    client.cookies.set(SESSION_COOKIE, token[:-1] + ("A" if token[-1] != "A" else "B"))
    assert client.get("/vendors").status_code == 401


def test_empty_cookie_is_refused(client, db):  # noqa: F811
    client.cookies.set(SESSION_COOKIE, "")
    assert client.get("/vendors").status_code == 401


def test_expired_session_is_refused(client, db, admin):  # noqa: F811
    token = login(client).cookies[SESSION_COOKIE]
    with db.cursor() as cur:
        one_second_ago = datetime.now() - timedelta(seconds=1)
        cur.execute("UPDATE sessions SET expires_at = %s", (one_second_ago,))
    client.cookies.set(SESSION_COOKIE, token)
    resp = client.get("/vendors")
    assert resp.status_code == 401
    assert resp.json() == SIGN_IN


def test_login_removes_expired_sessions(client, db, admin):  # noqa: F811
    login(client)
    with db.cursor() as cur:
        cur.execute("UPDATE sessions SET expires_at = %s", (datetime.now() - timedelta(hours=1),))
    login(client)
    assert count(db, "sessions") == 1


# ---------------------------------------------------------------------------
# Audit log: changed_by is the signed-in admin
# ---------------------------------------------------------------------------

def test_changed_by_is_the_signed_in_username(client, db, admin):  # noqa: F811
    login(client, username="angad")     # stored as "Angad": that is what is logged
    vendor = created(client)
    assert put(client, vendor["id"], valid_data(city="Mumbai")).status_code == 200
    assert client.delete(f"/vendors/{vendor['id']}").status_code == 204
    with db.cursor() as cur:
        cur.execute("SELECT action, changed_by FROM audit_log ORDER BY id")
        rows = [(r["action"], r["changed_by"]) for r in cur.fetchall()]
    assert rows == [("CREATE", "Angad"), ("UPDATE", "Angad"), ("DELETE", "Angad")]


# ---------------------------------------------------------------------------
# CORS: the React app may send the cookie
# ---------------------------------------------------------------------------

def test_cors_preflight_allows_credentials_for_the_frontend(client, db):  # noqa: F811
    origin = app.state.settings.frontend_origin
    resp = client.options("/login", headers={
        "Origin": origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
    })
    assert resp.status_code == 200
    assert resp.headers["access-control-allow-origin"] == origin
    assert resp.headers["access-control-allow-credentials"] == "true"


def test_cors_answer_allows_credentials_for_the_frontend(client, db):  # noqa: F811
    origin = app.state.settings.frontend_origin
    resp = client.get("/me", headers={"Origin": origin})
    assert resp.status_code == 401
    assert resp.headers["access-control-allow-origin"] == origin
    assert resp.headers["access-control-allow-credentials"] == "true"


def test_cors_does_not_allow_another_origin(client, db):  # noqa: F811
    resp = client.get("/me", headers={"Origin": "http://evil.example"})
    assert "access-control-allow-origin" not in resp.headers


# ---------------------------------------------------------------------------
# Characters in the username at login (decided 2026-12-28)
#
# Only letters, digits, dot, underscore and dash, like a new admin's name.
# Otherwise MySQL's collation, which ignores accents and folds other
# scripts' digits, would let "ádmin1" or "admin१" sign in as "admin1".
# ---------------------------------------------------------------------------

CHARACTERS_ERROR = {"errors": {
    "username": "Username can only contain letters, digits, dot, underscore or dash."
}}


@pytest.mark.parametrize("typed", [
    "\u00e1dmin1",        # a with an accent
    "admin\u0967",        # Devanagari digit one
    "admin1\x00",         # NUL (not removed by trimming)
    "ad min",             # space inside
    "admin@1",
    "<b>admin</b>",
    "adm\ud800in",        # lone surrogate: cannot even become UTF-8
])
def test_username_with_other_characters_is_a_422_before_any_query(
        client, admin, monkeypatch, typed):  # noqa: F811
    def must_not_run(*args):
        raise AssertionError("the database was asked")

    monkeypatch.setattr(main, "start_session", must_not_run)
    resp = login(client, username=typed)
    assert resp.status_code == 422
    assert resp.json() == CHARACTERS_ERROR
    assert "set-cookie" not in resp.headers


@pytest.mark.parametrize("typed", ["ab", "a" * 51])
def test_username_length_is_not_checked_at_login(client, admin, typed):  # noqa: F811
    # Allowed characters but a length no admin can have: the normal 401.
    resp = login(client, username=typed)
    assert resp.status_code == 401
    assert resp.json() == WRONG


def test_username_with_dot_underscore_and_dash_signs_in(client, make_conn):  # noqa: F811
    assert add_admin(make_conn(), "first.last_1-x", PASSWORD) == {}
    assert login(client, username="  First.Last_1-X ").status_code == 200


def test_password_that_cannot_be_utf8_is_the_normal_401(client, admin):  # noqa: F811
    resp = login(client, password="Secret12\ud800")
    assert resp.status_code == 401
    assert resp.json() == WRONG
    assert "set-cookie" not in resp.headers
