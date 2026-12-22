"""Tests for app/vendors.py: create_vendor() against the MySQL test database.

These call the plain-Python function directly (no FastAPI). The API tests
in test_api_vendors.py check the HTTP layer on top of it.
"""

from __future__ import annotations

from datetime import datetime

import pytest

import app.vendors as vendors
from app.vendors import FILE_FIELDS, create_vendor
from tests.conftest import schema_statements

NOW = datetime(2026, 12, 22, 10, 30, 15)
STAMP = "20261222103015"

PDF = b"%PDF-1.7\n fake pdf body"
PNG = b"\x89PNG\r\n\x1a\n fake png body"
JPG = b"\xff\xd8\xff\xe0 fake jpg body"


def valid_data(**changes) -> dict:
    data = {
        "name": "Acme Traders",
        "email": "accounts@acme.example",
        "phone": "+91 98765 43210",
        "pan_number": "abcde1234f",
        "gst_number": "",
        "category": "it",
        "address": "12 MG Road",
        "city": "Pune",
        "pincode": "411001",
        "status": "",
    }
    data.update(changes)
    return data


def insert_vendor_row(db, *, email, pan, gst=None, deleted=False) -> int:
    """Insert a vendor straight into the DB (bypassing create_vendor)."""
    with db.cursor() as cur:
        cur.execute(
            "INSERT INTO vendors (name, email, phone, pan_number, gst_number, category,"
            " address, city, pincode, is_deleted, deleted_at)"
            " VALUES ('Old Vendor', %s, '9876543210', %s, %s, 'IT', 'Addr', 'City',"
            " '411001', %s, %s)",
            (email, pan, gst, deleted, NOW if deleted else None),
        )
        return cur.lastrowid


def count(db, table: str) -> int:
    with db.cursor() as cur:
        cur.execute(f"SELECT COUNT(*) AS n FROM {table}")
        return cur.fetchone()["n"]


def files_on_disk(upload_dir) -> list[str]:
    return sorted(p.name for p in upload_dir.iterdir())


# ---------------------------------------------------------------------------
# schema_statements (the helper conftest uses to build the test tables)
# ---------------------------------------------------------------------------

def test_schema_statements_drop_comments_database_and_use():
    sql = (
        "-- header; with a semicolon\n"
        "CREATE DATABASE IF NOT EXISTS real_db;\n"
        "USE real_db;\n"
        "DROP TABLE IF EXISTS t; -- trailing; comment\n"
        "CREATE TABLE t (a INT, b VARCHAR(5) DEFAULT 'x');\n"
    )
    assert schema_statements(sql) == [
        "DROP TABLE IF EXISTS t",
        "CREATE TABLE t (a INT, b VARCHAR(5) DEFAULT 'x')",
    ]


def test_file_fields_map_form_names_to_doc_types():
    assert FILE_FIELDS == {
        "pan_card": "PAN_CARD",
        "gst_certificate": "GST_CERTIFICATE",
        "cancelled_cheque": "CANCELLED_CHEQUE",
    }


# ---------------------------------------------------------------------------
# Success
# ---------------------------------------------------------------------------

def test_create_with_pan_card_only(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(), valid_data(), {"pan_card": PDF}, upload_dir, now=NOW
    )
    assert errors == {}
    assert vendor["name"] == "Acme Traders"
    # Stored sanitized values, not the raw input.
    assert vendor["phone"] == "9876543210"
    assert vendor["pan_number"] == "ABCDE1234F"
    assert vendor["gst_number"] is None
    assert vendor["category"] == "IT"
    assert vendor["status"] == "Active"
    assert isinstance(vendor["id"], int)
    # Timestamps as ISO strings, ready for JSON.
    datetime.fromisoformat(vendor["created_at"])
    datetime.fromisoformat(vendor["updated_at"])

    assert [d["doc_type"] for d in vendor["documents"]] == ["PAN_CARD"]
    doc = vendor["documents"][0]
    assert set(doc) == {"id", "doc_type", "uploaded_at"}
    datetime.fromisoformat(doc["uploaded_at"])

    assert count(db, "vendors") == 1
    assert count(db, "documents") == 1
    name = f"{vendor['id']}_PAN_CARD_{STAMP}.pdf"
    assert files_on_disk(upload_dir) == [name]
    assert (upload_dir / name).read_bytes() == PDF
    with db.cursor() as cur:
        cur.execute("SELECT file_path FROM documents")
        assert cur.fetchone()["file_path"] == name


def test_create_with_gst_certificate_and_cheque(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(),
        valid_data(gst_number="27abcde1234f1z5"),
        {"pan_card": PDF, "gst_certificate": PNG, "cancelled_cheque": JPG},
        upload_dir,
        now=NOW,
    )
    assert errors == {}
    assert vendor["gst_number"] == "27ABCDE1234F1Z5"
    assert [d["doc_type"] for d in vendor["documents"]] == [
        "PAN_CARD", "GST_CERTIFICATE", "CANCELLED_CHEQUE",
    ]
    vid = vendor["id"]
    # Extension comes from the real file type.
    assert files_on_disk(upload_dir) == sorted([
        f"{vid}_PAN_CARD_{STAMP}.pdf",
        f"{vid}_GST_CERTIFICATE_{STAMP}.png",
        f"{vid}_CANCELLED_CHEQUE_{STAMP}.jpg",
    ])
    assert count(db, "documents") == 3
    with db.cursor() as cur:
        cur.execute("SELECT vendor_id, doc_type, file_path FROM documents ORDER BY id")
        rows = cur.fetchall()
    assert all(r["vendor_id"] == vid for r in rows)
    assert {r["file_path"] for r in rows} == set(files_on_disk(upload_dir))


def test_result_never_exposes_internal_columns(db, make_conn, upload_dir):
    vendor, _ = create_vendor(make_conn(), valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    for hidden in ("is_deleted", "deleted_at", "file_path"):
        assert hidden not in vendor
        assert all(hidden not in d for d in vendor["documents"])


def test_none_file_means_not_provided(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(),
        valid_data(),
        {"pan_card": PDF, "gst_certificate": None, "cancelled_cheque": None},
        upload_dir,
        now=NOW,
    )
    assert errors == {}
    assert len(vendor["documents"]) == 1


# ---------------------------------------------------------------------------
# Errors that stop the insert (nothing written)
# ---------------------------------------------------------------------------

def assert_nothing_written(db, upload_dir):
    assert count(db, "vendors") == 0
    assert count(db, "documents") == 0
    assert files_on_disk(upload_dir) == []


def test_validation_errors_are_returned_per_field(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(),
        valid_data(name="ab", email="not-an-email", pincode="011001"),
        {"pan_card": PDF},
        upload_dir,
    )
    assert vendor is None
    assert set(errors) == {"name", "email", "pincode"}
    assert_nothing_written(db, upload_dir)


def test_missing_pan_card(db, make_conn, upload_dir):
    vendor, errors = create_vendor(make_conn(), valid_data(), {}, upload_dir)
    assert vendor is None
    assert errors == {"pan_card": "PAN card copy is required."}
    assert_nothing_written(db, upload_dir)


def test_gst_number_without_certificate(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(), valid_data(gst_number="27ABCDE1234F1Z5"), {"pan_card": PDF}, upload_dir
    )
    assert vendor is None
    assert errors == {
        "gst_certificate": "GST certificate is required when a GST number is entered."
    }
    assert_nothing_written(db, upload_dir)


def test_invalid_gst_number_without_certificate_reports_both(db, make_conn, upload_dir):
    # The admin did type a GST number (just a wrong one), so the
    # certificate is still needed; showing both saves a round trip.
    _, errors = create_vendor(
        make_conn(), valid_data(gst_number="27XYZ"), {"pan_card": PDF}, upload_dir
    )
    assert set(errors) == {"gst_number", "gst_certificate"}


def test_certificate_without_gst_number(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(), valid_data(), {"pan_card": PDF, "gst_certificate": PDF}, upload_dir
    )
    assert vendor is None
    assert set(errors) == {"gst_certificate"}
    assert "GST number" in errors["gst_certificate"]
    assert_nothing_written(db, upload_dir)


@pytest.mark.parametrize("field", list(FILE_FIELDS))
def test_bad_file_type(db, make_conn, upload_dir, field):
    data = valid_data(gst_number="27ABCDE1234F1Z5")
    files = {"pan_card": PDF, "gst_certificate": PDF, "cancelled_cheque": PDF}
    files[field] = b"GIF89a not allowed"
    vendor, errors = create_vendor(make_conn(), data, files, upload_dir)
    assert vendor is None
    assert errors == {field: "Only PDF, JPG or PNG files are allowed."}
    assert_nothing_written(db, upload_dir)


def test_empty_and_oversized_files(db, make_conn, upload_dir):
    big = b"%PDF-" + b"0" * (2 * 1024 * 1024)
    _, errors = create_vendor(
        make_conn(), valid_data(), {"pan_card": b"", "cancelled_cheque": big}, upload_dir
    )
    assert errors == {
        "pan_card": "The file is empty.",
        "cancelled_cheque": "The file is too large. The maximum size is 2 MB.",
    }


def test_field_and_file_errors_come_back_together(db, make_conn, upload_dir):
    _, errors = create_vendor(make_conn(), valid_data(phone="12345"), {}, upload_dir)
    assert set(errors) == {"phone", "pan_card"}


# ---------------------------------------------------------------------------
# Duplicates (soft-deleted vendors still block, see CLAUDE.md)
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("deleted", [False, True], ids=["active", "soft_deleted"])
def test_duplicate_email_any_case(db, make_conn, upload_dir, deleted):
    insert_vendor_row(db, email="Accounts@ACME.example", pan="ZZZZZ9999Z", deleted=deleted)
    vendor, errors = create_vendor(make_conn(), valid_data(), {"pan_card": PDF}, upload_dir)
    assert vendor is None
    assert errors == {"email": "This email is already registered."}
    assert count(db, "vendors") == 1
    assert files_on_disk(upload_dir) == []


@pytest.mark.parametrize("deleted", [False, True], ids=["active", "soft_deleted"])
def test_duplicate_pan(db, make_conn, upload_dir, deleted):
    insert_vendor_row(db, email="other@x.example", pan="ABCDE1234F", deleted=deleted)
    _, errors = create_vendor(make_conn(), valid_data(), {"pan_card": PDF}, upload_dir)
    assert errors == {"pan_number": "This PAN number is already registered."}
    assert count(db, "vendors") == 1


@pytest.mark.parametrize("deleted", [False, True], ids=["active", "soft_deleted"])
def test_duplicate_gst(db, make_conn, upload_dir, deleted):
    insert_vendor_row(
        db, email="other@x.example", pan="ZZZZZ9999Z", gst="27ABCDE1234F1Z5", deleted=deleted
    )
    _, errors = create_vendor(
        make_conn(),
        valid_data(gst_number="27ABCDE1234F1Z5"),
        {"pan_card": PDF, "gst_certificate": PDF},
        upload_dir,
    )
    assert errors == {"gst_number": "This GST number is already registered."}
    assert count(db, "vendors") == 1


def test_all_three_duplicates_reported_at_once(db, make_conn, upload_dir):
    insert_vendor_row(db, email="accounts@acme.example", pan="ABCDE1234F", gst="27ABCDE1234F1Z5")
    _, errors = create_vendor(
        make_conn(),
        valid_data(gst_number="27ABCDE1234F1Z5"),
        {"pan_card": PDF, "gst_certificate": PDF},
        upload_dir,
    )
    assert set(errors) == {"email", "pan_number", "gst_number"}


def test_many_vendors_without_gst_are_fine(db, make_conn, upload_dir):
    create_vendor(make_conn(), valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    vendor, errors = create_vendor(
        make_conn(),
        valid_data(email="b@b.example", pan_number="BBBBB1111B"),
        {"pan_card": PDF},
        upload_dir,
        now=NOW,
    )
    assert errors == {}
    assert count(db, "vendors") == 2


def test_duplicate_caught_by_database_index(db, make_conn, upload_dir, monkeypatch):
    """Two requests racing: both pass the friendly check, the DB index stops one.

    Simulated by switching the friendly check off; the UNIQUE key error
    (MySQL 1062) must still come back as the same field error, with the
    files of the losing request cleaned up.
    """
    insert_vendor_row(db, email="other@x.example", pan="ABCDE1234F", deleted=True)
    monkeypatch.setattr(vendors, "find_duplicates", lambda conn, clean: {})
    vendor, errors = create_vendor(
        make_conn(), valid_data(), {"pan_card": PDF}, upload_dir, now=NOW
    )
    assert vendor is None
    assert errors == {"pan_number": "This PAN number is already registered."}
    assert count(db, "vendors") == 1
    assert files_on_disk(upload_dir) == []


# ---------------------------------------------------------------------------
# Failure after the vendor insert: roll back and clean up files
# ---------------------------------------------------------------------------

def test_failure_after_insert_rolls_back_and_deletes_files(db, make_conn, upload_dir, monkeypatch):
    real_save = vendors.save_file

    def save_then_fail(directory, filename, data):
        # Let the PAN card be written, then fail on the next file.
        if "GST_CERTIFICATE" in filename:
            raise OSError("disk full (simulated)")
        return real_save(directory, filename, data)

    monkeypatch.setattr(vendors, "save_file", save_then_fail)
    with pytest.raises(OSError, match="simulated"):
        create_vendor(
            make_conn(),
            valid_data(gst_number="27ABCDE1234F1Z5"),
            {"pan_card": PDF, "gst_certificate": PDF},
            upload_dir,
            now=NOW,
        )
    assert_nothing_written(db, upload_dir)


def test_failure_in_documents_insert_rolls_back(db, make_conn, upload_dir, monkeypatch):
    # make_filename returning the same name twice makes the second
    # documents row break uq_documents_file_path... but save_file refuses
    # to overwrite first. Either way: an error, and nothing left behind.
    monkeypatch.setattr(vendors, "make_filename", lambda *a: "same.pdf")
    with pytest.raises(Exception):
        create_vendor(
            make_conn(),
            valid_data(),
            {"pan_card": PDF, "cancelled_cheque": PDF},
            upload_dir,
            now=NOW,
        )
    assert_nothing_written(db, upload_dir)
