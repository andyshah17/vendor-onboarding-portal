"""Tests for the CSV export (T8a):

    export_vendors_csv() in app/vendors.py   the CSV text itself
    guard_formula()      in app/vendors.py   the CSV-injection guard
    GET /vendors/export  in app/main.py      status, headers, 422s

The export must filter exactly like the list (GET /vendors), so several
tests compare the two directly.
"""

from __future__ import annotations

import csv
import io
from datetime import datetime

import pytest

from app.vendors import export_vendors_csv, guard_formula, list_vendors
from tests.test_api_vendors import client  # noqa: F401  (client is a fixture)
from tests.test_vendors_read import add_vendor

HEADER = [
    "ID", "Name", "Email", "Phone", "PAN number", "GST number", "Category",
    "Address", "City", "Pincode", "Status", "Created at", "Updated at",
]
BOM = "\ufeff"


def add_full_vendor(db, n: int, **values) -> int:
    """Insert a vendor where every text column can be set (add_vendor
    fixes address, city and GST). Goes straight to the DB, so values that
    validation would reject (e.g. a name starting with "=") can be stored
    to test the formula guard."""
    row = {
        "name": f"Vendor {n:03d}",
        "email": f"v{n:03d}@example.com",
        "phone": "9876543210",
        "pan_number": f"ABCDE{n:04d}F",
        "gst_number": None,
        "category": "IT",
        "address": "Addr",
        "city": "City",
        "pincode": "411001",
        "status": "Active",
        "created_at": datetime(2026, 12, 1, 0, n),
    }
    row.update(values)
    columns = ", ".join(row)
    marks = ", ".join(["%s"] * len(row))
    with db.cursor() as cur:
        cur.execute(f"INSERT INTO vendors ({columns}) VALUES ({marks})", list(row.values()))
        return cur.lastrowid


def parse(text: str) -> list[list[str]]:
    """CSV text (with its BOM) -> list of rows, header included."""
    assert text.startswith(BOM)
    return list(csv.reader(io.StringIO(text[len(BOM):])))


def export_rows(make_conn, search=None, category=None, status=None) -> list[list[str]]:
    """Data rows (no header) from export_vendors_csv on a fresh connection."""
    return parse(export_vendors_csv(make_conn(), search, category, status))[1:]


def by_column(rows: list[list[str]], name: str) -> list[str]:
    index = HEADER.index(name)
    return [row[index] for row in rows]


# ---------------------------------------------------------------------------
# guard_formula (no database)
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("value", ["=1+1", "+91 thing", "-5", "@SUM(A1)", "\tx", "\rx"])
def test_guard_formula_prefixes_risky_first_character(value):
    assert guard_formula(value) == "'" + value


@pytest.mark.parametrize("value", ["Café Ltd", "9876543210", "a=b", "x-y", "", "Mumbai"])
def test_guard_formula_leaves_ordinary_text_unchanged(value):
    assert guard_formula(value) == value


def test_guard_formula_leaves_non_text_unchanged():
    assert guard_formula(42) == 42
    assert guard_formula(None) is None


# ---------------------------------------------------------------------------
# export_vendors_csv (database)
# ---------------------------------------------------------------------------

def test_export_starts_with_bom_and_header_in_order(db, make_conn):
    text = export_vendors_csv(make_conn(), None, None, None)
    assert text.startswith(BOM)
    assert parse(text)[0] == HEADER


def test_export_with_no_matches_is_only_the_header(db, make_conn):
    add_vendor(db, 1)
    rows = parse(export_vendors_csv(make_conn(), "no such vendor", None, None))
    assert rows == [HEADER]


def test_export_row_has_every_column_in_header_order(db, make_conn):
    vid = add_full_vendor(
        db, 1, name="Acme", email="a@acme.example", gst_number="27ABCDE0001F1Z5",
        category="Services", address="12 MG Road", city="Pune", status="Inactive",
        created_at=datetime(2026, 12, 20, 9, 30, 15),
    )
    [row] = export_rows(make_conn)
    assert row[:12] == [
        str(vid), "Acme", "a@acme.example", "9876543210", "ABCDE0001F",
        "27ABCDE0001F1Z5", "Services", "12 MG Road", "Pune", "411001", "Inactive",
        "2026-12-20T09:30:15",
    ]
    # updated_at is set by MySQL; it must be the same ISO text as the API.
    assert datetime.fromisoformat(row[12])


def test_export_has_all_matches_without_paging_newest_first(db, make_conn):
    ids = [add_vendor(db, n) for n in range(1, 26)]
    assert by_column(export_rows(make_conn), "ID") == [str(i) for i in reversed(ids)]


def test_export_ties_on_created_at_are_ordered_by_id(db, make_conn):
    same = datetime(2026, 12, 20, 9, 0, 0)
    a = add_vendor(db, 1, created_at=same)
    b = add_vendor(db, 2, created_at=same)
    c = add_vendor(db, 3, created_at=datetime(2026, 12, 21))
    assert by_column(export_rows(make_conn), "ID") == [str(c), str(b), str(a)]


def test_export_leaves_out_deleted_vendors(db, make_conn):
    add_vendor(db, 1)
    add_vendor(db, 2, deleted=True)
    assert by_column(export_rows(make_conn), "Name") == ["Vendor 001"]


def test_export_filters_match_the_list(db, make_conn):
    add_vendor(db, 1, name="Acme IT", email="it@acme.example", category="IT")
    add_vendor(db, 2, name="Acme Services", email="svc@acme.example", category="Services",
               status="Inactive")
    add_vendor(db, 3, name="100% Cotton", email="c@cotton.example", category="Manufacturing")
    add_vendor(db, 4, name="Old Acme", deleted=True)

    for search, category, status in [
        ("Acme", None, None),
        ("cotton.ex", None, None),
        ("%", None, None),
        ("_", None, None),
        (None, "Services", None),
        (None, None, "Inactive"),
        ("acme", "IT", "Active"),
        (None, None, None),
    ]:
        listed = list_vendors(make_conn(), 1, search, category, status)
        exported = export_rows(make_conn, search, category, status)
        assert by_column(exported, "ID") == [str(v["id"]) for v in listed["items"]], search


def test_export_search_ignores_accents(db, make_conn):
    add_vendor(db, 1, name="Café Ltd")
    add_vendor(db, 2, name="Tea House")
    assert by_column(export_rows(make_conn, "cafe"), "Name") == ["Café Ltd"]


def test_export_guards_formula_cells(db, make_conn):
    add_full_vendor(db, 1, name="=HYPERLINK(\"x\")", address="+1 Road", city="-City")
    add_full_vendor(db, 2, name="@SUM(A1)")
    rows = export_rows(make_conn)
    assert by_column(rows, "Name") == ["'@SUM(A1)", "'=HYPERLINK(\"x\")"]
    assert by_column(rows, "Address")[1] == "'+1 Road"
    assert by_column(rows, "City")[1] == "'-City"


def test_export_keeps_ordinary_values_and_empty_gst(db, make_conn):
    add_full_vendor(db, 1, name="Café Ltd", gst_number=None)
    [row] = export_rows(make_conn)
    assert by_column([row], "Name") == ["Café Ltd"]
    assert by_column([row], "Phone") == ["9876543210"]
    assert by_column([row], "GST number") == [""]


def test_export_commas_quotes_and_new_lines_survive_csv_reader(db, make_conn):
    address = 'Unit 4, "Blue" Tower\nSecond line'
    add_full_vendor(db, 1, name='Smith, "Jones" & Co', address=address)
    [row] = export_rows(make_conn)
    assert by_column([row], "Name") == ['Smith, "Jones" & Co']
    assert by_column([row], "Address") == [address]


def test_export_does_not_change_list_results(db, make_conn):
    for n in range(1, 13):
        add_vendor(db, n)
    before = list_vendors(make_conn(), 2, None, None, None)
    export_vendors_csv(make_conn(), None, None, None)
    assert list_vendors(make_conn(), 2, None, None, None) == before
    assert before["total"] == 12 and len(before["items"]) == 2


# ---------------------------------------------------------------------------
# GET /vendors/export
# ---------------------------------------------------------------------------

def test_export_route_is_a_csv_attachment(client, db):
    add_vendor(db, 1)
    resp = client.get("/vendors/export")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "text/csv; charset=utf-8"
    assert resp.headers["content-disposition"] == 'attachment; filename="vendors.csv"'
    rows = parse(resp.content.decode("utf-8"))
    assert rows[0] == HEADER
    assert by_column(rows[1:], "Name") == ["Vendor 001"]


def test_export_route_applies_filters_case_insensitively(client, db):
    add_vendor(db, 1, name="Acme IT", category="IT")
    add_vendor(db, 2, name="Acme Services", category="Services", status="Inactive")
    resp = client.get("/vendors/export",
                      params={"search": " ACME ", "category": "services", "status": "inactive"})
    assert by_column(parse(resp.content.decode("utf-8"))[1:], "Name") == ["Acme Services"]


def test_export_route_ignores_a_page_parameter(client, db):
    for n in range(1, 13):
        add_vendor(db, n)
    for page in ("2", "abc", "0"):
        resp = client.get("/vendors/export", params={"page": page})
        assert resp.status_code == 200
        assert len(parse(resp.content.decode("utf-8"))) == 1 + 12


@pytest.mark.parametrize("query,field", [
    ({"category": "Food"}, "category"),
    ({"status": "Deleted"}, "status"),
    ({"search": "x" * 101}, "search"),
])
def test_export_route_bad_params_give_the_same_422_as_the_list(client, query, field):
    resp = client.get("/vendors/export", params=query)
    assert resp.status_code == 422
    assert set(resp.json()["errors"]) == {field}
    assert resp.json() == client.get("/vendors", params=query).json()


def test_export_route_never_exposes_internal_fields(client, db):
    add_vendor(db, 1)
    add_vendor(db, 2, deleted=True)
    text = client.get("/vendors/export").content.decode("utf-8").lower()
    for hidden in ("file_path", "is_deleted", "deleted_at", "deleted at", "file path"):
        assert hidden not in text


def test_vendor_detail_route_still_works_next_to_export(client, db):
    vid = add_vendor(db, 1)
    resp = client.get(f"/vendors/{vid}")
    assert resp.status_code == 200
    assert resp.json()["id"] == vid
    assert client.get("/vendors/exports").status_code == 404
