"""Tests for the read side of app/vendors.py (T4), without FastAPI.

    validate_list_params  - plain Python, no database
    parse_id              - plain Python, no database
    list_vendors          - MySQL test database
    find_document_file    - MySQL test database + a temporary uploads folder

The HTTP layer on top is tested in test_api_read.py.
"""

from __future__ import annotations

from datetime import datetime

import pytest

from app.vendors import (
    PAGE_SIZE,
    find_document_file,
    list_vendors,
    parse_id,
    validate_list_params,
)
from tests.test_vendors import PDF

PAGE_ERROR = "Page must be a whole number of 1 or more."


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def add_vendor(db, n: int, *, name=None, email=None, category="IT", status="Active",
               created_at=None, deleted=False) -> int:
    """Insert vendor number n with unique email/PAN; returns its id."""
    with db.cursor() as cur:
        cur.execute(
            "INSERT INTO vendors (name, email, phone, pan_number, category, address,"
            " city, pincode, status, created_at, is_deleted, deleted_at)"
            " VALUES (%s, %s, '9876543210', %s, %s, 'Addr', 'City', '411001', %s,"
            " %s, %s, %s)",
            (
                name or f"Vendor {n:03d}",
                email or f"v{n:03d}@example.com",
                f"ABCDE{n:04d}F",
                category,
                status,
                created_at or datetime(2026, 12, 1, n // 60, n % 60),
                deleted,
                datetime(2026, 12, 22) if deleted else None,
            ),
        )
        return cur.lastrowid


def add_document(db, vendor_id: int, file_path: str, doc_type="PAN_CARD") -> int:
    with db.cursor() as cur:
        cur.execute(
            "INSERT INTO documents (vendor_id, doc_type, file_path) VALUES (%s, %s, %s)",
            (vendor_id, doc_type, file_path),
        )
        return cur.lastrowid


def params(**kw):
    clean, errors = validate_list_params(kw)
    assert errors == {}, errors
    return clean


def names(result) -> list[str]:
    return [v["name"] for v in result["items"]]


# ---------------------------------------------------------------------------
# validate_list_params
# ---------------------------------------------------------------------------

def test_params_defaults():
    clean, errors = validate_list_params({})
    assert errors == {}
    assert clean == {"page": 1, "search": None, "category": None, "status": None}


def test_params_none_values_are_defaults():
    clean, errors = validate_list_params(
        {"page": None, "search": None, "category": None, "status": None})
    assert errors == {}
    assert clean == {"page": 1, "search": None, "category": None, "status": None}


@pytest.mark.parametrize("page,expected", [("1", 1), ("2", 2), ("01", 1), ("250", 250),
                                           ("0" * 5000 + "7", 7), ("1" * 100, int("1" * 100))])
def test_params_valid_page(page, expected):
    assert params(page=page)["page"] == expected


@pytest.mark.parametrize("page", ["0", "-1", "1.5", "abc", "", " ", "+1", " 2", "1e3",
                                  "\u0663", "\uff11"])
def test_params_invalid_page(page):
    # "\u0663" is Arabic-Indic 3 and "\uff11" fullwidth 1: Python's int()
    # accepts them, we do not (ASCII digits only).
    clean, errors = validate_list_params({"page": page})
    assert errors == {"page": PAGE_ERROR}


@pytest.mark.parametrize("page", ["1" * 101, "1" * 4301, "1" * 5000, "0" * 5000])
def test_params_page_too_many_digits_is_an_error_not_a_crash(page):
    # Python's int() refuses strings over 4300 digits (ValueError), so very
    # long pages must be turned away before int() is ever called.
    clean, errors = validate_list_params({"page": page})
    assert errors == {"page": PAGE_ERROR}


@pytest.mark.parametrize("raw,expected", [
    ("it", "IT"), ("IT", "IT"), ("LOGISTICS", "Logistics"), (" services ", "Services"),
])
def test_params_category_case_insensitive(raw, expected):
    assert params(category=raw)["category"] == expected


@pytest.mark.parametrize("raw,expected", [("active", "Active"), ("INACTIVE", "Inactive")])
def test_params_status_case_insensitive(raw, expected):
    assert params(status=raw)["status"] == expected


@pytest.mark.parametrize("field", ["category", "status", "search"])
@pytest.mark.parametrize("blank", ["", "   "])
def test_params_blank_means_no_filter(field, blank):
    assert params(**{field: blank})[field] is None


def test_params_unknown_category_and_status():
    _, errors = validate_list_params({"category": "Food", "status": "Deleted"})
    assert errors == {
        "category": "Category must be one of: IT, Logistics, Manufacturing, Services.",
        "status": "Status must be Active or Inactive.",
    }


def test_params_search_trimmed():
    assert params(search="  acme  ")["search"] == "acme"


def test_params_search_length_limit():
    assert params(search="a" * 100)["search"] == "a" * 100
    # Spaces around it are trimmed before counting.
    assert params(search=" " + "a" * 100 + " ")["search"] == "a" * 100
    _, errors = validate_list_params({"search": "a" * 101})
    assert errors == {"search": "Search must be 100 characters or fewer."}


def test_params_all_errors_at_once():
    _, errors = validate_list_params(
        {"page": "x", "search": "a" * 101, "category": "x", "status": "x"})
    assert set(errors) == {"page", "search", "category", "status"}


# ---------------------------------------------------------------------------
# parse_id
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("raw,expected", [("1", 1), ("42", 42), ("4294967295", 4294967295),
                                          ("00001", 1), ("0" * 5000 + "42", 42)])
def test_parse_id_valid(raw, expected):
    assert parse_id(raw) == expected


@pytest.mark.parametrize("raw", ["0", "-1", "abc", "", "1.0", " 1", "4294967296",
                                 "99999999999999999999999", "\u0663",
                                 "1" * 11, "1" * 4301, "1" * 5000, "0" * 5000])
def test_parse_id_invalid(raw):
    assert parse_id(raw) is None


# ---------------------------------------------------------------------------
# list_vendors
# ---------------------------------------------------------------------------

def test_list_empty(db):
    assert list_vendors(db, 1, None, None, None) == {
        "items": [], "page": 1, "page_size": 10, "total": 0, "total_pages": 0,
    }


def test_list_pages(db):
    for n in range(1, 26):
        add_vendor(db, n)
    sizes = []
    for page in (1, 2, 3):
        result = list_vendors(db, page, None, None, None)
        assert result["total"] == 25
        assert result["total_pages"] == 3
        assert result["page"] == page
        assert result["page_size"] == PAGE_SIZE == 10
        sizes.append(len(result["items"]))
    assert sizes == [10, 10, 5]
    # Newest first: vendor 25 has the latest created_at.
    assert names(list_vendors(db, 1, None, None, None))[0] == "Vendor 025"
    assert names(list_vendors(db, 3, None, None, None))[-1] == "Vendor 001"


def test_list_page_past_the_end_is_empty(db):
    for n in range(1, 26):
        add_vendor(db, n)
    result = list_vendors(db, 4, None, None, None)
    assert result["items"] == []
    assert result["total"] == 25 and result["total_pages"] == 3 and result["page"] == 4


def test_list_huge_page_is_empty_not_an_error(db):
    add_vendor(db, 1)
    # OFFSET would overflow MySQL's BIGINT; list_vendors must not even try.
    result = list_vendors(db, 10**30, None, None, None)
    assert result["items"] == [] and result["total"] == 1


def test_list_exactly_ten_is_one_page(db):
    for n in range(1, 11):
        add_vendor(db, n)
    assert list_vendors(db, 1, None, None, None)["total_pages"] == 1


def test_list_same_second_ordered_by_id_desc(db):
    same = datetime(2026, 12, 20, 9, 0, 0)
    first = add_vendor(db, 1, created_at=same)
    second = add_vendor(db, 2, created_at=same)
    older_but_newer_id = add_vendor(db, 3, created_at=datetime(2026, 12, 19))
    ids = [v["id"] for v in list_vendors(db, 1, None, None, None)["items"]]
    assert ids == [second, first, older_but_newer_id]


def test_list_excludes_deleted(db):
    add_vendor(db, 1)
    add_vendor(db, 2, deleted=True)
    result = list_vendors(db, 1, None, None, None)
    assert names(result) == ["Vendor 001"]
    assert result["total"] == 1


def test_list_items_fields(db):
    vid = add_vendor(db, 1)
    add_document(db, vid, "x.pdf")
    item = list_vendors(db, 1, None, None, None)["items"][0]
    assert set(item) == {
        "id", "name", "email", "phone", "pan_number", "gst_number", "category",
        "address", "city", "pincode", "status", "created_at", "updated_at",
    }
    assert item["created_at"] == "2026-12-01T00:01:00"


def test_search_part_of_name_case_insensitive(db):
    add_vendor(db, 1, name="Acme Traders")
    add_vendor(db, 2, name="Bharat Logistics")
    assert names(list_vendors(db, 1, "acme", None, None)) == ["Acme Traders"]
    assert names(list_vendors(db, 1, "TRAD", None, None)) == ["Acme Traders"]


def test_search_part_of_email(db):
    add_vendor(db, 1, name="One", email="sales@acme.example")
    add_vendor(db, 2, name="Two", email="info@bharat.example")
    assert names(list_vendors(db, 1, "BHARAT.EX", None, None)) == ["Two"]


def test_search_matches_name_or_email(db):
    add_vendor(db, 1, name="Acme", email="a@one.example")
    add_vendor(db, 2, name="Other", email="acme@two.example")
    add_vendor(db, 3, name="None", email="n@three.example")
    result = list_vendors(db, 1, "acme", None, None)
    assert sorted(names(result)) == ["Acme", "Other"]
    assert result["total"] == 2


def test_search_wildcards_match_literally(db):
    add_vendor(db, 1, name="100% Cotton")
    add_vendor(db, 2, name="1000 Cotton")
    add_vendor(db, 3, name="a_b Corp")
    add_vendor(db, 4, name="axb Corp")
    add_vendor(db, 5, name="Back\\slash Ltd")
    add_vendor(db, 6, name="Backslash Ltd")
    assert names(list_vendors(db, 1, "0%", None, None)) == ["100% Cotton"]
    assert names(list_vendors(db, 1, "%", None, None)) == ["100% Cotton"]
    assert names(list_vendors(db, 1, "a_b", None, None)) == ["a_b Corp"]
    assert names(list_vendors(db, 1, "_", None, None)) == ["a_b Corp"]
    assert names(list_vendors(db, 1, "k\\s", None, None)) == ["Back\\slash Ltd"]


def test_search_excludes_deleted(db):
    add_vendor(db, 1, name="Acme Live")
    add_vendor(db, 2, name="Acme Gone", deleted=True)
    assert names(list_vendors(db, 1, "acme", None, None)) == ["Acme Live"]


def test_filters_category_and_status(db):
    add_vendor(db, 1, name="Alpha", category="IT", status="Active")
    add_vendor(db, 2, name="Bravo", category="IT", status="Inactive")
    add_vendor(db, 3, name="Charlie", category="Services", status="Active")
    assert sorted(names(list_vendors(db, 1, None, "IT", None))) == ["Alpha", "Bravo"]
    assert sorted(names(list_vendors(db, 1, None, None, "Active"))) == ["Alpha", "Charlie"]
    assert names(list_vendors(db, 1, None, "IT", "Inactive")) == ["Bravo"]
    assert list_vendors(db, 1, None, "Logistics", None)["total"] == 0


def test_filters_combined_with_search(db):
    add_vendor(db, 1, name="Acme IT", category="IT")
    add_vendor(db, 2, name="Acme Services", category="Services")
    add_vendor(db, 3, name="Other IT", category="IT")
    result = list_vendors(db, 1, "acme", "IT", "Active")
    assert names(result) == ["Acme IT"]
    assert result["total"] == 1


def test_list_total_counts_filtered_rows(db):
    for n in range(1, 13):
        add_vendor(db, n, category="IT" if n <= 11 else "Services")
    result = list_vendors(db, 2, None, "IT", None)
    assert result["total"] == 11 and result["total_pages"] == 2
    assert len(result["items"]) == 1


# ---------------------------------------------------------------------------
# find_document_file
# ---------------------------------------------------------------------------

def test_find_document_file_ok(db, upload_dir):
    vid = add_vendor(db, 1)
    (upload_dir / f"{vid}_PAN_CARD_20261222103015.pdf").write_bytes(PDF)
    doc_id = add_document(db, vid, f"{vid}_PAN_CARD_20261222103015.pdf")
    found = find_document_file(db, upload_dir, doc_id)
    assert found is not None
    path, media_type, filename = found
    assert path == (upload_dir / filename).resolve()
    assert media_type == "application/pdf"
    assert filename == f"{vid}_PAN_CARD_20261222103015.pdf"


@pytest.mark.parametrize("ext,media_type", [
    ("pdf", "application/pdf"), ("png", "image/png"), ("jpg", "image/jpeg"),
    ("PDF", "application/pdf"),
])
def test_find_document_file_media_types(db, upload_dir, ext, media_type):
    vid = add_vendor(db, 1)
    (upload_dir / f"f.{ext}").write_bytes(b"x")
    doc_id = add_document(db, vid, f"f.{ext}")
    assert find_document_file(db, upload_dir, doc_id)[1] == media_type


def test_find_document_file_unknown_extension(db, upload_dir):
    vid = add_vendor(db, 1)
    (upload_dir / "f.html").write_bytes(b"<script></script>")
    doc_id = add_document(db, vid, "f.html")
    assert find_document_file(db, upload_dir, doc_id) is None


def test_find_document_file_missing_id(db, upload_dir):
    assert find_document_file(db, upload_dir, 999999) is None


def test_find_document_file_deleted_vendor(db, upload_dir):
    vid = add_vendor(db, 1, deleted=True)
    (upload_dir / "f.pdf").write_bytes(PDF)
    doc_id = add_document(db, vid, "f.pdf")
    assert find_document_file(db, upload_dir, doc_id) is None


def test_find_document_file_missing_on_disk(db, upload_dir):
    vid = add_vendor(db, 1)
    doc_id = add_document(db, vid, "gone.pdf")
    assert find_document_file(db, upload_dir, doc_id) is None


def test_find_document_file_is_a_folder(db, upload_dir):
    vid = add_vendor(db, 1)
    (upload_dir / "sub.pdf").mkdir()
    doc_id = add_document(db, vid, "sub.pdf")
    assert find_document_file(db, upload_dir, doc_id) is None


@pytest.mark.parametrize("bad", ["../secret.pdf", "..\\secret.pdf", "a/../../secret.pdf"])
def test_find_document_file_path_escape(db, upload_dir, bad):
    # A real file outside the uploads folder that a bad row points at.
    (upload_dir.parent / "secret.pdf").write_bytes(PDF)
    vid = add_vendor(db, 1)
    doc_id = add_document(db, vid, bad)
    assert find_document_file(db, upload_dir, doc_id) is None

