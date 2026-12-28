"""QA tests for admin login over HTTP (T8c): /login, /logout, /me and the
sign-in check on the other routes.

Marked real_login, so the real cookie check runs against the test
database (see conftest.py). The developer's own tests are in
test_login.py; these try the edges around them.
"""

from __future__ import annotations

import logging
import statistics
import time
from datetime import datetime, timedelta

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.accounts import add_admin
from app.auth import LOGIN_FAILED, SESSION_COOKIE
from app.main import app, get_db, get_upload_dir
from tests.test_api_read import created
from tests.test_vendors import count

pytestmark = pytest.mark.real_login

PASSWORD = "Secret123"
SIGN_IN = {"error": "Please sign in."}
WRONG = {"error": LOGIN_FAILED}
OPEN_PATHS = {"/login", "/logout"}


@pytest.fixture
def make_client(db, make_conn, upload_dir):
    """Factory for TestClients on the test database. Each client is its own
    "browser" with its own cookies. Server errors come back as a 500
    answer instead of an exception, so a test can check the status."""

    def test_db_conn():
        conn = make_conn()
        try:
            yield conn
        finally:
            conn.close()

    app.dependency_overrides[get_db] = test_db_conn
    app.dependency_overrides[get_upload_dir] = lambda: upload_dir
    try:
        yield lambda: TestClient(app, raise_server_exceptions=False)
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def client(make_client):
    return make_client()


@pytest.fixture
def admin(make_conn):
    assert add_admin(make_conn(), "Angad", PASSWORD) == {}
    return "Angad"


def login(client, username="Angad", password=PASSWORD):
    return client.post("/login", json={"username": username, "password": password})


def post_raw(client, body: bytes, content_type="application/json"):
    return client.post("/login", content=body, headers={"content-type": content_type})


def protected_calls():
    """(method, path) for every route that needs a signed-in admin."""
    calls = []
    for route in app.routes:
        if isinstance(route, APIRoute) and route.path not in OPEN_PATHS:
            path = route.path.replace("{vendor_id}", "1").replace("{document_id}", "1")
            calls += [(method, path) for method in route.methods]
    return calls


def assert_every_route_refuses(client):
    for method, path in protected_calls():
        resp = client.request(method, path)
        assert resp.status_code == 401, (method, path)
        assert resp.json() == SIGN_IN, (method, path)


# ---------------------------------------------------------------------------
# Every protected route, with a cookie that is no longer good
# ---------------------------------------------------------------------------

def test_every_route_refuses_a_made_up_cookie(client, admin):
    client.cookies.set(SESSION_COOKIE, "made-up-token")
    assert_every_route_refuses(client)


def test_every_route_refuses_an_expired_session(client, db, admin):
    login(client)
    with db.cursor() as cur:
        cur.execute("UPDATE sessions SET expires_at = %s", (datetime.now() - timedelta(seconds=1),))
    assert_every_route_refuses(client)


def test_every_route_refuses_the_session_of_a_deleted_admin(client, db, admin):
    login(client)
    assert client.get("/me").status_code == 200
    with db.cursor() as cur:
        cur.execute("DELETE FROM admins")
    assert_every_route_refuses(client)


def test_every_route_refuses_the_old_token_after_logout(client, admin):
    token = login(client).cookies[SESSION_COOKIE]
    client.post("/logout")
    client.cookies.set(SESSION_COOKIE, token)
    assert_every_route_refuses(client)


def test_a_cookie_with_another_name_does_not_sign_in(client, admin):
    token = login(client).cookies[SESSION_COOKIE]
    client.cookies.clear()
    client.cookies.set(SESSION_COOKIE.upper(), token)
    assert client.get("/me").status_code == 401


def test_a_very_long_cookie_is_401_not_500(client, admin):
    client.cookies.set(SESSION_COOKIE, "x" * 4000)
    resp = client.get("/me")
    assert resp.status_code == 401
    assert resp.json() == SIGN_IN


# ---------------------------------------------------------------------------
# Unknown name and wrong password look the same
# ---------------------------------------------------------------------------

def test_unknown_name_and_wrong_password_have_the_same_headers(client, admin):
    unknown = login(client, username="nobody")
    wrong = login(client, password="Wrong1234")
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.content == wrong.content
    assert sorted(unknown.headers.keys()) == sorted(wrong.headers.keys())


def test_unknown_name_and_wrong_password_take_about_as_long(client, admin):
    # Both do one scrypt check (the unknown name against DUMMY_HASH), so
    # neither answer is much faster. Medians of 5 tries each; a factor of 2
    # is loose enough for a busy machine and still catches a skipped check
    # (no scrypt at all is about 100 times faster).
    def median_seconds(**kwargs):
        times = []
        for _ in range(5):
            start = time.perf_counter()
            assert login(client, **kwargs).status_code == 401
            times.append(time.perf_counter() - start)
        return statistics.median(times)

    login(client, username="warm-up")
    unknown = median_seconds(username="nobody")
    wrong = median_seconds(password="Wrong1234")
    assert 0.5 < unknown / wrong < 2, (unknown, wrong)


def test_a_broken_stored_hash_is_a_wrong_password_not_a_500(client, db, admin):
    with db.cursor() as cur:
        cur.execute("UPDATE admins SET password_hash = 'not-a-hash'")
    resp = login(client)
    assert resp.status_code == 401
    assert resp.json() == WRONG


# ---------------------------------------------------------------------------
# Odd input to POST /login
# ---------------------------------------------------------------------------

def test_a_name_longer_than_the_column_is_a_plain_401(client, admin):
    resp = login(client, username="a" * 100_000)
    assert resp.status_code == 401
    assert resp.json() == WRONG


def test_a_very_long_password_is_a_plain_401(client, admin):
    resp = login(client, password="x" * 1_000_000)
    assert resp.status_code == 401
    assert resp.json() == WRONG


def test_a_password_with_spaces_around_it_is_not_trimmed(client, admin):
    assert login(client, password=f" {PASSWORD} ").status_code == 401


# Usernames are ASCII only (auth.USERNAME_RE). MySQL's utf8mb4_0900_ai_ci
# collation ignores accents, folds Devanagari digits to ASCII ones and
# skips NUL, so without a check these would sign in as "admin1".
# Decided 2026-12-28 (Angad): such a name gets a 422 that says which
# characters are allowed, and never signs in.
CHARACTERS_ERROR = {"errors": {
    "username": "Username can only contain letters, digits, dot, underscore or dash."
}}


@pytest.mark.parametrize("typed", [
    "admin\u0967",     # Devanagari digit one
    "\u00e1dmin1",     # a with an accent
    "admin1\x00",      # NUL at the end (strip() keeps it)
])
def test_a_name_differing_beyond_case_and_spaces_does_not_sign_in(client, make_conn, typed):
    assert add_admin(make_conn(), "admin1", PASSWORD) == {}
    resp = login(client, username=typed)
    assert resp.status_code == 422
    assert resp.json() == CHARACTERS_ERROR
    assert "set-cookie" not in resp.headers


def test_a_refused_name_does_not_purge_expired_sessions(client, db, admin):
    # The 422 comes before any database work, so even the clean-up of
    # expired sessions (done on a successful login) does not run.
    login(client)
    with db.cursor() as cur:
        cur.execute("UPDATE sessions SET expires_at = %s", (datetime.now() - timedelta(hours=1),))
    assert login(client, username="\u00e1ngad").status_code == 422
    assert count(db, "sessions") == 1


@pytest.mark.parametrize("typed", ["  Angad  ", "Angad\n", "\tANGAD"])
def test_allowed_characters_with_white_space_around_still_sign_in(client, admin, typed):
    assert login(client, username=typed).status_code == 200


@pytest.mark.parametrize("value", [None, 123, True, ["Angad"], {"a": 1}])
def test_a_password_that_is_not_text_is_a_422_field_error(client, admin, value):
    resp = client.post("/login", json={"username": "Angad", "password": value})
    assert resp.status_code == 422
    assert set(resp.json()["errors"]) == {"password"}
    assert "set-cookie" not in resp.headers


def test_extra_fields_are_ignored(client, admin):
    resp = client.post("/login", json={"username": "Angad", "password": PASSWORD, "admin_id": 99})
    assert resp.status_code == 200
    assert resp.json() == {"username": "Angad"}


@pytest.mark.parametrize("body", [b"[]", b'"Angad"', b"42"])
def test_a_json_body_that_is_not_an_object_is_422(client, admin, body):
    resp = post_raw(client, body)
    assert resp.status_code == 422
    assert "errors" in resp.json()


def test_broken_json_is_422_in_the_usual_shape(client, admin):
    resp = post_raw(client, b'{"username": "Angad",')
    assert resp.status_code == 422
    assert set(resp.json()) == {"errors"}


def test_json_sent_as_plain_text_does_not_sign_in(client, admin):
    # A form on another site can POST text/plain without a CORS check.
    # The JSON inside must not be read, or that site could sign the
    # browser in (login CSRF).
    resp = post_raw(client, b'{"username": "Angad", "password": "Secret123"}', "text/plain")
    assert resp.status_code == 422
    assert "set-cookie" not in resp.headers


# A JSON "\ud800" is half of a UTF-16 pair with no other half. Python
# keeps it as text, but it cannot be turned into UTF-8 bytes for MySQL or
# for scrypt. A login form never sends it; a hand-made request can.
@pytest.mark.parametrize("body", [
    b'{"username": "\\ud800", "password": "Secret123"}',
    b'{"username": "Angad", "password": "\\ud800"}',
])
def test_a_lone_surrogate_in_the_login_is_refused_not_a_500(client, admin, body):
    resp = post_raw(client, body)
    assert resp.status_code in (401, 422), resp.status_code
    assert "set-cookie" not in resp.headers


def test_a_lone_surrogate_password_is_the_usual_wrong_login(client, db, admin):
    resp = post_raw(client, b'{"username": "Angad", "password": "Secret\\ud800123"}')
    assert resp.status_code == 401
    assert resp.json() == WRONG
    assert count(db, "sessions") == 0


def test_a_lone_surrogate_username_gets_the_characters_message(client, admin):
    resp = post_raw(client, b'{"username": "Ang\\udfffad", "password": "Secret123"}')
    assert resp.status_code == 422
    assert resp.json() == CHARACTERS_ERROR


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------

def test_two_browsers_signed_in_at_once_each_work(make_client, admin):
    first, second = make_client(), make_client()
    login(first)
    login(second)
    assert first.get("/me").json() == {"username": "Angad"}
    assert second.get("/me").json() == {"username": "Angad"}


def test_logging_out_one_browser_keeps_the_other_signed_in(make_client, admin):
    first, second = make_client(), make_client()
    login(first)
    login(second)
    first.post("/logout")
    assert first.get("/me").status_code == 401
    assert second.get("/me").json() == {"username": "Angad"}


def test_a_failed_login_keeps_the_current_session(client, admin):
    login(client)
    assert login(client, password="Wrong1234").status_code == 401
    assert client.get("/me").json() == {"username": "Angad"}


def test_login_purges_another_admins_expired_session_but_not_their_live_one(
    make_client, db, make_conn, admin
):
    assert add_admin(make_conn(), "Ravi", PASSWORD) == {}
    old, live, ravi = make_client(), make_client(), make_client()
    login(old)
    with db.cursor() as cur:
        cur.execute("UPDATE sessions SET expires_at = %s", (datetime.now() - timedelta(hours=1),))
    login(live)
    login(ravi, username="Ravi")
    assert count(db, "sessions") == 2
    assert live.get("/me").json() == {"username": "Angad"}


def test_the_session_ends_eight_hours_after_login(client, db, admin):
    before = datetime.now().replace(microsecond=0)
    login(client)
    with db.cursor() as cur:
        cur.execute("SELECT expires_at FROM sessions")
        expires_at = cur.fetchone()["expires_at"]
    assert timedelta(hours=8) <= expires_at - before <= timedelta(hours=8, seconds=2)


def test_logout_cookie_keeps_httponly_and_samesite(client, admin):
    login(client)
    header = client.post("/logout").headers["set-cookie"].lower()
    assert "httponly" in header
    assert "samesite=lax" in header


def test_logout_without_a_cookie_still_clears_it(client, db):
    header = client.post("/logout").headers["set-cookie"]
    assert header.startswith(f"{SESSION_COOKIE}=")
    assert "Max-Age=0" in header


def test_logout_is_post_only(client, admin):
    login(client)
    assert client.get("/logout").status_code == 405
    assert client.get("/me").status_code == 200


# ---------------------------------------------------------------------------
# What is stored and logged
# ---------------------------------------------------------------------------

def test_the_password_is_never_logged_or_printed(client, admin, caplog, capsys):
    caplog.set_level(logging.DEBUG)
    login(client)
    login(client, password="Wrong-guess-77")
    printed = capsys.readouterr()
    for secret in (PASSWORD, "Wrong-guess-77"):
        assert secret not in caplog.text
        assert secret not in printed.out + printed.err


def test_no_table_holds_the_password_or_the_token(client, db, admin):
    token = login(client).cookies[SESSION_COOKIE]
    with db.cursor() as cur:
        cur.execute("SELECT * FROM admins")
        admins = str(cur.fetchall())
        cur.execute("SELECT * FROM sessions")
        sessions = str(cur.fetchall())
    for text in (admins, sessions):
        assert PASSWORD not in text
        assert token not in text


# ---------------------------------------------------------------------------
# Audit log: changed_by
# ---------------------------------------------------------------------------

def test_two_admins_each_appear_as_themselves_in_the_audit_log(make_client, db, make_conn, admin):
    assert add_admin(make_conn(), "Ravi", PASSWORD) == {}
    angad, ravi = make_client(), make_client()
    login(angad)
    login(ravi, username="RAVI")
    created(angad)
    created(ravi, email="ravi@acme.example", pan_number="ABCDE1235F")
    with db.cursor() as cur:
        cur.execute("SELECT changed_by FROM audit_log ORDER BY id")
        assert [r["changed_by"] for r in cur.fetchall()] == ["Angad", "Ravi"]


def test_a_50_character_username_fits_in_changed_by(client, db, make_conn):
    name = "a" * 50
    assert add_admin(make_conn(), name, PASSWORD) == {}
    login(client, username=name)
    created(client)
    with db.cursor() as cur:
        cur.execute("SELECT changed_by FROM audit_log")
        assert cur.fetchone()["changed_by"] == name


def test_a_signed_out_delete_changes_nothing(client, db, admin):
    login(client)
    vendor = created(client)
    client.post("/logout")
    assert client.delete(f"/vendors/{vendor['id']}").status_code == 401
    with db.cursor() as cur:
        cur.execute("SELECT is_deleted FROM vendors")
        assert cur.fetchone()["is_deleted"] == 0
    assert count(db, "audit_log") == 1   # only the CREATE


# ---------------------------------------------------------------------------
# CORS
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("origin", [
    "http://evil.example",
    "null",
    "http://localhost:5173.evil.example",
    "http://localhost:5174",
])
def test_cors_preflight_from_another_origin_is_not_allowed(client, db, origin):
    resp = client.options("/login", headers={
        "Origin": origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
    })
    assert "access-control-allow-origin" not in resp.headers


def test_cors_allows_the_frontend_to_read_a_signed_in_answer(client, admin):
    login(client)
    origin = app.state.settings.frontend_origin
    resp = client.get("/vendors", headers={"Origin": origin})
    assert resp.status_code == 200
    assert resp.headers["access-control-allow-origin"] == origin
    assert resp.headers["access-control-allow-credentials"] == "true"
