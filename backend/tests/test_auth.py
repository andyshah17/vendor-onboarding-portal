"""Tests for app/auth.py: password hashing, session tokens and new-admin checks."""

import re

from app.auth import (
    LOGIN_FAILED,
    LOGIN_USERNAME_CHARACTERS,
    PASSWORD_CHARACTERS_ERROR,
    SESSION_COOKIE,
    SESSION_HOURS,
    hash_password,
    is_utf8_text,
    new_session_token,
    token_hash,
    validate_new_admin,
    verify_password,
)


# ---------------------------------------------------------------------------
# hash_password / verify_password
# ---------------------------------------------------------------------------

def test_hash_has_scrypt_settings_salt_and_hash():
    stored = hash_password("correct horse")
    parts = stored.split("$")
    assert parts[:4] == ["scrypt", "16384", "8", "1"]
    assert re.fullmatch(r"[0-9a-f]{32}", parts[4])    # 16-byte salt
    assert re.fullmatch(r"[0-9a-f]{128}", parts[5])   # 64-byte hash
    assert len(parts) == 6


def test_same_password_hashes_differently_each_time():
    assert hash_password("same password") != hash_password("same password")


def test_verify_accepts_the_right_password():
    stored = hash_password("correct horse")
    assert verify_password("correct horse", stored) is True


def test_verify_rejects_a_wrong_password():
    stored = hash_password("correct horse")
    assert verify_password("wrong horse", stored) is False


def test_verify_is_case_sensitive():
    stored = hash_password("Secret123")
    assert verify_password("secret123", stored) is False


def test_verify_does_not_trim_spaces():
    stored = hash_password("Secret123")
    assert verify_password(" Secret123 ", stored) is False


def test_unicode_password_round_trip():
    stored = hash_password("pässwörd नमस्ते 🔑")
    assert verify_password("pässwörd नमस्ते 🔑", stored) is True
    assert verify_password("passwort नमस्ते 🔑", stored) is False


def test_verify_returns_false_for_an_empty_stored_value():
    assert verify_password("anything", "") is False


def test_verify_returns_false_for_malformed_stored_values():
    good = hash_password("Secret123")
    salt, digest = good.split("$")[4:]
    malformed = [
        "not a hash",
        "scrypt$16384$8$1$" + salt,                         # hash missing
        "bcrypt$16384$8$1$" + salt + "$" + digest,           # other algorithm
        "scrypt$abc$8$1$" + salt + "$" + digest,             # n not a number
        "scrypt$16384$8$1$zz" + salt[2:] + "$" + digest,     # salt not hex
        "scrypt$16384$8$1$" + salt + "$" + digest + "$x",    # extra part
        "scrypt$0$8$1$" + salt + "$" + digest,               # n invalid
        "scrypt$16384$8$1$$" + digest,                       # salt empty
        "scrypt$16384$8$1$" + salt + "$",                    # hash empty
    ]
    for stored in malformed:
        assert verify_password("Secret123", stored) is False, stored


def test_verify_returns_false_for_a_tampered_hash():
    good = hash_password("Secret123")
    last = good[-1]
    flipped = "0" if last != "0" else "1"
    assert verify_password("Secret123", good[:-1] + flipped) is False


def test_verify_returns_false_for_a_tampered_salt():
    good = hash_password("Secret123")
    parts = good.split("$")
    parts[4] = ("0" if parts[4][0] != "0" else "1") + parts[4][1:]
    assert verify_password("Secret123", "$".join(parts)) is False


def test_verify_returns_false_for_huge_scrypt_settings():
    # A tampered row must not make the server use gigabytes of memory.
    good = hash_password("Secret123")
    salt, digest = good.split("$")[4:]
    stored = "scrypt$1048576$64$1$" + salt + "$" + digest
    assert verify_password("Secret123", stored) is False


# ---------------------------------------------------------------------------
# Session tokens
# ---------------------------------------------------------------------------

def test_session_token_is_long_and_url_safe():
    token = new_session_token()
    assert len(token) >= 43    # 32 random bytes in base64url
    assert re.fullmatch(r"[A-Za-z0-9_-]+", token)


def test_session_tokens_differ_each_time():
    tokens = {new_session_token() for _ in range(50)}
    assert len(tokens) == 50


def test_token_hash_is_64_hex_characters():
    assert re.fullmatch(r"[0-9a-f]{64}", token_hash(new_session_token()))


def test_token_hash_is_stable_and_differs_per_token():
    token = new_session_token()
    assert token_hash(token) == token_hash(token)
    assert token_hash(token) != token_hash(new_session_token())


def test_token_hash_is_not_the_token_itself():
    token = new_session_token()
    assert token_hash(token) != token


# ---------------------------------------------------------------------------
# validate_new_admin
# ---------------------------------------------------------------------------

GOOD_PASSWORD = "Secret123"
USERNAME_ERROR = (
    "Username must be 3-50 characters: letters, digits, dot, underscore or dash."
)
PASSWORD_ERROR = "Password must be 8-128 characters."


def test_valid_admin_has_no_errors():
    assert validate_new_admin("angad", GOOD_PASSWORD) == {}


def test_username_of_2_characters_is_rejected():
    assert validate_new_admin("ab", GOOD_PASSWORD) == {"username": USERNAME_ERROR}


def test_username_of_3_characters_is_accepted():
    assert validate_new_admin("abc", GOOD_PASSWORD) == {}


def test_username_of_50_characters_is_accepted():
    assert validate_new_admin("a" * 50, GOOD_PASSWORD) == {}


def test_username_of_51_characters_is_rejected():
    assert validate_new_admin("a" * 51, GOOD_PASSWORD) == {"username": USERNAME_ERROR}


def test_username_spaces_around_are_trimmed_before_checking():
    assert validate_new_admin("  abc  ", GOOD_PASSWORD) == {}
    # 2 real characters plus spaces is still too short.
    assert validate_new_admin("  ab  ", GOOD_PASSWORD) == {"username": USERNAME_ERROR}
    # Trimming also removes a pasted newline or tab at the ends.
    assert validate_new_admin("admin\n", GOOD_PASSWORD) == {}


def test_username_allows_letters_digits_dot_underscore_dash():
    assert validate_new_admin("Admin.Name_01-x", GOOD_PASSWORD) == {}


def test_username_rejects_forbidden_characters():
    for name in ["ad min", "admin@x", "admin!", "admin/1", "<admin>", "admin\t1",
                 "admin$"]:
        assert validate_new_admin(name, GOOD_PASSWORD) == {"username": USERNAME_ERROR}, name


def test_username_rejects_non_ascii_letters_and_digits():
    for name in ["café", "admin९", "İstanbul"]:
        assert validate_new_admin(name, GOOD_PASSWORD) == {"username": USERNAME_ERROR}, name


def test_empty_username_is_rejected():
    assert validate_new_admin("", GOOD_PASSWORD) == {"username": USERNAME_ERROR}


def test_password_of_7_characters_is_rejected():
    assert validate_new_admin("angad", "a" * 7) == {"password": PASSWORD_ERROR}


def test_password_of_8_characters_is_accepted():
    assert validate_new_admin("angad", "a" * 8) == {}


def test_password_of_128_characters_is_accepted():
    assert validate_new_admin("angad", "a" * 128) == {}


def test_password_of_129_characters_is_rejected():
    assert validate_new_admin("angad", "a" * 129) == {"password": PASSWORD_ERROR}


def test_password_of_only_spaces_is_rejected():
    errors = validate_new_admin("angad", " " * 10)
    assert errors == {"password": "Password cannot be only spaces."}


def test_password_is_not_trimmed():
    # 6 letters plus 2 spaces = 8 characters: allowed, spaces count.
    assert validate_new_admin("angad", " abcdef ") == {}
    # Spaces inside are fine too.
    assert validate_new_admin("angad", "my long pass") == {}


def test_both_fields_wrong_gives_both_errors():
    assert validate_new_admin("a", "short") == {
        "username": USERNAME_ERROR,
        "password": PASSWORD_ERROR,
    }


# ---------------------------------------------------------------------------
# Constants used by later steps
# ---------------------------------------------------------------------------

def test_session_and_login_constants():
    assert SESSION_HOURS == 8
    assert SESSION_COOKIE == "vp_session"
    assert LOGIN_FAILED == "Wrong username or password."


# ---------------------------------------------------------------------------
# Text that cannot become UTF-8 (a lone surrogate, e.g. JSON "\ud800")
# ---------------------------------------------------------------------------

def test_is_utf8_text_accepts_normal_and_unicode_text():
    assert is_utf8_text("Secret123") is True
    assert is_utf8_text("pässwörd नमस्ते 🔑") is True
    assert is_utf8_text("") is True


def test_is_utf8_text_rejects_a_lone_surrogate():
    assert is_utf8_text("\ud800") is False
    assert is_utf8_text("abc\udfffdef") is False


def test_password_with_a_lone_surrogate_is_a_field_error_not_a_crash():
    errors = validate_new_admin("angad", "Secret123\ud800")
    assert errors == {"password": PASSWORD_CHARACTERS_ERROR}


def test_username_with_a_lone_surrogate_is_a_field_error():
    assert validate_new_admin("adm\ud800in", GOOD_PASSWORD) == {"username": USERNAME_ERROR}


def test_login_username_message_names_the_allowed_characters():
    assert LOGIN_USERNAME_CHARACTERS == (
        "Username can only contain letters, digits, dot, underscore or dash."
    )
