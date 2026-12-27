"""Tests for the audit log against the MySQL test database (no FastAPI):

    record()          - writes one row, inside the caller's transaction
    create/edit/delete in app/vendors.py write their row
    list_audit_log()  - one page of the log, newest first

The HTTP route is tested in test_audit_api.py.
"""

from __future__ import annotations

import json

import pymysql
import pytest

import app.vendors as vendors
from app.audit import AUDIT_PAGE_SIZE, list_audit_log, record
from app.vendors import create_vendor, soft_delete_vendor, update_vendor
from tests.test_vendors import NOW, PDF, PNG, count, files_on_disk, valid_data
from tests.test_vendors_edit import (
    DEADLOCK,
    GST,
    LATER,
    OTHER_GST,
    edit,
    lock_error_conn,
    make_vendor,
)


def audit_rows(db) -> list[dict]:
    """Every audit_log row, oldest first, with changes parsed from JSON."""
    with db.cursor() as cur:
        cur.execute("SELECT * FROM audit_log ORDER BY id")
        rows = cur.fetchall()
    for row in rows:
        if row["changes"] is not None:
            row["changes"] = json.loads(row["changes"])
    return rows


def only_update_row(db) -> dict:
    """The single UPDATE row (fails if there is not exactly one)."""
    rows = [r for r in audit_rows(db) if r["action"] == "UPDATE"]
    assert len(rows) == 1, rows
    return rows[0]


# ---------------------------------------------------------------------------
# record()
# ---------------------------------------------------------------------------

def test_record_writes_one_row_with_admin_as_changed_by(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    conn = make_conn()
    record(conn, v["id"], "UPDATE", {"fields": {"city": {"old": "A", "new": "B"}}})
    conn.commit()
    row = audit_rows(db)[-1]
    assert row["vendor_id"] == v["id"]
    assert row["action"] == "UPDATE"
    assert row["changed_by"] == "admin"
    assert row["changes"] == {"fields": {"city": {"old": "A", "new": "B"}}}
    assert row["changed_at"] is not None


def test_record_does_not_commit(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    rows_before = len(audit_rows(db))
    conn = make_conn()
    record(conn, v["id"], "DELETE")
    conn.rollback()
    assert len(audit_rows(db)) == rows_before


def test_record_writes_the_given_changed_by(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    conn = make_conn()
    record(conn, v["id"], "DELETE", changed_by="Angad")
    conn.commit()
    assert audit_rows(db)[-1]["changed_by"] == "Angad"


def test_create_edit_and_delete_pass_changed_by_to_the_log(db, make_conn, upload_dir):
    vendor, errors = create_vendor(make_conn(), valid_data(), {"pan_card": PDF},
                                   upload_dir, now=NOW, changed_by="first.admin")
    assert errors == {}
    _, errors = update_vendor(make_conn(), vendor["id"], valid_data(city="Mumbai"), {},
                              upload_dir, now=LATER, changed_by="second.admin")
    assert errors == {}
    assert soft_delete_vendor(make_conn(), vendor["id"], changed_by="third.admin") is True
    assert [(r["action"], r["changed_by"]) for r in audit_rows(db)] == [
        ("CREATE", "first.admin"),
        ("UPDATE", "second.admin"),
        ("DELETE", "third.admin"),
    ]


# ---------------------------------------------------------------------------
# Create
# ---------------------------------------------------------------------------

def test_create_writes_one_create_row_without_changes(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    rows = audit_rows(db)
    assert len(rows) == 1
    assert rows[0]["vendor_id"] == v["id"]
    assert rows[0]["action"] == "CREATE"
    assert rows[0]["changes"] is None


def test_create_with_errors_writes_no_row(db, make_conn, upload_dir):
    vendor, errors = create_vendor(make_conn(), valid_data(email="bad"), {"pan_card": PDF},
                                   upload_dir, now=NOW)
    assert vendor is None and errors
    assert count(db, "audit_log") == 0


def test_create_that_fails_before_the_commit_leaves_no_row(
        db, make_conn, upload_dir, monkeypatch):
    def fail_read_back(conn, vendor_id):
        raise RuntimeError("simulated failure just before the commit")

    monkeypatch.setattr(vendors, "_read_back", fail_read_back)
    with pytest.raises(RuntimeError):
        create_vendor(make_conn(), valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert count(db, "vendors") == 0
    assert count(db, "audit_log") == 0


def test_create_retried_after_deadlock_writes_exactly_one_row(
        db, make_conn, upload_dir, monkeypatch):
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, DEADLOCK, times=1)
    vendor, errors = create_vendor(conn, valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert errors == {}
    assert state["left"] == 0  # the first attempt really failed
    assert [(r["action"], r["vendor_id"]) for r in audit_rows(db)] == [("CREATE", vendor["id"])]


# ---------------------------------------------------------------------------
# Edit
# ---------------------------------------------------------------------------

def test_edit_writes_one_update_row_with_only_the_changed_fields(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], phone="91234 56789", city="Mumbai")
    assert errors == {}
    row = only_update_row(db)
    assert row["vendor_id"] == v["id"]
    assert row["changes"] == {
        "fields": {
            "phone": {"old": "9876543210", "new": "9123456789"},
            "city": {"old": "Pune", "new": "Mumbai"},
        }
    }


def test_edit_that_changes_nothing_writes_no_row(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    # Typed differently, stored the same: "+91" phone, lowercase PAN, "it".
    vendor, errors = edit(make_conn, upload_dir, v["id"], phone="9876543210")
    assert errors == {}
    assert [r["action"] for r in audit_rows(db)] == ["CREATE"]


def test_edit_email_changed_only_in_case_is_recorded(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], email="Accounts@Acme.example")
    assert only_update_row(db)["changes"] == {
        "fields": {"email": {"old": "accounts@acme.example", "new": "Accounts@Acme.example"}}
    }


def test_edit_status_and_category_are_recorded_in_official_spelling(
        db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], status="inactive", category="LOGISTICS")
    assert only_update_row(db)["changes"] == {
        "fields": {
            "category": {"old": "IT", "new": "Logistics"},
            "status": {"old": "Active", "new": "Inactive"},
        }
    }


def test_edit_gst_added_records_the_number_and_certificate_added(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], {"gst_certificate": PDF}, gst_number=GST)
    assert only_update_row(db)["changes"] == {
        "fields": {"gst_number": {"old": None, "new": GST}},
        "documents": {"GST_CERTIFICATE": "added"},
    }


def test_edit_gst_changed_records_certificate_replaced(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    edit(make_conn, upload_dir, v["id"], {"gst_certificate": PNG}, gst_number=OTHER_GST)
    assert only_update_row(db)["changes"] == {
        "fields": {"gst_number": {"old": GST, "new": OTHER_GST}},
        "documents": {"GST_CERTIFICATE": "replaced"},
    }


def test_edit_gst_cleared_records_certificate_removed(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    edit(make_conn, upload_dir, v["id"], gst_number="")
    assert only_update_row(db)["changes"] == {
        "fields": {"gst_number": {"old": GST, "new": None}},
        "documents": {"GST_CERTIFICATE": "removed"},
    }


def test_edit_pan_card_replaced_alone_records_only_the_document(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], {"pan_card": PNG})
    assert only_update_row(db)["changes"] == {"documents": {"PAN_CARD": "replaced"}}


def test_edit_cheque_added_records_cheque_added(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], {"cancelled_cheque": PDF})
    assert only_update_row(db)["changes"] == {"documents": {"CANCELLED_CHEQUE": "added"}}


def test_changes_never_contain_file_paths(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], {"pan_card": PNG, "cancelled_cheque": PDF})
    with db.cursor() as cur:
        cur.execute("SELECT changes FROM audit_log WHERE action = 'UPDATE'")
        raw = cur.fetchone()["changes"]
    for name in files_on_disk(upload_dir):
        assert name not in raw
    assert "file_path" not in raw


def test_edit_with_errors_writes_no_row(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], name="X", city="Mumbai")
    assert vendor is None and errors
    assert [r["action"] for r in audit_rows(db)] == ["CREATE"]


def test_edit_try_again_case_writes_no_row(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    # Same second, same file type twice: the second file name already exists.
    edit(make_conn, upload_dir, v["id"], {"pan_card": PNG}, now=LATER)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PNG}, now=LATER,
                          city="Mumbai")
    assert errors == {"pan_card": "Please try again in a moment."}
    assert [r["action"] for r in audit_rows(db)] == ["CREATE", "UPDATE"]


def test_edit_that_fails_before_the_commit_leaves_no_row(
        db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)

    def fail_read_back(conn, vendor_id):
        raise RuntimeError("simulated failure just before the commit")

    monkeypatch.setattr(vendors, "_read_back", fail_read_back)
    with pytest.raises(RuntimeError):
        edit(make_conn, upload_dir, v["id"], city="Mumbai")
    assert [r["action"] for r in audit_rows(db)] == ["CREATE"]


def test_edit_retried_after_deadlock_writes_exactly_one_row(
        db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, DEADLOCK, times=1)
    vendor, errors = update_vendor(conn, v["id"], valid_data(city="Mumbai"),
                                   {"pan_card": PNG}, upload_dir, now=LATER)
    assert errors == {}
    assert state["left"] == 0
    assert only_update_row(db)["changes"] == {
        "fields": {"city": {"old": "Pune", "new": "Mumbai"}},
        "documents": {"PAN_CARD": "replaced"},
    }


# ---------------------------------------------------------------------------
# Delete
# ---------------------------------------------------------------------------

def test_delete_writes_one_delete_row(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    assert soft_delete_vendor(make_conn(), v["id"]) is True
    rows = audit_rows(db)
    assert [(r["action"], r["vendor_id"], r["changes"]) for r in rows] == [
        ("CREATE", v["id"], None),
        ("DELETE", v["id"], None),
    ]


def test_delete_of_missing_or_already_deleted_vendor_writes_no_row(
        db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    soft_delete_vendor(make_conn(), v["id"])
    assert soft_delete_vendor(make_conn(), v["id"]) is False
    assert soft_delete_vendor(make_conn(), 999999) is False
    assert [r["action"] for r in audit_rows(db)] == ["CREATE", "DELETE"]


def test_delete_that_fails_before_the_commit_leaves_no_row(
        db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)

    def fail_record(conn, vendor_id, action, changes=None, changed_by=None):
        raise pymysql.err.OperationalError(2013, "simulated lost connection")

    monkeypatch.setattr(vendors, "record", fail_record)
    with pytest.raises(pymysql.err.OperationalError):
        soft_delete_vendor(make_conn(), v["id"])
    assert [r["action"] for r in audit_rows(db)] == ["CREATE"]
    with db.cursor() as cur:
        cur.execute("SELECT is_deleted FROM vendors WHERE id = %s", (v["id"],))
        assert cur.fetchone()["is_deleted"] == 0  # the delete was not saved either


# ---------------------------------------------------------------------------
# list_audit_log()
# ---------------------------------------------------------------------------

def insert_audit_row(db, vendor_id, action, changed_at, changes=None) -> int:
    """An audit row with a chosen time (the real ones use the clock)."""
    with db.cursor() as cur:
        cur.execute(
            "INSERT INTO audit_log (vendor_id, action, changes, changed_at)"
            " VALUES (%s, %s, %s, %s)",
            (vendor_id, action, None if changes is None else json.dumps(changes), changed_at),
        )
        return cur.lastrowid


def plain_vendor(make_conn, upload_dir, db) -> dict:
    """A vendor with its CREATE row removed, so a test controls every row."""
    v = make_vendor(make_conn, upload_dir)
    with db.cursor() as cur:
        cur.execute("DELETE FROM audit_log")
    return v


def test_list_returns_items_with_vendor_name_and_parsed_changes(db, make_conn, upload_dir):
    v = plain_vendor(make_conn, upload_dir, db)
    changes = {"fields": {"city": {"old": "Pune", "new": "Mumbai"}}}
    row_id = insert_audit_row(db, v["id"], "UPDATE", LATER, changes)
    result = list_audit_log(make_conn(), 1)
    assert result == {
        "items": [{
            "id": row_id,
            "vendor_id": v["id"],
            "vendor_name": "Acme Traders",
            "action": "UPDATE",
            "changed_by": "admin",
            "changed_at": "2026-12-23T09:00:00",
            "changes": changes,
        }],
        "page": 1,
        "page_size": AUDIT_PAGE_SIZE,
        "total": 1,
        "total_pages": 1,
    }


def test_list_is_newest_first_and_ties_go_by_id(db, make_conn, upload_dir):
    v = plain_vendor(make_conn, upload_dir, db)
    first = insert_audit_row(db, v["id"], "CREATE", NOW)
    second = insert_audit_row(db, v["id"], "UPDATE", LATER, {"fields": {}})
    same_second = insert_audit_row(db, v["id"], "DELETE", LATER)
    ids = [item["id"] for item in list_audit_log(make_conn(), 1)["items"]]
    assert ids == [same_second, second, first]


def test_list_pages_by_twenty(db, make_conn, upload_dir):
    assert AUDIT_PAGE_SIZE == 20
    v = plain_vendor(make_conn, upload_dir, db)
    ids = [insert_audit_row(db, v["id"], "UPDATE", NOW, {"n": n}) for n in range(21)]
    page1 = list_audit_log(make_conn(), 1)
    page2 = list_audit_log(make_conn(), 2)
    assert (page1["total"], page1["total_pages"]) == (21, 2)
    assert len(page1["items"]) == 20
    # Same second for all: id DESC decides, so the oldest is alone on page 2.
    assert [item["id"] for item in page2["items"]] == [ids[0]]


def test_list_page_past_the_end_is_empty(db, make_conn, upload_dir):
    make_vendor(make_conn, upload_dir)
    result = list_audit_log(make_conn(), 5)
    assert result["items"] == []
    assert (result["total"], result["total_pages"]) == (1, 1)


def test_list_empty_log(db, make_conn):
    result = list_audit_log(make_conn(), 1)
    assert (result["items"], result["total"], result["total_pages"]) == ([], 0, 0)


def test_list_still_shows_rows_of_deleted_vendors(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], city="Mumbai")
    soft_delete_vendor(make_conn(), v["id"])
    items = list_audit_log(make_conn(), 1)["items"]
    assert [i["action"] for i in items] == ["DELETE", "UPDATE", "CREATE"]
    assert {i["vendor_name"] for i in items} == {"Acme Traders"}


def test_list_never_exposes_internal_columns(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    edit(make_conn, upload_dir, v["id"], {"pan_card": PNG})
    soft_delete_vendor(make_conn(), v["id"])
    text = json.dumps(list_audit_log(make_conn(), 1))
    for hidden in ("file_path", "is_deleted", "deleted_at"):
        assert hidden not in text
    for name in files_on_disk(upload_dir):
        assert name not in text
