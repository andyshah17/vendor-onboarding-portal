"""add_auth_tables.sql must create the same admins and sessions tables as
schema.sql. Both files are only read here, never run.

Same idea as the audit_log check in test_audit.py.
"""

from __future__ import annotations

import re

import pytest

from app.config import BACKEND_DIR

SCHEMA = (BACKEND_DIR / "schema.sql").read_text(encoding="utf-8")
ADD_FILE = (BACKEND_DIR / "add_auth_tables.sql").read_text(encoding="utf-8")


def without_comments(sql: str) -> str:
    """Drop "-- comments" (MySQL needs a space or line end after "--")."""
    return re.sub(r"--(?=\s|$).*$", "", sql, flags=re.MULTILINE)


def table_definition(sql: str, table: str) -> str:
    """The CREATE TABLE statement for `table`, without comments, without
    "IF NOT EXISTS" and with every run of spaces/newlines made one space,
    so only a real difference in the columns or keys counts."""
    found = re.search(rf"CREATE TABLE (IF NOT EXISTS )?{table}\b.*?;",
                      without_comments(sql), flags=re.DOTALL)
    assert found, f"no CREATE TABLE {table} found"
    text = found.group(0).replace("IF NOT EXISTS ", "")
    return " ".join(text.split())


@pytest.mark.parametrize("table", ["admins", "sessions"])
def test_add_auth_tables_sql_creates_the_same_table_as_schema_sql(table):
    assert table_definition(ADD_FILE, table) == table_definition(SCHEMA, table)


def test_add_auth_tables_sql_drops_nothing():
    assert "DROP" not in without_comments(ADD_FILE).upper()


def test_add_auth_tables_sql_creates_only_admins_and_sessions():
    created = re.findall(r"CREATE TABLE (?:IF NOT EXISTS )?(\w+)", without_comments(ADD_FILE))
    assert created == ["admins", "sessions"]


def test_table_definition_ignores_only_comments_spaces_and_if_not_exists():
    # Guards the tests above: layout may differ, a real change may not.
    plain = "CREATE TABLE admins (\n  id INT -- a comment\n);"
    same = "CREATE TABLE IF NOT EXISTS admins (\n    id INT\n);"
    changed = "CREATE TABLE IF NOT EXISTS admins (\n  id BIGINT\n);"
    assert table_definition(plain, "admins") == table_definition(same, "admins")
    assert table_definition(plain, "admins") != table_definition(changed, "admins")


def test_table_definition_does_not_mix_up_similar_names():
    sql = "CREATE TABLE admins_old (a INT);\nCREATE TABLE admins (b INT);"
    assert table_definition(sql, "admins") == "CREATE TABLE admins (b INT);"
