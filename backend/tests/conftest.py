"""
Shared pytest fixtures for tests that need MySQL.

Safety rules (the tests DROP and rebuild tables, so these matter):
    * Only the database named TEST_DB_NAME is ever used, never DB_NAME.
    * Its name must end in "_test", otherwise the run stops with an error.
      That guards against an .env where TEST_DB_NAME points at real data.
    * If the env file is missing or MySQL cannot be reached, the DB tests
      are SKIPPED (not failed), so the plain-Python tests still run on a
      machine without MySQL.

Tests that do not use these fixtures (test_validation.py, test_files.py,
...) never touch MySQL at all.
"""

from __future__ import annotations

import re
from pathlib import Path

import pymysql
import pytest

from app.config import BACKEND_DIR, load_settings
from app.db import get_connection
from app.main import app, require_admin

SCHEMA_FILE = BACKEND_DIR / "schema.sql"


def schema_statements(sql: str) -> list[str]:
    """Split schema.sql into statements for the test database.

    1. Remove "-- comments" FIRST: a comment may contain ";" (schema.sql
       has one that mentions "DROP TABLE ...; DROP TABLE ...;"), which
       would break the split. MySQL only treats "--" as a comment when
       a space (or the end of the line) follows, so we do the same.
    2. Split on ";".
    3. Drop CREATE DATABASE and USE: they name the REAL database. The
       connection is already on the test database, so the tables are
       built there.
    """
    without_comments = re.sub(r"--(?=\s|$).*$", "", sql, flags=re.MULTILINE)
    statements = []
    for part in without_comments.split(";"):
        stmt = part.strip()
        if not stmt:
            continue
        if re.match(r"(CREATE\s+DATABASE|USE)\b", stmt, re.IGNORECASE):
            continue
        statements.append(stmt)
    return statements


@pytest.fixture(scope="session")
def test_settings():
    """Settings for the test run, after the safety checks above."""
    settings = load_settings()
    if not settings.env_file_found:
        pytest.skip(f"No env file at {settings.env_file}; MySQL tests skipped.")
    if not settings.test_db_name.endswith("_test"):
        pytest.fail(
            f"TEST_DB_NAME must end with '_test' (got {settings.test_db_name!r}). "
            "Refusing to drop tables in what may be a real database."
        )
    return settings


@pytest.fixture(scope="session")
def test_db(test_settings):
    """Build the tables in the test database once per test session.

    Returns the database name. Uses only TEST_DB_NAME.
    """
    try:
        conn = get_connection(test_settings.test_db_name, test_settings)
    except pymysql.err.OperationalError as exc:
        # exc.args[0] is MySQL's error number, e.g. 2003 = cannot connect,
        # 1045 = wrong login. The message never contains the password.
        pytest.skip(f"MySQL not reachable for the tests (error {exc.args[0]}).")
    try:
        with conn.cursor() as cur:
            for stmt in schema_statements(SCHEMA_FILE.read_text(encoding="utf-8")):
                cur.execute(stmt)
        conn.commit()
    finally:
        conn.close()
    return test_settings.test_db_name


def _empty_tables(conn) -> None:
    # audit_log and documents first: they point at vendors (foreign key).
    # sessions before admins for the same reason.
    with conn.cursor() as cur:
        cur.execute("DELETE FROM audit_log")
        cur.execute("DELETE FROM documents")
        cur.execute("DELETE FROM vendors")
        cur.execute("DELETE FROM sessions")
        cur.execute("DELETE FROM admins")
    conn.commit()


@pytest.fixture
def make_conn(test_db, test_settings):
    """Factory for fresh test-database connections, closed after the test.

    These behave exactly like the API's connections (autocommit off),
    so they are what create_vendor() should be given.
    """
    opened = []

    def _make():
        conn = get_connection(test_db, test_settings)
        opened.append(conn)
        return conn

    yield _make
    for conn in opened:
        try:
            conn.close()
        except Exception:
            pass  # already closed by the code under test


@pytest.fixture
def db(make_conn):
    """A connection for the TEST ITSELF to set up and inspect rows.

    Tables are emptied before each test. autocommit is on so every
    SELECT sees what other connections (e.g. the API's) committed;
    with it off, MySQL would keep showing the snapshot from this
    connection's first read.
    """
    conn = make_conn()
    _empty_tables(conn)
    conn.autocommit(True)
    return conn


@pytest.fixture
def upload_dir(tmp_path) -> Path:
    """A fresh, empty uploads folder per test (never the real one)."""
    path = tmp_path / "uploads"
    path.mkdir()
    return path


@pytest.fixture(autouse=True)
def signed_in_as_admin(request):
    """Every API test is "signed in" as "admin" unless it is marked real_login.

    Why: almost all tests are about vendors, not about logging in. Without
    this, each of them would first have to create an admin and log in.
    The stand-in returns "admin", the same name the audit log used before
    there was a login, so the older tests keep passing unchanged.

    Tests about login itself (test_login.py, test_accounts.py) are marked
    @pytest.mark.real_login and get the real cookie check.
    """
    if request.node.get_closest_marker("real_login"):
        yield
        return
    app.dependency_overrides[require_admin] = lambda: "admin"
    yield
    # The client fixture may already have cleared every override.
    app.dependency_overrides.pop(require_admin, None)
