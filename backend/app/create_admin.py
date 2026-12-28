"""
Add an admin who can sign in. There is no sign-up page; this command is
the only way to create one.

Run it from the backend/ folder:

    python -m app.create_admin

It asks for a username and for the password twice (the password is not
shown while typing). It uses the normal settings (backend/.env, or the
file named in VENDOR_PORTAL_ENV_FILE), so the admin goes into DB_NAME,
the database the API uses. The app's own MySQL user may insert rows
there, so root is not needed.
"""

from __future__ import annotations

import sys
from getpass import getpass

from app.accounts import add_admin
from app.config import load_settings
from app.db import get_connection

PASSWORDS_DIFFER = "The passwords do not match. Nothing was saved."


def prompt_new_admin(conn, ask, ask_secret, say) -> bool:
    """Ask for the details, save the admin, print the result.

    The input and output functions are parameters so the tests can
    answer the questions themselves (the command passes input, getpass
    and print). Returns True if the admin was saved.
    """
    username = ask("Username: ")
    password = ask_secret("Password: ")
    again = ask_secret("Password again: ")
    if password != again:
        say(PASSWORDS_DIFFER)
        return False

    errors = add_admin(conn, username, password)
    if errors:
        for message in errors.values():
            say(message)
        return False
    say(f"Admin {username.strip()} created.")
    return True


def main() -> None:
    """Run the prompts against the normal database. Exit code 0 = saved."""
    settings = load_settings()
    conn = get_connection(settings.db_name, settings)
    try:
        saved = prompt_new_admin(conn, input, getpass, print)
    finally:
        conn.close()
    sys.exit(0 if saved else 1)


if __name__ == "__main__":
    main()
