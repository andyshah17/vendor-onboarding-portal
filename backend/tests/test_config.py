"""Tests for app/config.py (reading settings from the env file)."""

from pathlib import Path

import pytest

from app.config import BACKEND_DIR, load_settings

KEYS = (
    "DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME",
    "TEST_DB_NAME", "UPLOAD_DIR", "FRONTEND_ORIGIN",
)


@pytest.fixture
def clean_env(monkeypatch):
    """Remove every setting from the real environment, so only the test file counts."""
    for key in KEYS + ("VENDOR_PORTAL_ENV_FILE",):
        monkeypatch.delenv(key, raising=False)
    return monkeypatch


def write_env(path: Path, **values) -> Path:
    path.write_text("".join(f"{k}={v}\n" for k, v in values.items()), encoding="utf-8")
    return path


def test_reads_file_named_by_env_var(tmp_path, clean_env):
    env = write_env(
        tmp_path / "x.env",
        DB_HOST="db.local", DB_PORT="3307", DB_USER="u", DB_PASSWORD="p",
        DB_NAME="real", TEST_DB_NAME="real_test", UPLOAD_DIR="files",
    )
    clean_env.setenv("VENDOR_PORTAL_ENV_FILE", str(env))
    s = load_settings()
    assert s.env_file == env
    assert s.env_file_found is True
    assert (s.db_host, s.db_port, s.db_user, s.db_password) == ("db.local", 3307, "u", "p")
    assert (s.db_name, s.test_db_name) == ("real", "real_test")
    # Relative upload folder is relative to backend/, not the current folder.
    assert s.upload_dir == BACKEND_DIR / "files"


def test_real_environment_variables_win_over_the_file(tmp_path, clean_env):
    env = write_env(tmp_path / "x.env", DB_HOST="from-file", DB_NAME="a")
    clean_env.setenv("DB_HOST", "from-env")
    s = load_settings(env)
    assert s.db_host == "from-env"
    assert s.db_name == "a"


def test_defaults_when_keys_missing(tmp_path, clean_env):
    s = load_settings(write_env(tmp_path / "x.env"))
    assert s.db_host == "localhost"
    assert s.db_port == 3306
    assert s.upload_dir == BACKEND_DIR / "uploads"
    assert s.frontend_origin == "http://localhost:5173"


def test_missing_file_is_reported_not_an_error(tmp_path, clean_env):
    s = load_settings(tmp_path / "nope.env")
    assert s.env_file_found is False


def test_default_file_is_backend_dot_env(clean_env):
    assert load_settings().env_file == BACKEND_DIR / ".env"


def test_absolute_upload_dir_is_kept(tmp_path, clean_env):
    s = load_settings(write_env(tmp_path / "x.env", UPLOAD_DIR=str(tmp_path / "up")))
    assert s.upload_dir == tmp_path / "up"


def test_password_not_in_repr(tmp_path, clean_env):
    # Settings may end up in a log or a traceback; the password must not.
    s = load_settings(write_env(tmp_path / "x.env", DB_PASSWORD="s3cret-value"))
    assert "s3cret-value" not in repr(s)
