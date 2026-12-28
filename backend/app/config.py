"""
Settings for the API: database login, uploads folder, allowed frontend.

Where the values come from, highest priority first:
    1. Real environment variables (e.g. set in PowerShell with $env:DB_HOST).
    2. The env file: the path in VENDOR_PORTAL_ENV_FILE if that is set,
       otherwise backend/.env. See backend/.env.example for the keys.
    3. The defaults below.

Real environment variables win so a server (or a test run) can change one
value without editing the file. The env file holds the DB password, so it
is git-ignored and must never be printed or committed.

We READ the file with dotenv_values() instead of load_dotenv(): the
latter copies everything into os.environ for the whole process, which
makes tests depend on each other. Reading is enough here.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import dotenv_values

# backend/ (this file is backend/app/config.py). Relative paths in the
# settings are relative to this folder, not to wherever uvicorn was started.
BACKEND_DIR = Path(__file__).resolve().parent.parent

ENV_FILE_VAR = "VENDOR_PORTAL_ENV_FILE"

DEFAULTS = {
    "DB_HOST": "localhost",
    "DB_PORT": "3306",
    "DB_USER": "",
    "DB_PASSWORD": "",
    "DB_NAME": "vendor_portal",
    "TEST_DB_NAME": "vendor_portal_test",
    "UPLOAD_DIR": "uploads",
    # Vite's default dev server address (the React app, later).
    "FRONTEND_ORIGIN": "http://localhost:5173",
    # "true" sends the login cookie over HTTPS only. Off by default:
    # local development is plain http, where a Secure cookie is never
    # sent back. Turn it on for any server that uses https.
    "COOKIE_SECURE": "false",
}


@dataclass(frozen=True)
class Settings:
    db_host: str
    db_port: int
    db_user: str
    # repr=False: keeps the password out of logs and tracebacks that
    # print the settings object.
    db_password: str = field(repr=False)
    db_name: str
    test_db_name: str
    upload_dir: Path
    frontend_origin: str
    cookie_secure: bool
    env_file: Path
    env_file_found: bool


def default_env_file() -> Path:
    """The env file to read: $VENDOR_PORTAL_ENV_FILE, else backend/.env."""
    named = os.environ.get(ENV_FILE_VAR)
    return Path(named) if named else BACKEND_DIR / ".env"


def parse_true_false(key: str, value: str) -> bool:
    """"true" or "false" (any case, spaces around ignored); empty = false.

    Anything else stops the app with an error, so a typo such as "ture"
    cannot quietly switch a protection off.
    """
    text = value.strip().lower()
    if text == "true":
        return True
    if text in ("false", ""):
        return False
    raise ValueError(f"{key} must be true or false (got {value!r}).")


def load_settings(env_file: Path | None = None) -> Settings:
    """Build the settings. A missing env file is not an error here.

    The caller decides what a missing file means: the API will fail on
    its first DB connection, the tests skip themselves (env_file_found).
    """
    path = Path(env_file) if env_file is not None else default_env_file()
    found = path.is_file()
    from_file = dotenv_values(path) if found else {}

    def get(key: str) -> str:
        if key in os.environ:
            return os.environ[key]
        value = from_file.get(key)
        # dotenv gives None for a bare "KEY" line with no "=".
        return value if value is not None else DEFAULTS[key]

    upload_dir = Path(get("UPLOAD_DIR"))
    if not upload_dir.is_absolute():
        upload_dir = BACKEND_DIR / upload_dir

    return Settings(
        db_host=get("DB_HOST"),
        db_port=int(get("DB_PORT")),
        db_user=get("DB_USER"),
        db_password=get("DB_PASSWORD"),
        db_name=get("DB_NAME"),
        test_db_name=get("TEST_DB_NAME"),
        upload_dir=upload_dir,
        frontend_origin=get("FRONTEND_ORIGIN"),
        cookie_secure=parse_true_false("COOKIE_SECURE", get("COOKIE_SECURE")),
        env_file=path,
        env_file_found=found,
    )
