"""pick_choice is public: vendors.py (list filters) uses it as well as validation.py."""

from __future__ import annotations

import app.validation as validation
from app.validation import CATEGORIES, STATUSES, pick_choice


def test_pick_choice_returns_official_spelling():
    assert pick_choice("it", CATEGORIES) == "IT"
    assert pick_choice("INACTIVE", STATUSES) == "Inactive"


def test_pick_choice_no_match_is_none():
    assert pick_choice("Food", CATEGORIES) is None


def test_old_private_name_is_gone():
    # One name only, so nobody imports the "private" one by mistake.
    assert not hasattr(validation, "_pick_choice")
