"""QA round 2 for T4: boundaries of the long-number fix (commit 8082d45).

    parse_id: leading zeros stripped, at most 10 significant digits,
              1 .. 4294967295, int() never sees more than 10 digits.
    page:     ASCII digits, 1 to 100 significant digits (PAGE_MAX_DIGITS),
              any number of leading zeros, all zeros is an error.

Every request must answer 200/404/422 with our JSON shapes, never a 500,
and a read must never change a vendors or documents row.
"""

from __future__ import annotations

import pytest

from app.vendors import PAGE_MAX_DIGITS, parse_id, validate_list_params
from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_read_qa import (
    NOT_FOUND_DOC,
    NOT_FOUND_VENDOR,
    PAGE_ERROR,
    api,  # noqa: F401  (fixture)
    snapshot,
)
from tests.test_vendors import PDF
from tests.test_vendors_read import add_document, add_vendor

MAX_ID = 4294967295
ZEROS = "0" * 5000


def test_page_max_digits_is_100():
    assert PAGE_MAX_DIGITS == 100


# ===========================================================================
# validate_list_params - page digit boundaries (plain Python)
# ===========================================================================

@pytest.mark.parametrize("page,expected", [
    ("9" * 100, int("9" * 100)),                 # exactly 100 significant digits
    ("1" + "0" * 99, 10 ** 99),                  # smallest 100-digit number
    ("0" * 5000 + "9" * 100, int("9" * 100)),   # 100 digits + thousands of zeros
    (ZEROS + "1", 1),
    ("0" * 10000 + "7", 7),
])
def test_params_page_accepted_at_limit(page, expected):
    clean, errors = validate_list_params({"page": page})
    assert errors == {}
    assert clean["page"] == expected


@pytest.mark.parametrize("page", [
    "1" + "0" * 100,                 # 101 significant digits
    "9" * 101,
    "0" * 5000 + "1" * 101,
    ZEROS,                           # all zeros = page 0
    "0" * 10000,
    "1" * 4301,
    "1" * 10000,
    ZEROS + "1 ",                    # trailing space after the zeros
    ZEROS + "\u0661",                # Arabic-Indic one after ASCII zeros
])
def test_params_page_rejected_over_limit(page):
    clean, errors = validate_list_params({"page": page})
    assert errors == {"page": PAGE_ERROR}


# ===========================================================================
# GET /vendors - page digit boundaries over HTTP
# ===========================================================================

@pytest.mark.parametrize("page,expected", [
    ("9" * 100, int("9" * 100)),
    ("1" + "0" * 99, 10 ** 99),
    ("0" * 5000 + "9" * 100, int("9" * 100)),
])
def test_list_page_100_digits_is_empty_page(api, db, page, expected):
    add_vendor(db, 1)
    before = snapshot(db)
    resp = api.get("/vendors", params={"page": page})
    assert resp.status_code == 200, resp.status_code
    body = resp.json()
    assert body["items"] == []
    assert body["page"] == expected
    assert body["total"] == 1 and body["total_pages"] == 1
    assert snapshot(db) == before


@pytest.mark.parametrize("page", [
    "1" + "0" * 100, "9" * 101, "0" * 5000 + "1" * 101,
    ZEROS, "0" * 10000, "1" * 4301, "1" * 10000,
])
def test_list_page_over_limit_is_422(api, db, page):
    add_vendor(db, 1)
    before = snapshot(db)
    resp = api.get("/vendors", params={"page": page})
    assert resp.status_code == 422, resp.status_code
    assert resp.json() == {"errors": {"page": PAGE_ERROR}}
    assert snapshot(db) == before


def test_list_page_zeros_then_one_is_first_page(api, db):
    for n in range(1, 12):
        add_vendor(db, n)
    resp = api.get("/vendors", params={"page": ZEROS + "1"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["page"] == 1
    assert len(body["items"]) == 10
    assert body["total"] == 11


def test_list_page_zeros_then_two_is_second_page(api, db):
    for n in range(1, 12):
        add_vendor(db, n)
    body = api.get("/vendors", params={"page": ZEROS + "2"}).json()
    assert body["page"] == 2
    assert len(body["items"]) == 1


def test_list_page_error_does_not_hide_other_errors(api):
    resp = api.get("/vendors", params={"page": "1" * 10000, "search": "a" * 101,
                                       "status": "nope"})
    assert resp.status_code == 422
    errors = resp.json()["errors"]
    assert errors["page"] == PAGE_ERROR
    assert set(errors) == {"page", "search", "status"}


# ===========================================================================
# parse_id - digit boundaries (plain Python)
# ===========================================================================

@pytest.mark.parametrize("raw,expected", [
    ("1", 1),
    ("9999999999"[:10], None),                    # 10 digits but > max
    ("1000000000", 1000000000),                   # smallest 10-digit id
    (str(MAX_ID), MAX_ID),
    (str(MAX_ID + 1), None),
    ("0" + str(MAX_ID), MAX_ID),
    (ZEROS + str(MAX_ID), MAX_ID),
    (ZEROS + str(MAX_ID + 1), None),
    ("10000000000", None),                        # 11 significant digits
    ("0" * 5000 + "10000000000", None),
    (ZEROS + "1", 1),
    ("0" * 10000 + "42", 42),
    (ZEROS, None),
    ("0", None),
    ("1" * 4301, None),
    ("1" * 10000, None),
    (ZEROS + " 1", None),
    (ZEROS + "\u0661", None),
    ("", None),
])
def test_parse_id_boundaries(raw, expected):
    assert parse_id(raw) == expected


# ===========================================================================
# GET /vendors/{id} - digit boundaries over HTTP
# ===========================================================================

@pytest.mark.parametrize("raw", [
    "10000000000", "0" * 5000 + "10000000000", str(MAX_ID + 1), ZEROS + str(MAX_ID + 1),
    ZEROS, "0" * 10000, "1" * 4301, "1" * 10000, "9" * 4300,
])
def test_detail_long_or_over_max_id_is_404(api, db, raw):
    add_vendor(db, 1)
    before = snapshot(db)
    resp = api.get(f"/vendors/{raw}")
    assert resp.status_code == 404, resp.status_code
    assert resp.json() == NOT_FOUND_VENDOR
    assert snapshot(db) == before


def test_detail_zeros_then_real_id_finds_vendor(api, db):
    vid = add_vendor(db, 1)
    before = snapshot(db)
    resp = api.get(f"/vendors/{ZEROS}{vid}")
    assert resp.status_code == 200, resp.status_code
    assert resp.json()["id"] == vid
    assert snapshot(db) == before


def test_detail_zeros_then_one_finds_vendor_1_or_404(api, db):
    vid = add_vendor(db, 1)
    resp = api.get(f"/vendors/{ZEROS}1")
    if vid == 1:
        assert resp.status_code == 200 and resp.json()["id"] == 1
    else:
        assert resp.status_code == 404
        assert resp.json() == NOT_FOUND_VENDOR


def test_detail_ten_digit_id_under_max_is_plain_404(api, db):
    add_vendor(db, 1)
    resp = api.get("/vendors/1000000000")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR


@pytest.fixture
def max_id_vendor(db):
    """A live vendor whose id is exactly INT UNSIGNED max.

    Afterwards the row is removed and AUTO_INCREMENT reset, so later tests
    in the session can still insert (test database only).
    """
    with db.cursor() as cur:
        cur.execute(
            "INSERT INTO vendors (id, name, email, phone, pan_number, category, address,"
            " city, pincode, status) VALUES (%s, 'Max Id', 'max@example.com', '9876543210',"
            " 'MAXID1234F', 'IT', 'Addr', 'City', '411001', 'Active')",
            (MAX_ID,),
        )
    try:
        yield MAX_ID
    finally:
        with db.cursor() as cur:
            cur.execute("DELETE FROM documents WHERE vendor_id = %s", (MAX_ID,))
            cur.execute("DELETE FROM vendors WHERE id = %s", (MAX_ID,))
            cur.execute("ALTER TABLE vendors AUTO_INCREMENT = 1")


def test_detail_exact_max_id_is_found(api, db, max_id_vendor):
    for raw in (str(MAX_ID), "0" + str(MAX_ID), ZEROS + str(MAX_ID)):
        resp = api.get(f"/vendors/{raw}")
        assert resp.status_code == 200, (len(raw), resp.status_code)
        assert resp.json()["id"] == MAX_ID


def test_detail_one_over_max_id_is_404_even_with_max_row(api, db, max_id_vendor):
    resp = api.get(f"/vendors/{MAX_ID + 1}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR


# ===========================================================================
# GET /documents/{id} - digit boundaries over HTTP
# ===========================================================================

@pytest.mark.parametrize("raw", [
    "10000000000", "0" * 5000 + "10000000000", str(MAX_ID), str(MAX_ID + 1),
    ZEROS + str(MAX_ID + 1), ZEROS, "0" * 10000, "1" * 4301, "1" * 10000, "9" * 4300,
])
def test_document_long_or_over_max_id_is_404(api, db, upload_dir, raw):
    vid = add_vendor(db, 1)
    (upload_dir / "f.pdf").write_bytes(PDF)
    add_document(db, vid, "f.pdf")
    before = snapshot(db)
    resp = api.get(f"/documents/{raw}")
    assert resp.status_code == 404, resp.status_code
    assert resp.json() == NOT_FOUND_DOC
    assert snapshot(db) == before
    assert (upload_dir / "f.pdf").read_bytes() == PDF


def test_document_zeros_then_real_id_serves_file(api, client, db):  # noqa: F811
    doc_id = post(client, pan_card=pdf()).json()["documents"][0]["id"]
    before = snapshot(db)
    resp = api.get(f"/documents/{ZEROS}{doc_id}")
    assert resp.status_code == 200, resp.status_code
    assert resp.content == PDF
    assert resp.headers["content-type"].startswith("application/pdf")
    resp = api.get(f"/documents/{ZEROS}{doc_id}", params={"download": "1"})
    assert resp.status_code == 200
    assert resp.headers["content-disposition"].startswith("attachment")
    assert snapshot(db) == before


def test_document_zeros_then_id_of_deleted_vendor_is_404(api, client, db):  # noqa: F811
    body = post(client, pan_card=pdf()).json()
    doc_id = body["documents"][0]["id"]
    with db.cursor() as cur:
        cur.execute("UPDATE vendors SET is_deleted = TRUE, deleted_at = NOW() WHERE id = %s",
                    (body["id"],))
    resp = api.get(f"/documents/{ZEROS}{doc_id}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC
