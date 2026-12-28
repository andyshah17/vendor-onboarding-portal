"""Tests for app/accounts.py: admins and sessions in the database.

Only the test database is used (conftest.py). Each test starts with
empty tables, admins and sessions included.
"""

from __future__ import annotations

from datetime import datetime, timedelta

import pytest

from app import accounts, create_admin
from app.accounts import (
    USERNAME_TAKEN,
    add_admin,
    end_session,
    session_admin,
    start_session,
)
from app.auth import (
    PASSWORD_CHARACTERS_ERROR,
    SESSION_HOURS,
    USERNAME_ERROR,
    token_hash,
    verify_password,
)
from tests.test_vendors import count

# DB tests that talk to accounts.py directly, not through the API, so
# the login override in conftest.py does not matter here. The marker
# says they are about real logins.
pytestmark = pytest.mark.real_login

NOW = datetime(2026, 12, 24, 9, 0, 0)
PASSWORD = "Secret123"


def admin_rows(db) -> list[dict]:
    with db.cursor() as cur:
        cur.execute("SELECT id, username, password_hash FROM admins ORDER BY id")
        return cur.fetchall()


def session_rows(db) -> list[dict]:
    with db.cursor() as cur:
        cur.execute("SELECT token_hash, admin_id, expires_at FROM sessions ORDER BY expires_at")
        return cur.fetchall()


def insert_session(db, admin_id: int, token: str, expires_at: datetime) -> None:
    with db.cursor() as cur:
        cur.execute(
            "INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (%s, %s, %s)",
            (token_hash(token), admin_id, expires_at),
        )


# ---------------------------------------------------------------------------
# add_admin()
# ---------------------------------------------------------------------------

def test_add_admin_saves_a_hash_not_the_password(db, make_conn):
    assert add_admin(make_conn(), "angad", PASSWORD) == {}
    [row] = admin_rows(db)
    assert row["username"] == "angad"
    assert PASSWORD not in row["password_hash"]
    assert verify_password(PASSWORD, row["password_hash"]) is True


def test_add_admin_stores_the_username_trimmed_and_as_typed(db, make_conn):
    assert add_admin(make_conn(), "  Angad.Shah  ", PASSWORD) == {}
    assert admin_rows(db)[0]["username"] == "Angad.Shah"


def test_add_admin_returns_validation_errors_and_saves_nothing(db, make_conn):
    errors = add_admin(make_conn(), "a", "short")
    assert set(errors) == {"username", "password"}
    assert count(db, "admins") == 0


def test_add_admin_rejects_a_taken_username(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    assert add_admin(make_conn(), "angad", "Other1234") == {"username": USERNAME_TAKEN}
    assert count(db, "admins") == 1


def test_add_admin_username_taken_ignores_case(db, make_conn):
    # The collation ignores case, like the vendors' email.
    add_admin(make_conn(), "angad", PASSWORD)
    assert add_admin(make_conn(), "ANGAD", PASSWORD) == {"username": USERNAME_TAKEN}


def test_add_admin_race_on_the_unique_key_gives_the_same_error(db, make_conn, monkeypatch):
    # Another request took the name between our check and our INSERT:
    # simulated by a check that always says "free".
    add_admin(make_conn(), "angad", PASSWORD)
    monkeypatch.setattr(accounts, "_username_taken", lambda conn, username: False)
    assert add_admin(make_conn(), "angad", PASSWORD) == {"username": USERNAME_TAKEN}
    assert count(db, "admins") == 1


# ---------------------------------------------------------------------------
# start_session()
# ---------------------------------------------------------------------------

def test_start_session_returns_a_token_stored_only_as_its_hash(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    token = start_session(make_conn(), "angad", PASSWORD, NOW)
    assert token
    [row] = session_rows(db)
    assert row["token_hash"] == token_hash(token)
    assert row["admin_id"] == admin_rows(db)[0]["id"]


def test_start_session_expires_after_session_hours(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    start_session(make_conn(), "angad", PASSWORD, NOW)
    assert session_rows(db)[0]["expires_at"] == NOW + timedelta(hours=SESSION_HOURS)


def test_start_session_drops_microseconds_from_now(db, make_conn):
    # DATETIME keeps whole seconds; MySQL would ROUND .9 up a second.
    add_admin(make_conn(), "angad", PASSWORD)
    start_session(make_conn(), "angad", PASSWORD, NOW.replace(microsecond=900000))
    assert session_rows(db)[0]["expires_at"] == NOW + timedelta(hours=SESSION_HOURS)


def test_start_session_wrong_password_gives_none_and_no_row(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    assert start_session(make_conn(), "angad", "wrong-password", NOW) is None
    assert count(db, "sessions") == 0


def test_start_session_unknown_name_gives_none(db, make_conn):
    assert start_session(make_conn(), "nobody", PASSWORD, NOW) is None
    assert count(db, "sessions") == 0


def test_start_session_unknown_name_still_checks_a_password(db, make_conn, monkeypatch):
    # So a wrong name takes as long as a wrong password.
    calls = []

    def spy(password, stored):
        calls.append(stored)
        return False

    monkeypatch.setattr(accounts, "verify_password", spy)
    assert start_session(make_conn(), "nobody", PASSWORD, NOW) is None
    assert calls == [accounts.DUMMY_HASH]


def test_start_session_trims_the_name_and_ignores_its_case(db, make_conn):
    add_admin(make_conn(), "Angad", PASSWORD)
    assert start_session(make_conn(), "  angad  ", PASSWORD, NOW) is not None
    assert start_session(make_conn(), "ANGAD", PASSWORD, NOW) is not None


def test_start_session_password_is_case_sensitive_and_not_trimmed(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    assert start_session(make_conn(), "angad", PASSWORD.lower(), NOW) is None
    assert start_session(make_conn(), "angad", f" {PASSWORD} ", NOW) is None


def test_start_session_removes_expired_sessions_and_keeps_live_ones(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    admin_id = admin_rows(db)[0]["id"]
    insert_session(db, admin_id, "old", NOW - timedelta(hours=1))
    insert_session(db, admin_id, "just-expired", NOW)            # expires_at <= now
    insert_session(db, admin_id, "live", NOW + timedelta(minutes=5))
    new_token = start_session(make_conn(), "angad", PASSWORD, NOW)
    hashes = {row["token_hash"] for row in session_rows(db)}
    assert hashes == {token_hash("live"), token_hash(new_token)}


def test_failed_login_does_not_remove_expired_sessions(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    insert_session(db, admin_rows(db)[0]["id"], "old", NOW - timedelta(hours=1))
    start_session(make_conn(), "angad", "wrong-password", NOW)
    assert count(db, "sessions") == 1


def test_each_login_gets_its_own_token(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    first = start_session(make_conn(), "angad", PASSWORD, NOW)
    second = start_session(make_conn(), "angad", PASSWORD, NOW)
    assert first != second
    assert count(db, "sessions") == 2


# ---------------------------------------------------------------------------
# session_admin()
# ---------------------------------------------------------------------------

def test_session_admin_gives_the_stored_username(db, make_conn):
    add_admin(make_conn(), "Angad", PASSWORD)
    token = start_session(make_conn(), "angad", PASSWORD, NOW)
    assert session_admin(make_conn(), token, NOW) == "Angad"


def test_session_admin_unknown_token_gives_none(db, make_conn):
    assert session_admin(make_conn(), "no-such-token", NOW) is None


def test_session_admin_refuses_an_expired_session(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    token = start_session(make_conn(), "angad", PASSWORD, NOW)
    expires = NOW + timedelta(hours=SESSION_HOURS)
    assert session_admin(make_conn(), token, expires - timedelta(seconds=1)) == "angad"
    assert session_admin(make_conn(), token, expires) is None


def test_session_admin_uses_the_current_time_by_default(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    live = start_session(make_conn(), "angad", PASSWORD, datetime.now())
    old = start_session(make_conn(), "angad", PASSWORD, datetime.now() - timedelta(days=1))
    assert session_admin(make_conn(), live) == "angad"
    assert session_admin(make_conn(), old) is None


def test_session_admin_does_not_accept_the_stored_hash_as_a_token(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    token = start_session(make_conn(), "angad", PASSWORD, NOW)
    assert session_admin(make_conn(), token_hash(token), NOW) is None


def test_session_admin_ends_its_read_transaction(db, make_conn):
    # Like the list functions: the request's next query must see fresh data.
    # If the read stayed open, MySQL would keep showing this connection
    # its old snapshot, and the admin added afterwards would be missing.
    conn = make_conn()
    session_admin(conn, "anything", NOW)
    add_admin(make_conn(), "angad", PASSWORD)
    with conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) AS n FROM admins")
        assert cur.fetchone()["n"] == 1


# ---------------------------------------------------------------------------
# end_session()
# ---------------------------------------------------------------------------

def test_end_session_removes_only_that_session(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    first = start_session(make_conn(), "angad", PASSWORD, NOW)
    second = start_session(make_conn(), "angad", PASSWORD, NOW)
    end_session(make_conn(), first)
    assert session_admin(make_conn(), first, NOW) is None
    assert session_admin(make_conn(), second, NOW) == "angad"


def test_end_session_of_an_unknown_token_is_fine(db, make_conn):
    end_session(make_conn(), "no-such-token")   # no error
    assert count(db, "sessions") == 0


def test_deleting_an_admin_ends_their_sessions(db, make_conn):
    # ON DELETE CASCADE in schema.sql.
    add_admin(make_conn(), "angad", PASSWORD)
    start_session(make_conn(), "angad", PASSWORD, NOW)
    with db.cursor() as cur:
        cur.execute("DELETE FROM admins")
    assert count(db, "sessions") == 0


# ---------------------------------------------------------------------------
# create_admin.py (the command that adds an admin)
#
# The prompts are driven with stand-in input functions and the TEST
# database, never the real one.
# ---------------------------------------------------------------------------

def answers(*values):
    """A stand-in for input()/getpass(): returns the values in order and
    records each prompt."""
    remaining = list(values)
    prompts = []

    def ask(prompt=""):
        prompts.append(prompt)
        return remaining.pop(0)

    ask.prompts = prompts
    return ask


def run_prompts(conn, username, password, again):
    printed = []
    ask_secret = answers(password, again)
    ok = create_admin.prompt_new_admin(conn, answers(username), ask_secret, printed.append)
    return ok, printed, ask_secret.prompts


def test_create_admin_saves_the_admin_and_says_so(db, make_conn):
    ok, printed, _ = run_prompts(make_conn(), "  Angad  ", PASSWORD, PASSWORD)
    assert ok is True
    assert printed == ["Admin Angad created."]
    assert admin_rows(db)[0]["username"] == "Angad"


def test_create_admin_asks_for_the_password_twice_with_getpass(db, make_conn):
    _, _, secret_prompts = run_prompts(make_conn(), "angad", PASSWORD, PASSWORD)
    assert secret_prompts == ["Password: ", "Password again: "]


def test_create_admin_mismatched_passwords_save_nothing(db, make_conn):
    ok, printed, _ = run_prompts(make_conn(), "angad", PASSWORD, "Secret124")
    assert ok is False
    assert printed == [create_admin.PASSWORDS_DIFFER]
    assert count(db, "admins") == 0


def test_create_admin_taken_username_prints_the_error(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    ok, printed, _ = run_prompts(make_conn(), "ANGAD", PASSWORD, PASSWORD)
    assert ok is False
    assert printed == [USERNAME_TAKEN]
    assert count(db, "admins") == 1


def test_create_admin_prints_every_validation_error(db, make_conn):
    ok, printed, _ = run_prompts(make_conn(), "a", "short", "short")
    assert ok is False
    assert printed == [
        "Username must be 3-50 characters: letters, digits, dot, underscore or dash.",
        "Password must be 8-128 characters.",
    ]
    assert count(db, "admins") == 0


def test_create_admin_main_uses_the_normal_database_setting(
        db, make_conn, test_settings, monkeypatch):
    # main() must open DB_NAME (the real database when run by hand). Here
    # the connection is swapped for a test one, so nothing real is touched.
    opened = []

    def fake_connection(database, settings):
        opened.append(database)
        return make_conn()

    monkeypatch.setattr(create_admin, "get_connection", fake_connection)
    monkeypatch.setattr("builtins.input", answers("angad"))
    monkeypatch.setattr(create_admin, "getpass", answers(PASSWORD, PASSWORD))
    with pytest.raises(SystemExit) as stopped:
        create_admin.main()
    assert stopped.value.code == 0
    assert opened == [create_admin.load_settings().db_name]
    assert count(db, "admins") == 1


def test_create_admin_main_exits_with_1_on_an_error(db, make_conn, monkeypatch):
    monkeypatch.setattr(create_admin, "get_connection", lambda database, settings: make_conn())
    monkeypatch.setattr("builtins.input", answers("angad"))
    monkeypatch.setattr(create_admin, "getpass", answers(PASSWORD, "different"))
    with pytest.raises(SystemExit) as stopped:
        create_admin.main()
    assert stopped.value.code == 1


def test_create_admin_password_that_cannot_be_utf8_is_an_error_not_a_crash(db, make_conn):
    bad = "Secret12\ud800"
    ok, printed, _ = run_prompts(make_conn(), "angad", bad, bad)
    assert ok is False
    assert printed == [PASSWORD_CHARACTERS_ERROR]
    assert count(db, "admins") == 0


def test_create_admin_username_that_cannot_be_utf8_is_an_error_not_a_crash(db, make_conn):
    ok, printed, _ = run_prompts(make_conn(), "adm\ud800in", PASSWORD, PASSWORD)
    assert ok is False
    assert printed == [USERNAME_ERROR]
    assert count(db, "admins") == 0
