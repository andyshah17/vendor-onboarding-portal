"""
Admin login building blocks: password hashing, session tokens and the
checks for a new admin account.

Plain Python on purpose, like validation.py: no FastAPI, no database.
The API routes and the database code call these functions; the rules
stay the same if the web framework changes. Only the standard library
is used (hashlib, hmac, secrets), so no new package is needed.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets

# ---------------------------------------------------------------------------
# Settings used by the login routes (later step).
# ---------------------------------------------------------------------------

SESSION_HOURS = 8                 # a login lasts one working day
SESSION_COOKIE = "vp_session"     # name of the browser cookie holding the token
# One message for "no such user" and "wrong password", so the login form
# does not tell an attacker which usernames exist.
LOGIN_FAILED = "Wrong username or password."

# ---------------------------------------------------------------------------
# Password hashing
#
# We never store a password, only a hash of it. scrypt is slow and needs
# memory on purpose: checking one guess takes a noticeable moment, so
# someone who steals the admins table cannot try millions of guesses fast.
#
# A fresh random salt is mixed into every hash, so two admins with the
# same password get different hashes, and a precomputed list of hashes
# of common passwords is useless.
#
# The stored text carries its own settings and salt:
#     scrypt$16384$8$1$<salt hex>$<hash hex>
# so verify_password knows exactly how the hash was made.
# ---------------------------------------------------------------------------

SCRYPT_N = 2 ** 14   # cost: how much work and memory (16 MB) one hash takes
SCRYPT_R = 8         # block size
SCRYPT_P = 1         # parallel runs
SCRYPT_DKLEN = 64    # length of the hash in bytes
SALT_BYTES = 16


def _scrypt(password: str, salt: bytes) -> bytes:
    """Hash the password with our scrypt settings."""
    return hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_DKLEN,
    )


def hash_password(password: str) -> str:
    """Return the text to store in the database for this password."""
    salt = secrets.token_bytes(SALT_BYTES)
    digest = _scrypt(password, salt)
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    """True if `password` matches the stored hash.

    A broken or tampered stored value gives False, never an exception,
    so a bad row can only fail a login, not crash the server.
    """
    parts = stored.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False

    # We accept only the settings we hash with. A tampered row with huge
    # settings could otherwise make one login use gigabytes of memory.
    # If the settings are ever raised, old hashes need a migration plan.
    expected = [str(SCRYPT_N), str(SCRYPT_R), str(SCRYPT_P)]
    if parts[1:4] != expected:
        return False

    try:
        salt = bytes.fromhex(parts[4])
        expected_digest = bytes.fromhex(parts[5])
    except ValueError:
        return False
    if len(salt) != SALT_BYTES or len(expected_digest) != SCRYPT_DKLEN:
        return False

    digest = _scrypt(password, salt)
    # compare_digest takes the same time whether the first byte or the
    # last one differs, so response times do not leak how close a guess was.
    return hmac.compare_digest(digest, expected_digest)


# ---------------------------------------------------------------------------
# Session tokens
# ---------------------------------------------------------------------------

def new_session_token() -> str:
    """A random, URL-safe token for the session cookie (32 random bytes)."""
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    """SHA-256 of the token, as 64 hex characters.

    The database stores only this hash, never the token itself, so
    someone who copies the sessions table cannot sign in with it.
    A fast hash is fine here (unlike passwords): the token is 32 random
    bytes, far too many to guess.
    """
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# New admin checks
# ---------------------------------------------------------------------------

USERNAME_MIN, USERNAME_MAX = 3, 50
PASSWORD_MIN, PASSWORD_MAX = 8, 128

# ASCII only: [A-Za-z0-9], not \w, because \w also matches letters and
# digits from every other alphabet. fullmatch so nothing is left over.
USERNAME_RE = re.compile(r"[A-Za-z0-9._-]+")

USERNAME_ERROR = (
    "Username must be 3-50 characters: letters, digits, dot, underscore or dash."
)
PASSWORD_LENGTH_ERROR = "Password must be 8-128 characters."
PASSWORD_SPACES_ERROR = "Password cannot be only spaces."
PASSWORD_CHARACTERS_ERROR = "Password contains a character that cannot be saved."

# The login form's message for a username with other characters. Same
# character rule as for a new admin (USERNAME_RE), but the length is not
# checked at login: a wrong length simply finds no admin (401).
LOGIN_USERNAME_CHARACTERS = (
    "Username can only contain letters, digits, dot, underscore or dash."
)


def is_utf8_text(text: str) -> bool:
    """False if the text cannot be turned into UTF-8 bytes.

    That happens only with a "lone surrogate" (e.g. "\\ud800" sent in JSON
    by a hand-made request; no keyboard types one). scrypt, SHA-256 and
    MySQL all need UTF-8 bytes, so such text is refused up front instead
    of crashing later with a 500.
    """
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def username_characters_ok(username: str) -> bool:
    """True if the trimmed name uses only the allowed characters.

    Used at login. MySQL's collation ignores accents and treats other
    scripts' digits as ASCII ones, so without this check "ádmin1" or
    "admin१" (Devanagari one) would sign in as "admin1", a name the
    person never typed. Saying which characters are allowed tells an
    attacker nothing about which names exist.
    """
    return USERNAME_RE.fullmatch(username.strip()) is not None


def validate_new_admin(username: str, password: str) -> dict[str, str]:
    """Field errors for a new admin, e.g. {"password": "..."}; {} if fine.

    The username is trimmed before checking. The password is NOT
    trimmed: spaces are part of it, and trimming would quietly change
    what the admin typed.
    """
    errors: dict[str, str] = {}

    name = username.strip()
    if not (USERNAME_MIN <= len(name) <= USERNAME_MAX) or not USERNAME_RE.fullmatch(name):
        errors["username"] = USERNAME_ERROR

    if not (PASSWORD_MIN <= len(password) <= PASSWORD_MAX):
        errors["password"] = PASSWORD_LENGTH_ERROR
    elif password.strip() == "":
        errors["password"] = PASSWORD_SPACES_ERROR
    elif not is_utf8_text(password):
        # hash_password would crash on it (see is_utf8_text).
        errors["password"] = PASSWORD_CHARACTERS_ERROR

    return errors
