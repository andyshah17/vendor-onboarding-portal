"""QA tests for app/accounts.py, app/auth.py and app/create_admin.py (T8c):
the rules for a new admin, the session expiry edge and the command.

Uses the TEST database only (the db and make_conn fixtures).
"""

from __future__ import annotations

from datetime import datetime, timedelta

import pytest

from app import create_admin
from app.accounts import USERNAME_TAKEN, add_admin, session_admin, start_session
from app.auth import (
    PASSWORD_LENGTH_ERROR,
    PASSWORD_SPACES_ERROR,
    USERNAME_ERROR,
    hash_password,
    validate_new_admin,
    verify_password,
)
from tests.test_vendors import count

pytestmark = pytest.mark.real_login

PASSWORD = "Secret123"
NOW = datetime(2026, 12, 28, 10, 0, 0)


# ---------------------------------------------------------------------------
# validate_new_admin: limits (username 3-50, password 8-128)
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("name", ["abc", "a" * 50, "a.b_c-1", "  abc  ", "abc\n"])
def test_username_at_the_limits_and_with_spaces_around_is_fine(name):
    assert validate_new_admin(name, PASSWORD) == {}


@pytest.mark.parametrize("name", [
    "ab",                 # one under 3
    "a" * 51,             # one over 50
    "   ",                # only spaces
    "an gad",             # space inside
    "\u0905\u0902\u0917\u0926",   # Devanagari letters
    "admin\u0967",        # Devanagari digit one
    "\u00e1ngad",         # accented letter
    "<b>angad</b>",       # HTML
    "angad@site",
    "angad\x00",          # NUL is not trimmed
])
def test_username_outside_the_rules_is_refused(name):
    assert validate_new_admin(name, PASSWORD) == {"username": USERNAME_ERROR}


@pytest.mark.parametrize("password", ["x" * 8, "x" * 128, "  pass  ", "p\u00e4ssw\u00f6rd"])
def test_password_at_the_limits_is_fine(password):
    assert validate_new_admin("angad", password) == {}


@pytest.mark.parametrize("password", ["x" * 7, "x" * 129, ""])
def test_password_outside_the_length_is_refused(password):
    assert validate_new_admin("angad", password) == {"password": PASSWORD_LENGTH_ERROR}


@pytest.mark.parametrize("password", [" " * 8, "\t" * 8, "\n" * 8])
def test_password_of_only_white_space_is_refused(password):
    assert validate_new_admin("angad", password) == {"password": PASSWORD_SPACES_ERROR}


def test_verify_password_refuses_a_hash_with_raised_settings():
    stored = hash_password(PASSWORD).replace("scrypt$16384$", "scrypt$1048576$", 1)
    assert verify_password(PASSWORD, stored) is False


def test_verify_password_with_an_empty_stored_value_is_false():
    assert verify_password(PASSWORD, "") is False


# ---------------------------------------------------------------------------
# add_admin
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("second", ["ANGAD", "  angad  ", "Angad"])
def test_add_admin_refuses_the_same_name_in_another_case_or_with_spaces(db, make_conn, second):
    assert add_admin(make_conn(), "Angad", PASSWORD) == {}
    assert add_admin(make_conn(), second, PASSWORD) == {"username": USERNAME_TAKEN}
    assert count(db, "admins") == 1


def test_add_admin_password_with_spaces_around_signs_in_only_as_typed(db, make_conn):
    assert add_admin(make_conn(), "angad", "  Secret123  ") == {}
    assert start_session(make_conn(), "angad", "Secret123", NOW) is None
    assert start_session(make_conn(), "angad", "  Secret123  ", NOW) is not None


def test_add_admin_with_both_fields_bad_reports_both(db, make_conn):
    errors = add_admin(make_conn(), "a", "short")
    assert set(errors) == {"username", "password"}
    assert count(db, "admins") == 0


# ---------------------------------------------------------------------------
# Session expiry: exactly at the edge
# ---------------------------------------------------------------------------

def test_session_works_one_second_before_it_expires(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    token = start_session(make_conn(), "angad", PASSWORD, NOW)
    just_before = NOW + timedelta(hours=8) - timedelta(seconds=1)
    assert session_admin(make_conn(), token, now=just_before) == "angad"


def test_session_is_refused_at_the_exact_expiry_second(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    token = start_session(make_conn(), "angad", PASSWORD, NOW)
    assert session_admin(make_conn(), token, now=NOW + timedelta(hours=8)) is None


def test_a_login_purges_a_session_expiring_exactly_now(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    start_session(make_conn(), "angad", PASSWORD, NOW)
    start_session(make_conn(), "angad", PASSWORD, NOW + timedelta(hours=8))
    assert count(db, "sessions") == 1


def test_session_admin_with_an_empty_token_is_none(db, make_conn):
    add_admin(make_conn(), "angad", PASSWORD)
    start_session(make_conn(), "angad", PASSWORD, NOW)
    assert session_admin(make_conn(), "", now=NOW) is None


# ---------------------------------------------------------------------------
# create_admin command
# ---------------------------------------------------------------------------

def run_prompts(conn, username, password, again):
    """Run the command's prompts with fixed answers; returns (ok, printed)."""
    secrets = iter([password, again])
    printed = []
    ok = create_admin.prompt_new_admin(
        conn, lambda prompt: username, lambda prompt: next(secrets), printed.append
    )
    return ok, printed


def test_create_admin_passwords_differing_only_by_a_trailing_space_save_nothing(db, make_conn):
    ok, printed = run_prompts(make_conn(), "angad", PASSWORD, PASSWORD + " ")
    assert ok is False
    assert printed == [create_admin.PASSWORDS_DIFFER]
    assert count(db, "admins") == 0


def test_create_admin_same_name_in_another_case_is_refused(db, make_conn):
    add_admin(make_conn(), "Angad", PASSWORD)
    ok, printed = run_prompts(make_conn(), "ANGAD", PASSWORD, PASSWORD)
    assert ok is False
    assert printed == [USERNAME_TAKEN]
    assert count(db, "admins") == 1


@pytest.mark.parametrize("name", ["ab", "a" * 51, "an gad", "\u00e1ngad"])
def test_create_admin_invalid_name_prints_the_rule_and_saves_nothing(db, make_conn, name):
    ok, printed = run_prompts(make_conn(), name, PASSWORD, PASSWORD)
    assert ok is False
    assert printed == [USERNAME_ERROR]
    assert count(db, "admins") == 0


def test_create_admin_never_prints_the_password(db, make_conn):
    ok, printed = run_prompts(make_conn(), "angad", PASSWORD, PASSWORD)
    assert ok is True
    assert all(PASSWORD not in line for line in printed)


def test_create_admin_password_with_a_lone_surrogate_saves_nothing(db, make_conn):
    bad = "Secret\ud800123"
    ok, printed = run_prompts(make_conn(), "angad", bad, bad)
    assert ok is False
    assert printed == ["Password contains a character that cannot be saved."]
    assert count(db, "admins") == 0
