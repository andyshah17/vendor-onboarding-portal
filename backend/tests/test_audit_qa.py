"""QA tests for the audit log (task T8b).

Written by QA, not by the developer: they try to break what
test_audit.py, test_audit_db.py and test_audit_api.py already cover.

    1. Edits: which changes make a row, and what it says exactly.
    2. Failed changes leave no row (create, edit, delete).
    3. Two edits of the same vendor at the same time.
    4. GET /audit-log: paging edges and what the answer may not contain.
    5. add_audit_log.sql: the drift test really catches a difference,
       and the file really builds the same table in MySQL.
"""

from __future__ import annotations

import re
import threading

import pymysql
import pytest

import app.vendors as vendors
from app.audit import list_audit_log
from app.config import BACKEND_DIR
from app.vendors import create_vendor, soft_delete_vendor, update_vendor
from tests.conftest import schema_statements
from tests.test_api_edit_delete import put
from tests.test_api_read import created
from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_audit import audit_table_definition
from tests.test_audit_db import audit_rows, insert_audit_row, only_update_row, plain_vendor
from tests.test_vendors import NOW, PDF, PNG, insert_vendor_row, valid_data
from tests.test_vendors_edit import (
    DEADLOCK,
    GST,
    LATER,
    edit,
    lock_error_conn,
    make_vendor,
)


def actions(db) -> list[str]:
    return [row["action"] for row in audit_rows(db)]


# ---------------------------------------------------------------------------
# 1. Edits: what makes a row, and what it says
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("same", [
    {"name": "  Acme Traders  "},             # spaces are trimmed
    {"name": "<b>Acme</b> Traders"},          # HTML is stripped
    {"phone": "98765 43210"},                 # no +91, spaces
    {"pan_number": " ABCDE1234F "},           # upper case, spaces
    {"category": "IT"},                       # official spelling already
    {"status": "active"},                     # blank was stored as Active
])
def test_edit_typed_differently_but_stored_the_same_writes_no_row(
        db, make_conn, upload_dir, same):
    v = make_vendor(make_conn, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], **same)
    assert errors == {}
    assert actions(db) == ["CREATE"]


def test_edit_same_gst_number_in_lower_case_writes_no_row(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    vendor, errors = edit(make_conn, upload_dir, v["id"], gst_number=GST.lower())
    assert errors == {}
    assert actions(db) == ["CREATE"]


def test_edit_every_field_at_once_lists_all_ten(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], {"pan_card": PNG, "gst_certificate": PDF},
         name="New Name Ltd", email="new@new.example", phone="9123456789",
         pan_number="ZZZZZ9999Z", gst_number=GST, category="logistics",
         address="1 New Street", city="Mumbai", pincode="400001", status="inactive")
    assert only_update_row(db)["changes"] == {
        "fields": {
            "name": {"old": "Acme Traders", "new": "New Name Ltd"},
            "email": {"old": "accounts@acme.example", "new": "new@new.example"},
            "phone": {"old": "9876543210", "new": "9123456789"},
            "pan_number": {"old": "ABCDE1234F", "new": "ZZZZZ9999Z"},
            "gst_number": {"old": None, "new": GST},
            "category": {"old": "IT", "new": "Logistics"},
            "address": {"old": "12 MG Road", "new": "1 New Street"},
            "city": {"old": "Pune", "new": "Mumbai"},
            "pincode": {"old": "411001", "new": "400001"},
            "status": {"old": "Active", "new": "Inactive"},
        },
        "documents": {"PAN_CARD": "replaced", "GST_CERTIFICATE": "added"},
    }


def test_edit_pan_changed_with_new_card_records_both(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], {"pan_card": PNG}, pan_number="zzzzz9999z")
    assert only_update_row(db)["changes"] == {
        "fields": {"pan_number": {"old": "ABCDE1234F", "new": "ZZZZZ9999Z"}},
        "documents": {"PAN_CARD": "replaced"},
    }


def test_edit_gst_cleared_and_cheque_replaced_in_one_request(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir,
                    {"pan_card": PDF, "gst_certificate": PDF, "cancelled_cheque": PDF},
                    gst_number=GST)
    edit(make_conn, upload_dir, v["id"], {"cancelled_cheque": PNG}, gst_number="")
    assert only_update_row(db)["changes"] == {
        "fields": {"gst_number": {"old": GST, "new": None}},
        "documents": {"CANCELLED_CHEQUE": "replaced", "GST_CERTIFICATE": "removed"},
    }


def test_edit_with_a_file_of_identical_bytes_still_counts_as_replaced(
        db, make_conn, upload_dir):
    # A new file is written and the old one deleted, so "replaced" is true
    # even when the content happens to be the same.
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], {"pan_card": PDF})
    assert only_update_row(db)["changes"] == {"documents": {"PAN_CARD": "replaced"}}


def test_unicode_and_stripped_html_are_stored_exactly(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], name="<i>Café</i> Śrī 😀 Traders",
         city="<script>alert(1)</script>पुणे")
    changes = only_update_row(db)["changes"]
    assert changes["fields"]["name"] == {"old": "Acme Traders", "new": "Café Śrī 😀 Traders"}
    assert changes["fields"]["city"] == {"old": "Pune", "new": "पुणे"}
    # And the list hands back the same text.
    item = list_audit_log(make_conn(), 1)["items"][0]
    assert item["changes"] == changes
    assert item["vendor_name"] == "Café Śrī 😀 Traders"


def test_longest_allowed_values_are_stored_whole(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    long_name = "N" * 100
    long_address = "A" * 255
    edit(make_conn, upload_dir, v["id"], name=long_name, address=long_address)
    fields = only_update_row(db)["changes"]["fields"]
    assert fields["name"]["new"] == long_name
    assert fields["address"]["new"] == long_address


def test_two_edits_in_a_row_each_old_is_the_previous_new(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], city="Mumbai")
    edit(make_conn, upload_dir, v["id"], city="Delhi")
    rows = [r for r in audit_rows(db) if r["action"] == "UPDATE"]
    assert [r["changes"]["fields"]["city"] for r in rows] == [
        {"old": "Pune", "new": "Mumbai"},
        {"old": "Mumbai", "new": "Delhi"},
    ]


# ---------------------------------------------------------------------------
# 2. Failed changes leave no row
# ---------------------------------------------------------------------------

def test_create_with_duplicate_email_of_deleted_vendor_writes_no_row(
        db, make_conn, upload_dir):
    insert_vendor_row(db, email="accounts@acme.example", pan="QQQQQ1111Q", deleted=True)
    vendor, errors = create_vendor(make_conn(), valid_data(), {"pan_card": PDF},
                                   upload_dir, now=NOW)
    assert "email" in errors
    assert actions(db) == []


def test_create_stopped_by_the_unique_index_writes_no_row(
        db, make_conn, upload_dir, monkeypatch):
    insert_vendor_row(db, email="accounts@acme.example", pan="QQQQQ1111Q")
    monkeypatch.setattr(vendors, "find_duplicates", lambda *a, **k: {})
    vendor, errors = create_vendor(make_conn(), valid_data(), {"pan_card": PDF},
                                   upload_dir, now=NOW)
    assert errors == {"email": "This email is already registered."}
    assert actions(db) == []


def test_create_deadlocked_twice_writes_no_row(db, make_conn, upload_dir, monkeypatch):
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, DEADLOCK, times=2)
    with pytest.raises(pymysql.err.OperationalError):
        create_vendor(conn, valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert actions(db) == []


def test_edit_to_another_vendors_email_writes_no_row(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    insert_vendor_row(db, email="taken@x.example", pan="QQQQQ1111Q", deleted=True)
    vendor, errors = edit(make_conn, upload_dir, v["id"], email="TAKEN@x.example")
    assert "email" in errors
    assert actions(db) == ["CREATE"]


def test_edit_stopped_by_the_unique_index_writes_no_row(
        db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    insert_vendor_row(db, email="taken@x.example", pan="QQQQQ1111Q")
    monkeypatch.setattr(vendors, "find_duplicates", lambda *a, **k: {})
    vendor, errors = edit(make_conn, upload_dir, v["id"], email="taken@x.example")
    assert errors == {"email": "This email is already registered."}
    assert actions(db) == ["CREATE"]


def test_edit_deadlocked_twice_writes_no_row(db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, DEADLOCK, times=2)
    with pytest.raises(pymysql.err.OperationalError):
        update_vendor(conn, v["id"], valid_data(city="Mumbai"), {"pan_card": PNG},
                      upload_dir, now=LATER)
    assert actions(db) == ["CREATE"]


def test_edit_of_a_deleted_or_missing_vendor_writes_no_row(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    soft_delete_vendor(make_conn(), v["id"])
    for vendor_id in (v["id"], 999999):
        with pytest.raises(vendors.VendorNotFound):
            edit(make_conn, upload_dir, vendor_id, city="Mumbai")
    assert actions(db) == ["CREATE", "DELETE"]


def test_edit_new_pan_without_card_writes_no_row(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], pan_number="ZZZZZ9999Z")
    assert "pan_card" in errors
    assert actions(db) == ["CREATE"]


def test_api_put_422_and_delete_twice_and_missing(client, db):  # noqa: F811
    v = created(client)
    assert put(client, v["id"], valid_data(pincode="011001")).status_code == 422
    assert client.delete(f"/vendors/{v['id']}").status_code == 204
    assert client.delete(f"/vendors/{v['id']}").status_code == 404
    assert client.delete("/vendors/999999").status_code == 404
    assert put(client, v["id"], valid_data(city="Mumbai")).status_code == 404
    assert actions(db) == ["CREATE", "DELETE"]


def test_api_create_422_writes_no_row(client, db):  # noqa: F811
    assert post(client, valid_data(name="X")).status_code == 422
    assert actions(db) == []


# ---------------------------------------------------------------------------
# 3. Two edits of the same vendor at the same time
# ---------------------------------------------------------------------------

def test_two_edits_at_the_same_time_log_a_consistent_chain(db, make_conn, upload_dir):
    """The vendor row is locked first, so the second edit reads what the
    first one saved: its "old" must be the first one's "new"."""
    v = make_vendor(make_conn, upload_dir)
    start = threading.Barrier(2)
    results = []

    def run(city):
        conn = make_conn()
        start.wait()
        results.append(update_vendor(conn, v["id"], valid_data(city=city), {},
                                     upload_dir, now=LATER))

    threads = [threading.Thread(target=run, args=(c,)) for c in ("Mumbai", "Delhi")]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)
    assert [errors for _, errors in results] == [{}, {}]
    rows = [r["changes"]["fields"]["city"] for r in audit_rows(db) if r["action"] == "UPDATE"]
    assert len(rows) == 2
    assert rows[0]["old"] == "Pune"
    assert rows[1]["old"] == rows[0]["new"]
    assert {rows[0]["new"], rows[1]["new"]} == {"Mumbai", "Delhi"}


# ---------------------------------------------------------------------------
# 4. GET /audit-log
# ---------------------------------------------------------------------------

def test_api_exactly_twenty_rows_is_one_page(client, db, make_conn, upload_dir):  # noqa: F811
    v = plain_vendor(make_conn, upload_dir, db)
    for n in range(20):
        insert_audit_row(db, v["id"], "UPDATE", NOW, {"n": n})
    body = client.get("/audit-log").json()
    assert (len(body["items"]), body["total"], body["total_pages"]) == (20, 20, 1)
    assert client.get("/audit-log", params={"page": "2"}).json()["items"] == []


def test_api_twenty_one_rows_is_two_pages(client, db, make_conn, upload_dir):  # noqa: F811
    v = plain_vendor(make_conn, upload_dir, db)
    for n in range(21):
        insert_audit_row(db, v["id"], "UPDATE", NOW, {"n": n})
    body = client.get("/audit-log", params={"page": "2"}).json()
    assert (body["page"], body["total"], body["total_pages"]) == (2, 21, 2)
    assert [item["changes"] for item in body["items"]] == [{"n": 0}]


def test_api_empty_log(client, db):  # noqa: F811
    body = client.get("/audit-log").json()
    assert body == {"items": [], "page": 1, "page_size": 20, "total": 0, "total_pages": 0}


@pytest.mark.parametrize("page", ["9" * 100, "0001", "1000000000000000000000"])
def test_api_huge_or_zero_padded_page_is_200(client, db, page):  # noqa: F811
    created(client)
    resp = client.get("/audit-log", params={"page": page})
    assert resp.status_code == 200
    assert resp.json()["total"] == 1


@pytest.mark.parametrize("page", ["9" * 101, "١", "１", "2\n", "1e3", "+1"])
def test_api_bad_page_matches_the_vendor_list(client, db, page):  # noqa: F811
    audit = client.get("/audit-log", params={"page": page})
    vendor_list = client.get("/vendors", params={"page": page})
    assert audit.status_code == vendor_list.status_code == 422
    assert audit.json() == vendor_list.json()


def test_api_later_time_wins_over_higher_id(client, db, make_conn, upload_dir):  # noqa: F811
    v = plain_vendor(make_conn, upload_dir, db)
    late = insert_audit_row(db, v["id"], "UPDATE", LATER, {"n": 1})
    early = insert_audit_row(db, v["id"], "UPDATE", NOW, {"n": 2})
    ids = [item["id"] for item in client.get("/audit-log").json()["items"]]
    assert ids == [late, early]


def test_api_shows_the_vendors_current_name_on_every_row(client, db):  # noqa: F811
    # The name comes from a JOIN, so after a rename the old rows show the
    # new name too; the old name is still in the UPDATE row's changes.
    v = created(client)
    assert put(client, v["id"], valid_data(name="Renamed Co")).status_code == 200
    items = client.get("/audit-log").json()["items"]
    assert {i["vendor_name"] for i in items} == {"Renamed Co"}
    assert items[0]["changes"]["fields"]["name"] == {"old": "Acme Traders", "new": "Renamed Co"}


def test_api_answer_has_no_internal_data_after_every_kind_of_change(
        client, db, upload_dir):  # noqa: F811
    v = created(client)
    put(client, v["id"], valid_data(gst_number=GST), gst_certificate=pdf())
    put(client, v["id"], valid_data(gst_number=GST), pan_card=pdf("b.pdf"))
    put(client, v["id"], valid_data(gst_number=""))
    client.delete(f"/vendors/{v['id']}")
    text = client.get("/audit-log").text
    for hidden in ("file_path", "is_deleted", "deleted_at", "uploads", ".pdf"):
        assert hidden not in text
    for path in upload_dir.iterdir():
        assert path.name not in text


def test_vendor_endpoints_answer_the_same_keys_as_before(client, db):  # noqa: F811
    v = created(client)
    assert set(v) == {"id", "name", "email", "phone", "pan_number", "gst_number",
                      "category", "address", "city", "pincode", "status",
                      "created_at", "updated_at", "documents"}
    edited = put(client, v["id"], valid_data(city="Mumbai")).json()
    assert set(edited) == set(v)
    assert set(client.get(f"/vendors/{v['id']}").json()) == set(v)


# ---------------------------------------------------------------------------
# 5. add_audit_log.sql
# ---------------------------------------------------------------------------

ADD_FILE = BACKEND_DIR / "add_audit_log.sql"
SCHEMA_FILE = BACKEND_DIR / "schema.sql"


@pytest.mark.parametrize("old, new", [
    ("DEFAULT 'admin'", "DEFAULT 'root'"),
    ("'CREATE', 'UPDATE', 'DELETE'", "'CREATE', 'UPDATE'"),
    ("ON DELETE CASCADE", "ON DELETE RESTRICT"),
    ("changes       JSON          NULL", "changes       JSON          NOT NULL"),
    ("KEY ix_audit_log_changed (changed_at, id),", ""),
    ("VARCHAR(100)", "VARCHAR(50)"),
])
def test_drift_check_catches_each_real_change(old, new):
    add_text = ADD_FILE.read_text(encoding="utf-8")
    assert old in add_text, "the QA test's search text is out of date"
    changed = add_text.replace(old, new)
    schema = SCHEMA_FILE.read_text(encoding="utf-8")
    assert audit_table_definition(changed) != audit_table_definition(schema)


def _show_create(cur, table: str) -> str:
    cur.execute(f"SHOW CREATE TABLE {table}")
    text = cur.fetchone()["Create Table"]
    # The next id differs between the tables; it is not part of the design.
    return re.sub(r" AUTO_INCREMENT=\d+", "", text)


def test_add_audit_log_sql_builds_the_same_table_in_mysql(db):
    """Run add_audit_log.sql's CREATE on the TEST database under another
    table name, then compare MySQL's own description of both tables."""
    copy = "audit_log_qa_copy"
    statements = [s for s in schema_statements(ADD_FILE.read_text(encoding="utf-8"))
                  if s.upper().startswith("CREATE TABLE")]
    assert len(statements) == 1
    with db.cursor() as cur:
        cur.execute(f"DROP TABLE IF EXISTS {copy}")
        try:
            cur.execute(statements[0].replace("audit_log", copy))
            mine = _show_create(cur, copy).replace(copy, "audit_log")
            real = _show_create(cur, "audit_log")
        finally:
            cur.execute(f"DROP TABLE IF EXISTS {copy}")
    assert mine == real


def test_add_audit_log_sql_run_twice_does_no_harm(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    # The table already exists here: IF NOT EXISTS must keep its rows.
    with db.cursor() as cur:
        for stmt in schema_statements(ADD_FILE.read_text(encoding="utf-8")):
            cur.execute(stmt)
    assert [(r["action"], r["vendor_id"]) for r in audit_rows(db)] == [("CREATE", v["id"])]
