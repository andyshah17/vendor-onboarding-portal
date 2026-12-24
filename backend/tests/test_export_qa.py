"""QA tests for T8a: GET /vendors/export (the CSV download).

What is checked here, on top of the developer's tests/test_export.py:
    * vendors created through the real API (POST /vendors) come back in
      the CSV exactly as GET /vendors/{id} shows them (formula guard aside)
    * the formula guard on every text column, including values that get
      past validation (a name starting with "=", an email starting with
      "+" or "-", HTML stripped down to a formula)
    * the search boundaries (100 / 101 characters), wildcards, accents,
      repeated parameters, blank parameters
    * large exports (250 vendors, no paging) and odd URLs
      (/vendors/export/, /vendors/EXPORT, ?page=abc)
"""

from __future__ import annotations

import csv
import io
from datetime import datetime

import pytest

from app.vendors import SEARCH_MAX_LENGTH
from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_vendors import valid_data
from tests.test_vendors_read import add_vendor

HEADER = [
    "ID", "Name", "Email", "Phone", "PAN number", "GST number", "Category",
    "Address", "City", "Pincode", "Status", "Created at", "Updated at",
]
# CSV header -> key in the API's JSON, to compare a CSV row with GET /vendors/{id}.
JSON_KEYS = [
    "id", "name", "email", "phone", "pan_number", "gst_number", "category",
    "address", "city", "pincode", "status", "created_at", "updated_at",
]
BOM = "\ufeff"


def export(client, **params) -> list[list[str]]:
    """GET /vendors/export, check it is a 200 CSV, return all rows (header first)."""
    resp = client.get("/vendors/export", params=params)
    assert resp.status_code == 200, resp.text
    text = resp.content.decode("utf-8")
    assert text.startswith(BOM)
    # newline="" is what the csv module asks for, so a new line inside a
    # quoted cell stays part of that cell.
    return list(csv.reader(io.StringIO(text[len(BOM):], newline="")))


def column(rows: list[list[str]], name: str) -> list[str]:
    """One column of the data rows (header row skipped)."""
    index = HEADER.index(name)
    return [row[index] for row in rows[1:]]


def create(client, **changes) -> int:
    """Create a vendor through POST /vendors (with a PAN card, and a GST
    certificate when a GST number is given), return its id."""
    files = {"pan_card": pdf()}
    if changes.get("gst_number"):
        files["gst_certificate"] = pdf("gst.pdf")
    resp = post(client, valid_data(**changes), **files)
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def as_csv_text(value) -> str:
    """How a JSON value from the API should look as a CSV cell."""
    if value is None:
        return ""
    return str(value)


# ---------------------------------------------------------------------------
# Round trip: what the API saved == what the CSV says
# ---------------------------------------------------------------------------

def test_export_row_matches_the_detail_json_for_an_api_created_vendor(client, db):
    vid = create(
        client,
        name="Café Ünïcode & Söhne, \"Ltd\"",
        email="Mixed.Case@Example.com",
        gst_number="27abcde1234f1z5",
        category="SERVICES",
        status="inactive",
        address="Flat 4, \"Sai\" Niwas; ८ Road",
        city="Pune, MH",
    )
    detail = client.get(f"/vendors/{vid}").json()
    [_, row] = export(client)
    assert row == [as_csv_text(detail[key]) for key in JSON_KEYS]


def test_export_null_gst_is_an_empty_cell_not_the_word_none(client, db):
    create(client, gst_number="")
    rows = export(client)
    assert column(rows, "GST number") == [""]
    assert "None" not in rows[1]


def test_export_very_long_address_and_name_survive_whole(client, db):
    name = "N" * 100
    address = "A, " * 85  # 255 characters, the column's size
    create(client, name=name, address=address.strip())
    rows = export(client)
    assert column(rows, "Name") == [name]
    assert column(rows, "Address") == [address.strip()]


# ---------------------------------------------------------------------------
# Formula guard on values that get through validation
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("name", ["=1+1", "+cmd", "-2+3", "@SUM(A1)"])
def test_export_guards_a_risky_name_saved_through_the_api(client, db, name):
    create(client, name=name)
    assert column(export(client), "Name") == ["'" + name]


def test_export_guards_a_formula_left_after_html_is_stripped(client, db):
    # Sanitize removes the tag and the spaces, leaving "=HYPERLINK(...)".
    create(client, name=' <b></b> =HYPERLINK("http://x","y")')
    assert column(export(client), "Name") == ["'=HYPERLINK(\"http://x\",\"y\")"]


@pytest.mark.parametrize("email", ["+tag@example.com", "-dash@example.com"])
def test_export_guards_an_email_starting_with_plus_or_minus(client, db, email):
    # EMAIL_RE allows "+" and "-" at the start of the local part.
    create(client, email=email)
    assert column(export(client), "Email") == ["'" + email]


@pytest.mark.parametrize("field,value", [
    ("address", "=cmd|' /C calc'!A0"),
    ("city", "@city"),
    ("address", "-5 Ring Road"),
])
def test_export_guards_address_and_city(client, db, field, value):
    create(client, **{field: value})
    header = "Address" if field == "address" else "City"
    assert column(export(client), header) == ["'" + value]


def test_export_does_not_guard_a_formula_sign_inside_a_value(client, db):
    create(client, name="A=B Traders", address="Plot 5-6, +Road")
    rows = export(client)
    assert column(rows, "Name") == ["A=B Traders"]
    assert column(rows, "Address") == ["Plot 5-6, +Road"]


def test_export_does_not_guard_ids_phones_or_dates(client, db):
    vid = create(client)
    [_, row] = export(client)
    assert row[0] == str(vid)
    assert row[3] == "9876543210"
    assert not row[11].startswith("'") and not row[12].startswith("'")


# ---------------------------------------------------------------------------
# Search and filter parameters
# ---------------------------------------------------------------------------

def test_export_search_of_exactly_100_characters_is_accepted(client, db):
    assert SEARCH_MAX_LENGTH == 100
    long_name = "x" * 100
    add_vendor(db, 1, name=long_name)
    assert column(export(client, search=long_name), "Name") == [long_name]


def test_export_search_of_101_characters_is_a_422(client, db):
    resp = client.get("/vendors/export", params={"search": "x" * 101})
    assert resp.status_code == 422
    assert set(resp.json()["errors"]) == {"search"}


def test_export_search_with_spaces_around_100_characters_is_accepted(client, db):
    # Trimmed first, then measured: 100 characters plus spaces is fine.
    add_vendor(db, 1, name="y" * 100)
    assert column(export(client, search="  " + "y" * 100 + "  "), "Name") == ["y" * 100]


@pytest.mark.parametrize("search,expected", [
    ("%", ["100% Cotton"]),
    ("_", ["Under_Score"]),
    ("\\", ["Back\\Slash"]),
    ("CAFE", ["Café Ltd"]),
])
def test_export_search_wildcards_are_literal_and_accents_ignored(client, db, search, expected):
    add_vendor(db, 1, name="100% Cotton")
    add_vendor(db, 2, name="Under_Score")
    add_vendor(db, 3, name="Back\\Slash")
    add_vendor(db, 4, name="Café Ltd")
    assert column(export(client, search=search), "Name") == expected


def test_export_blank_parameters_mean_no_filter(client, db):
    add_vendor(db, 1)
    add_vendor(db, 2, status="Inactive")
    rows = export(client, search="   ", category="", status=" ")
    assert len(rows) == 3


def test_export_repeated_parameters_behave_like_the_list(client, db):
    add_vendor(db, 1, category="IT")
    add_vendor(db, 2, category="Services")
    query = "category=IT&category=Services"
    listed = [str(v["id"]) for v in client.get(f"/vendors?{query}").json()["items"]]
    resp = client.get(f"/vendors/export?{query}")
    assert resp.status_code == 200
    rows = list(csv.reader(io.StringIO(resp.content.decode("utf-8")[len(BOM):])))
    assert column(rows, "ID") == listed


def test_export_search_finds_by_email_too(client, db):
    add_vendor(db, 1, name="Plain Name", email="unique-mail@acme.example")
    add_vendor(db, 2)
    assert column(export(client, search="UNIQUE-MAIL"), "Name") == ["Plain Name"]


# ---------------------------------------------------------------------------
# Size, order and deleted vendors
# ---------------------------------------------------------------------------

def test_export_has_all_250_vendors_in_list_order(client, db):
    for n in range(1, 251):
        add_vendor(db, n)
    add_vendor(db, 251, deleted=True)
    rows = export(client)
    assert len(rows) == 1 + 250

    listed = []
    for page in range(1, 26):
        listed += [str(v["id"]) for v in client.get("/vendors", params={"page": page}).json()["items"]]
    assert column(rows, "ID") == listed


def test_export_same_second_vendors_newest_id_first(client, db):
    same = datetime(2026, 12, 24, 10, 0, 0)
    ids = [add_vendor(db, n, created_at=same) for n in range(1, 6)]
    assert column(export(client), "ID") == [str(i) for i in reversed(ids)]


def test_export_after_a_soft_delete_leaves_the_vendor_out(client, db):
    keep = create(client, email="keep@example.com", pan_number="KEEPP1234K")
    gone = create(client, email="gone@example.com", pan_number="GONEE1234G")
    assert client.delete(f"/vendors/{gone}").status_code == 204
    assert column(export(client), "ID") == [str(keep)]


def test_export_with_no_vendors_at_all_is_only_the_header(client, db):
    assert export(client) == [HEADER]


def test_export_reflects_an_edit(client, db):
    vid = create(client)
    data = valid_data(name="Renamed Traders")
    resp = client.put(f"/vendors/{vid}", data=data)
    assert resp.status_code == 200, resp.text
    assert column(export(client), "Name") == ["Renamed Traders"]


# ---------------------------------------------------------------------------
# Odd URLs and neighbouring routes
# ---------------------------------------------------------------------------

def test_export_page_parameter_of_any_kind_is_ignored(client, db):
    add_vendor(db, 1)
    for page in ("abc", "-1", "", "9" * 5000):
        resp = client.get("/vendors/export", params={"page": page})
        assert resp.status_code == 200, page


def test_export_uppercase_path_is_not_the_export(client, db):
    resp = client.get("/vendors/EXPORT")
    assert resp.status_code == 404
    assert resp.json() == {"error": "Vendor not found."}


def test_export_trailing_slash_never_crashes(client, db):
    add_vendor(db, 1)
    resp = client.get("/vendors/export/", follow_redirects=False)
    assert resp.status_code in (200, 307, 404)
    if resp.status_code == 307:
        assert resp.headers["location"].endswith("/vendors/export")


def test_export_422_has_the_errors_shape_and_no_csv(client, db):
    resp = client.get("/vendors/export", params={"category": "Food", "status": "Gone"})
    assert resp.status_code == 422
    assert resp.headers["content-type"].startswith("application/json")
    assert set(resp.json()) == {"errors"}
    assert set(resp.json()["errors"]) == {"category", "status"}
    assert "content-disposition" not in resp.headers


def test_list_and_detail_still_answer_after_export(client, db):
    vid = add_vendor(db, 1)
    export(client)
    assert client.get("/vendors").json()["total"] == 1
    assert client.get(f"/vendors/{vid}").json()["id"] == vid


def test_export_only_reads_the_database(client, db):
    add_vendor(db, 1)
    with db.cursor() as cur:
        cur.execute("SELECT * FROM vendors ORDER BY id")
        before = cur.fetchall()
    export(client)
    with db.cursor() as cur:
        cur.execute("SELECT * FROM vendors ORDER BY id")
        assert cur.fetchall() == before
