"""
Admins and sessions in the database: the database side of login.

Plain Python, no FastAPI, like vendors.py. The hashing and the input
rules live in auth.py; this file only reads and writes the admins and
sessions tables (see schema.sql).

    add_admin(conn, username, password)          new admin, {} or errors
    start_session(conn, username, password, now) sign in: a token or None
    session_admin(conn, token)                   who is signed in, or None
    end_session(conn, token)                     sign out

Usernames are compared by MySQL, whose collation ignores case, so
"Angad" and "angad" are the same admin (like the vendors' email). The
name is stored as typed, only trimmed.

The token itself is never stored: only token_hash(token). The browser
keeps the token in its cookie.
"""

from __future__ import annotations

from datetime import datetime, timedelta

import pymysql

from app.auth import (
    SESSION_HOURS,
    hash_password,
    new_session_token,
    token_hash,
    validate_new_admin,
    verify_password,
)

USERNAME_TAKEN = "That username is taken."

# MySQL error number for "duplicate entry for a UNIQUE key".
_ER_DUP_ENTRY = 1062

# Used when a login names an admin who does not exist. We still check
# the password against this hash, so a wrong name takes as long as a
# wrong password (scrypt is slow on purpose). Otherwise the time of the
# answer would tell an attacker which usernames are real. Made once when
# the app starts; no one knows its password.
DUMMY_HASH = hash_password(new_session_token())


# ---------------------------------------------------------------------------
# Admins
# ---------------------------------------------------------------------------

def _username_taken(conn, username: str) -> bool:
    """True if an admin already has this name (any case)."""
    with conn.cursor() as cur:
        cur.execute("SELECT 1 FROM admins WHERE username = %s", (username,))
        return cur.fetchone() is not None


def add_admin(conn, username: str, password: str) -> dict[str, str]:
    """Create one admin. Returns {} if saved, else {field: message}.

    The check before the INSERT gives the friendly error. If another
    request takes the same name in between, the UNIQUE key stops the
    INSERT and we give the same error (the key is the final guard).
    """
    errors = validate_new_admin(username, password)
    name = username.strip()
    if not errors and _username_taken(conn, name):
        errors["username"] = USERNAME_TAKEN
    if errors:
        conn.rollback()   # end the transaction the SELECT opened
        return errors

    try:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO admins (username, password_hash) VALUES (%s, %s)",
                (name, hash_password(password)),
            )
        conn.commit()
    except pymysql.err.IntegrityError as exc:
        conn.rollback()
        if exc.args[0] == _ER_DUP_ENTRY:
            return {"username": USERNAME_TAKEN}
        raise
    return {}


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------

def start_session(conn, username: str, password: str, now: datetime) -> str | None:
    """Sign in. Returns the new session's token, or None if the name or
    the password is wrong (the caller cannot tell which, on purpose).

    On success, every expired session (anyone's) is deleted first. That
    keeps the table small without a separate clean-up job.
    """
    # DATETIME keeps whole seconds and MySQL ROUNDS extra digits, which
    # could move the expiry a second. Drop them ourselves.
    now = now.replace(microsecond=0)
    with conn.cursor() as cur:
        cur.execute(
            "SELECT id, password_hash FROM admins WHERE username = %s",
            (username.strip(),),
        )
        admin = cur.fetchone()

    stored = admin["password_hash"] if admin else DUMMY_HASH
    if not verify_password(password, stored) or admin is None:
        conn.rollback()
        return None

    token = new_session_token()
    with conn.cursor() as cur:
        cur.execute("DELETE FROM sessions WHERE expires_at <= %s", (now,))
        cur.execute(
            "INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (%s, %s, %s)",
            (token_hash(token), admin["id"], now + timedelta(hours=SESSION_HOURS)),
        )
    conn.commit()
    return token


def session_admin(conn, token: str, now: datetime | None = None) -> str | None:
    """The username signed in with this token, or None if the token is
    unknown or its session has expired.

    now: tests pass a fixed time; the API leaves it out (= the clock).
    Python's clock, not MySQL's NOW(), because start_session sets the
    expiry from Python's clock too.

    Read only. It ends with a rollback, like the list functions, so the
    request's own queries afterwards start a fresh transaction (the API
    uses this same connection for the route).
    """
    now = (now or datetime.now()).replace(microsecond=0)
    with conn.cursor() as cur:
        cur.execute(
            "SELECT a.username FROM sessions s JOIN admins a ON a.id = s.admin_id"
            " WHERE s.token_hash = %s AND s.expires_at > %s",
            (token_hash(token), now),
        )
        row = cur.fetchone()
    conn.rollback()
    return row["username"] if row else None


def end_session(conn, token: str) -> None:
    """Sign out: delete this token's session. A missing one is fine."""
    with conn.cursor() as cur:
        cur.execute("DELETE FROM sessions WHERE token_hash = %s", (token_hash(token),))
    conn.commit()
