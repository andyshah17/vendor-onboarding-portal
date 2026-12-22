"""
Opening a MySQL connection.

One small function so every caller (the API, the tests, a future CSV
import) connects the same way. The database NAME is a parameter, not
read from the settings here, so the tests can pass the test database and
can never land on the real one by accident.
"""

from __future__ import annotations

import pymysql
import pymysql.cursors

from app.config import Settings, load_settings


def get_connection(database: str, settings: Settings | None = None) -> pymysql.connections.Connection:
    """Open a connection to `database` with the login from the settings.

    * charset utf8mb4: full Unicode, same as the tables (Hindi names, emoji).
    * DictCursor: rows come back as {"column": value}, not tuples, so code
      reads row["email"] instead of row[2].
    * autocommit off: nothing is saved until the caller calls commit(),
      which is what lets create_vendor roll back a half-done insert.
    """
    s = settings or load_settings()
    return pymysql.connect(
        host=s.db_host,
        port=s.db_port,
        user=s.db_user,
        password=s.db_password,
        database=database,
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
        autocommit=False,
    )
