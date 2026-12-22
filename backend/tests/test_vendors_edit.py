"""Tests for the edit and delete side of app/vendors.py (T5), without FastAPI.

    update_vendor       - full update of the fields + replace/add/remove documents
    soft_delete_vendor  - is_deleted = TRUE, files and document rows kept

MySQL test database + a temporary uploads folder (fixtures in conftest.py).
The HTTP layer on top is tested in test_api_edit_delete.py.
"""

from __future__ import annotations

from datetime import datetime

import pymysql
import pytest

import app.vendors as vendors
from app.vendors import (
    VendorNotFound,
    create_vendor,
    get_vendor,
    soft_delete_vendor,
    update_vendor,
)
from tests.test_vendors import (
    JPG,
    NOW,
    PDF,
    PNG,
    count,
    files_on_disk,
    insert_vendor_row,
    valid_data,
)

LATER = datetime(2026, 12, 23, 9, 0, 0)
LATER_STAMP = "20261223090000"
GST = "27ABCDE1234F1Z5"
OTHER_GST = "29ABCDE1234F1Z5"

GST_CERT_NEW = "Upload the GST certificate for the new GST number."
PAN_CARD_NEW = "Upload the PAN card copy for the new PAN number."
TRY_AGAIN = "Please try again in a moment."


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def make_vendor(make_conn, upload_dir, files=None, **changes) -> dict:
    """Create a vendor with create_vendor at NOW; returns its dict."""
    vendor, errors = create_vendor(
        make_conn(), valid_data(**changes), files or {"pan_card": PDF}, upload_dir, now=NOW
    )
    assert errors == {}, errors
    return vendor


def edit(make_conn, upload_dir, vendor_id, files=None, now=LATER, **changes):
    return update_vendor(make_conn(), vendor_id, valid_data(**changes), files or {},
                         upload_dir, now=now)


def doc_rows(db, vendor_id) -> dict[str, str]:
    """{doc_type: file_path} straight from the DB."""
    with db.cursor() as cur:
        cur.execute("SELECT doc_type, file_path FROM documents WHERE vendor_id = %s",
                    (vendor_id,))
        return {r["doc_type"]: r["file_path"] for r in cur.fetchall()}


def vendor_row(db, vendor_id) -> dict:
    with db.cursor() as cur:
        cur.execute("SELECT * FROM vendors WHERE id = %s", (vendor_id,))
        return cur.fetchone()


def snapshot(db, upload_dir):
    """Everything an edit could change: both tables and the files."""
    with db.cursor() as cur:
        cur.execute("SELECT * FROM vendors ORDER BY id")
        v = cur.fetchall()
        cur.execute("SELECT * FROM documents ORDER BY id")
        d = cur.fetchall()
    return v, d, sorted((p.name, p.read_bytes()) for p in upload_dir.iterdir())


# ---------------------------------------------------------------------------
# Text fields
# ---------------------------------------------------------------------------

def test_edit_text_fields_only_keeps_documents(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before_docs = doc_rows(db, v["id"])
    before_files = files_on_disk(upload_dir)

    vendor, errors = edit(make_conn, upload_dir, v["id"], name="Acme Traders Pvt Ltd",
                          city="Mumbai", status="inactive", category="services")
    assert errors == {}
    assert vendor["name"] == "Acme Traders Pvt Ltd"
    assert vendor["city"] == "Mumbai"
    assert vendor["status"] == "Inactive"
    assert vendor["category"] == "Services"
    assert vendor["documents"] == v["documents"]
    assert doc_rows(db, v["id"]) == before_docs
    assert files_on_disk(upload_dir) == before_files


def test_edit_is_a_full_update_blank_status_becomes_active(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, status="Inactive")
    vendor, errors = edit(make_conn, upload_dir, v["id"], status="")
    assert errors == {}
    assert vendor["status"] == "Active"


def test_edit_never_touches_id_or_delete_columns(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    data = valid_data(id=999, is_deleted=True, deleted_at="2026-01-01", created_at="2000-01-01")
    vendor, errors = update_vendor(make_conn(), v["id"], data, {}, upload_dir, now=LATER)
    assert errors == {}
    row = vendor_row(db, v["id"])
    assert row["is_deleted"] == 0 and row["deleted_at"] is None
    assert vendor["id"] == v["id"]
    assert vendor["created_at"] == v["created_at"]


def test_field_validation_errors_change_nothing(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"cancelled_cheque": PDF},
                          name="", email="nope", phone="123", pincode="012345")
    assert vendor is None
    assert set(errors) == {"name", "email", "phone", "pincode"}
    assert snapshot(db, upload_dir) == before


def test_file_check_errors_same_as_create(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"],
                     {"pan_card": b"", "cancelled_cheque": b"GIF89a"})
    assert errors == {
        "pan_card": "The file is empty.",
        "cancelled_cheque": "Only PDF, JPG or PNG files are allowed.",
    }
    assert snapshot(db, upload_dir) == before


# ---------------------------------------------------------------------------
# Replacing and adding documents
# ---------------------------------------------------------------------------

def test_replace_pan_card(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    old = doc_rows(db, v["id"])["PAN_CARD"]

    vendor, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PNG})
    assert errors == {}
    new = doc_rows(db, v["id"])["PAN_CARD"]
    assert new == f"{v['id']}_PAN_CARD_{LATER_STAMP}.png"
    assert files_on_disk(upload_dir) == [new]
    assert (upload_dir / new).read_bytes() == PNG
    assert old not in files_on_disk(upload_dir)
    # Same documents row (same id), now pointing at the new file.
    assert [d["id"] for d in vendor["documents"]] == [d["id"] for d in v["documents"]]


def test_add_cancelled_cheque(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"cancelled_cheque": JPG})
    assert errors == {}
    assert [d["doc_type"] for d in vendor["documents"]] == ["PAN_CARD", "CANCELLED_CHEQUE"]
    assert f"{v['id']}_CANCELLED_CHEQUE_{LATER_STAMP}.jpg" in files_on_disk(upload_dir)
    assert len(files_on_disk(upload_dir)) == 2


def test_replace_cheque(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "cancelled_cheque": PDF})
    old = doc_rows(db, v["id"])["CANCELLED_CHEQUE"]
    _, errors = edit(make_conn, upload_dir, v["id"], {"cancelled_cheque": JPG})
    assert errors == {}
    new = doc_rows(db, v["id"])["CANCELLED_CHEQUE"]
    assert new != old
    assert old not in files_on_disk(upload_dir)
    assert new in files_on_disk(upload_dir)


# ---------------------------------------------------------------------------
# GST number and certificate
# ---------------------------------------------------------------------------

def test_add_gst_number_without_certificate(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], gst_number=GST)
    assert vendor is None
    assert errors == {"gst_certificate": GST_CERT_NEW}
    assert snapshot(db, upload_dir) == before


def test_add_gst_number_with_certificate(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"gst_certificate": PNG},
                          gst_number=GST.lower())
    assert errors == {}
    assert vendor["gst_number"] == GST
    name = f"{v['id']}_GST_CERTIFICATE_{LATER_STAMP}.png"
    assert doc_rows(db, v["id"])["GST_CERTIFICATE"] == name
    assert (upload_dir / name).read_bytes() == PNG


def test_change_gst_number_without_new_certificate(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    before = snapshot(db, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], gst_number=OTHER_GST)
    assert errors == {"gst_certificate": GST_CERT_NEW}
    assert snapshot(db, upload_dir) == before


def test_change_gst_number_with_new_certificate(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    old = doc_rows(db, v["id"])["GST_CERTIFICATE"]
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"gst_certificate": PNG},
                          gst_number=OTHER_GST)
    assert errors == {}
    assert vendor["gst_number"] == OTHER_GST
    assert old not in files_on_disk(upload_dir)
    assert doc_rows(db, v["id"])["GST_CERTIFICATE"] in files_on_disk(upload_dir)


def test_same_gst_number_no_upload_keeps_certificate(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    before_docs = doc_rows(db, v["id"])
    # Typed in lower case with spaces: the CLEANED value is compared.
    _, errors = edit(make_conn, upload_dir, v["id"], gst_number=f"  {GST.lower()} ")
    assert errors == {}
    assert doc_rows(db, v["id"]) == before_docs
    assert sorted(before_docs.values()) == files_on_disk(upload_dir)


def test_same_gst_number_but_certificate_missing_is_required(db, make_conn, upload_dir):
    # Should never happen (create requires it), but if the row is gone the
    # rule "GST number means certificate" still holds.
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    with db.cursor() as cur:
        cur.execute("DELETE FROM documents WHERE doc_type = 'GST_CERTIFICATE'")
    _, errors = edit(make_conn, upload_dir, v["id"], gst_number=GST)
    assert errors == {"gst_certificate": vendors.GST_CERT_REQUIRED}


def test_same_gst_number_with_upload_replaces_certificate(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    old = doc_rows(db, v["id"])["GST_CERTIFICATE"]
    _, errors = edit(make_conn, upload_dir, v["id"], {"gst_certificate": JPG}, gst_number=GST)
    assert errors == {}
    assert old not in files_on_disk(upload_dir)


def test_clear_gst_number_deletes_certificate_row_and_file(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    cert = doc_rows(db, v["id"])["GST_CERTIFICATE"]
    vendor, errors = edit(make_conn, upload_dir, v["id"], gst_number="")
    assert errors == {}
    assert vendor["gst_number"] is None
    assert [d["doc_type"] for d in vendor["documents"]] == ["PAN_CARD"]
    assert "GST_CERTIFICATE" not in doc_rows(db, v["id"])
    assert cert not in files_on_disk(upload_dir)
    assert len(files_on_disk(upload_dir)) == 1


def test_clear_gst_number_and_upload_certificate_is_rejected(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    before = snapshot(db, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], {"gst_certificate": PNG}, gst_number="")
    assert errors == {"gst_certificate": vendors.GST_CERT_WITHOUT_NUMBER}
    assert snapshot(db, upload_dir) == before


def test_invalid_gst_number_and_bad_certificate_both_reported(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], {"gst_certificate": b"nope"},
                     gst_number="27ABC")
    assert set(errors) == {"gst_number", "gst_certificate"}
    assert errors["gst_certificate"] == "Only PDF, JPG or PNG files are allowed."


# ---------------------------------------------------------------------------
# PAN number and PAN card
# ---------------------------------------------------------------------------

def test_change_pan_number_without_new_card(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], pan_number="ZZZZZ9999Z")
    assert errors == {"pan_card": PAN_CARD_NEW}
    assert snapshot(db, upload_dir) == before


def test_change_pan_number_with_new_card(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    old = doc_rows(db, v["id"])["PAN_CARD"]
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": JPG},
                          pan_number="zzzzz9999z")
    assert errors == {}
    assert vendor["pan_number"] == "ZZZZZ9999Z"
    assert old not in files_on_disk(upload_dir)
    assert doc_rows(db, v["id"])["PAN_CARD"] in files_on_disk(upload_dir)


def test_same_pan_number_lower_case_needs_no_new_card(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], pan_number=" abcde1234f ")
    assert errors == {}


# ---------------------------------------------------------------------------
# Duplicates: only OTHER vendors count, soft-deleted ones included
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("email", ["accounts@acme.example", "ACCOUNTS@Acme.Example"])
def test_own_email_unchanged_or_case_changed_is_fine(db, make_conn, upload_dir, email):
    v = make_vendor(make_conn, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], email=email)
    assert errors == {}
    assert vendor["email"] == email


def test_own_gst_and_pan_unchanged_are_not_duplicates(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    _, errors = edit(make_conn, upload_dir, v["id"], gst_number=GST)
    assert errors == {}


@pytest.mark.parametrize("deleted", [False, True], ids=["active", "soft_deleted"])
def test_other_vendors_values_are_duplicates(db, make_conn, upload_dir, deleted):
    v = make_vendor(make_conn, upload_dir)
    insert_vendor_row(db, email="taken@x.example", pan="TAKEN1234T", gst=OTHER_GST,
                      deleted=deleted)
    before = snapshot(db, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"],
                     {"pan_card": PDF, "gst_certificate": PDF},
                     email="Taken@X.example", pan_number="TAKEN1234T", gst_number=OTHER_GST)
    assert errors == {
        "email": "This email is already registered.",
        "pan_number": "This PAN number is already registered.",
        "gst_number": "This GST number is already registered.",
    }
    assert snapshot(db, upload_dir) == before


def test_duplicate_caught_by_database_index(db, make_conn, upload_dir, monkeypatch):
    """A race: the friendly check passes, the UNIQUE index stops the update."""
    v = make_vendor(make_conn, upload_dir)
    insert_vendor_row(db, email="taken@x.example", pan="TAKEN1234T", deleted=True)
    before = snapshot(db, upload_dir)
    monkeypatch.setattr(vendors, "find_duplicates", lambda *a, **k: {})
    _, errors = edit(make_conn, upload_dir, v["id"], {"cancelled_cheque": PDF},
                     email="taken@x.example")
    assert errors == {"email": "This email is already registered."}
    assert snapshot(db, upload_dir) == before


# ---------------------------------------------------------------------------
# Failures: before commit nothing changes; after commit the data stays saved
# ---------------------------------------------------------------------------

def test_failure_before_commit_rolls_back_and_removes_new_files(
        db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "cancelled_cheque": PDF})
    before = snapshot(db, upload_dir)
    real_save = vendors.save_file

    def save_then_fail(directory, filename, data):
        # The new PAN card is written, then the cheque fails.
        if "CANCELLED_CHEQUE" in filename:
            raise OSError("disk full (simulated)")
        return real_save(directory, filename, data)

    monkeypatch.setattr(vendors, "save_file", save_then_fail)
    with pytest.raises(OSError, match="simulated"):
        edit(make_conn, upload_dir, v["id"], {"pan_card": PNG, "cancelled_cheque": JPG},
             name="Changed Name")
    # DB unchanged, old files still there, the new PAN card file removed.
    assert snapshot(db, upload_dir) == before


def test_failure_at_commit_rolls_back_and_removes_new_files(
        db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    conn = make_conn()

    def broken_commit():
        raise RuntimeError("commit failed (simulated)")

    monkeypatch.setattr(conn, "commit", broken_commit)
    with pytest.raises(RuntimeError, match="simulated"):
        update_vendor(conn, v["id"], valid_data(name="Changed Name"), {"pan_card": PNG},
                      upload_dir, now=LATER)
    assert snapshot(db, upload_dir) == before


def test_failure_deleting_old_file_after_commit_still_saves(
        db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    old = doc_rows(db, v["id"])["PAN_CARD"]

    def cannot_delete(directory, name):
        raise PermissionError("file in use (simulated)")

    monkeypatch.setattr(vendors, "delete_file", cannot_delete)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PNG},
                          name="Changed Name")
    assert errors == {}
    assert vendor["name"] == "Changed Name"
    new = doc_rows(db, v["id"])["PAN_CARD"]
    # Saved; the old file is left behind as a stray (known limit).
    assert sorted([old, new]) == files_on_disk(upload_dir)


def test_same_second_replace_asks_to_try_again(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "cancelled_cheque": PDF})
    # The cheque's new name is taken already (a replace in the same second).
    (upload_dir / f"{v['id']}_CANCELLED_CHEQUE_{LATER_STAMP}.jpg").write_bytes(b"other")
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"],
                          {"pan_card": PNG, "cancelled_cheque": JPG}, name="Changed Name")
    assert vendor is None
    assert errors == {"cancelled_cheque": TRY_AGAIN}
    # The new PAN card written before the clash is removed again.
    assert snapshot(db, upload_dir) == before


def test_same_second_replace_of_the_same_document(db, make_conn, upload_dir):
    # Created at NOW, replaced at NOW with the same type: same file name.
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PDF}, now=NOW)
    assert errors == {"pan_card": TRY_AGAIN}
    assert snapshot(db, upload_dir) == before


# ---------------------------------------------------------------------------
# Deadlock / lock-wait timeout: undo, then retry the whole call once
# ---------------------------------------------------------------------------

DEADLOCK = 1213
LOCK_WAIT_TIMEOUT = 1205


class _LockErrorCursor:
    """Wraps a real cursor; its documents INSERT/UPDATE raises MySQL error
    `code` while `state["left"]` > 0. That is where QA saw the real
    deadlock, after the vendor row was written and a file was saved."""

    def __init__(self, cur, code, state, upload_dir):
        self._cur, self._code, self._state, self._dir = cur, code, state, upload_dir

    def __enter__(self):
        self._cur.__enter__()
        return self

    def __exit__(self, *exc):
        return self._cur.__exit__(*exc)

    def execute(self, sql, args=None):
        if self._state["left"] > 0 and (
                sql.startswith("INSERT INTO documents") or sql.startswith("UPDATE documents")):
            self._state["left"] -= 1
            # What was on disk at the moment of the error: the new file.
            self._state["files_at_error"].append(files_on_disk(self._dir))
            raise pymysql.err.OperationalError(self._code, "simulated lock error")
        return self._cur.execute(sql, args)

    def __getattr__(self, name):
        return getattr(self._cur, name)


def lock_error_conn(make_conn, monkeypatch, upload_dir, code, times):
    """A connection whose documents writes fail with `code` the first `times` times."""
    conn = make_conn()
    state = {"left": times, "files_at_error": []}
    real_cursor = conn.cursor
    monkeypatch.setattr(
        conn, "cursor", lambda *a: _LockErrorCursor(real_cursor(*a), code, state, upload_dir)
    )
    return conn, state


@pytest.mark.parametrize("code", [DEADLOCK, LOCK_WAIT_TIMEOUT])
def test_create_retries_once_after_lock_error(db, make_conn, upload_dir, monkeypatch, code):
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, code, times=1)
    vendor, errors = create_vendor(conn, valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert errors == {}
    assert state["left"] == 0
    assert len(state["files_at_error"][0]) == 1  # the failed attempt had written its file
    assert count(db, "vendors") == 1
    # Only the retry's file is left, and it is the one the DB points at.
    assert files_on_disk(upload_dir) == list(doc_rows(db, vendor["id"]).values())


@pytest.mark.parametrize("code", [DEADLOCK, LOCK_WAIT_TIMEOUT])
def test_create_lock_error_twice_raises_and_leaves_nothing(
        db, make_conn, upload_dir, monkeypatch, code):
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, code, times=3)
    with pytest.raises(pymysql.err.OperationalError) as info:
        create_vendor(conn, valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert info.value.args[0] == code
    assert state["left"] == 1  # two attempts: retried once, not more
    assert count(db, "vendors") == 0
    assert count(db, "documents") == 0
    assert files_on_disk(upload_dir) == []


@pytest.mark.parametrize("code", [DEADLOCK, LOCK_WAIT_TIMEOUT])
def test_edit_retries_once_after_lock_error(db, make_conn, upload_dir, monkeypatch, code):
    v = make_vendor(make_conn, upload_dir)
    old = doc_rows(db, v["id"])["PAN_CARD"]
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, code, times=1)
    vendor, errors = update_vendor(conn, v["id"], valid_data(name="Changed Name"),
                                   {"pan_card": PNG}, upload_dir, now=LATER)
    assert errors == {}
    assert vendor["name"] == "Changed Name"
    assert state["left"] == 0
    assert len(state["files_at_error"][0]) == 2  # old card + the attempt's new one
    new = doc_rows(db, v["id"])["PAN_CARD"]
    assert new != old
    # Old file deleted after the commit; the failed attempt's file is gone.
    assert files_on_disk(upload_dir) == [new]


@pytest.mark.parametrize("code", [DEADLOCK, LOCK_WAIT_TIMEOUT])
def test_edit_lock_error_twice_raises_and_changes_nothing(
        db, make_conn, upload_dir, monkeypatch, code):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "cancelled_cheque": PDF})
    before = snapshot(db, upload_dir)
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, code, times=3)
    with pytest.raises(pymysql.err.OperationalError) as info:
        update_vendor(conn, v["id"], valid_data(name="Changed Name"),
                      {"pan_card": PNG, "cancelled_cheque": JPG}, upload_dir, now=LATER)
    assert info.value.args[0] == code
    assert state["left"] == 1
    assert snapshot(db, upload_dir) == before


def test_edit_retry_reruns_the_checks(db, make_conn, upload_dir, monkeypatch):
    """The retry starts from scratch: if the email was taken meanwhile, the
    retry reports it instead of trusting the first attempt's checks."""
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    conn, _ = lock_error_conn(make_conn, monkeypatch, upload_dir, DEADLOCK, times=1)
    real_find = vendors.find_duplicates
    calls = []

    def taken_before_the_retry(conn, clean, exclude_id=None):
        calls.append(1)
        if len(calls) == 2:
            # The first attempt was rolled back, so this insert does not
            # wait on its lock: someone else registers the email now.
            insert_vendor_row(db, email="new@x.example", pan="OTHER1234O")
        return real_find(conn, clean, exclude_id=exclude_id)

    monkeypatch.setattr(vendors, "find_duplicates", taken_before_the_retry)
    vendor, errors = update_vendor(conn, v["id"], valid_data(email="new@x.example"),
                                   {"pan_card": PNG}, upload_dir, now=LATER)
    assert len(calls) == 2
    assert vendor is None
    assert errors == {"email": "This email is already registered."}
    after_v, after_d, after_f = snapshot(db, upload_dir)
    assert after_f == before[2]
    assert after_d == before[1]


def test_other_operational_errors_are_not_retried(db, make_conn, upload_dir, monkeypatch):
    conn, state = lock_error_conn(make_conn, monkeypatch, upload_dir, 2013, times=2)
    with pytest.raises(pymysql.err.OperationalError):  # 2013 = "lost connection"
        create_vendor(conn, valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert state["left"] == 1  # one attempt only
    assert files_on_disk(upload_dir) == []


# ---------------------------------------------------------------------------
# Vendor deleted right after the edit's commit
# ---------------------------------------------------------------------------

def test_edit_vendor_deleted_after_commit_returns_saved_vendor(
        db, make_conn, upload_dir, monkeypatch):
    """Another request soft-deletes the vendor right after the edit commits
    (here: while the old PAN card is being removed). The edit WAS saved,
    so it returns the vendor as saved, never None."""
    v = make_vendor(make_conn, upload_dir)
    real_delete = vendors.delete_file

    def delete_file_then_vendor_gone(directory, name):
        with db.cursor() as cur:
            cur.execute("UPDATE vendors SET is_deleted = TRUE, deleted_at = NOW()"
                        " WHERE id = %s", (v["id"],))
        return real_delete(directory, name)

    monkeypatch.setattr(vendors, "delete_file", delete_file_then_vendor_gone)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PNG},
                          name="Changed Name")
    assert errors == {}
    assert vendor["id"] == v["id"]
    assert vendor["name"] == "Changed Name"
    new_doc = vendor["documents"][0]
    assert new_doc["doc_type"] == "PAN_CARD"
    assert new_doc["id"] == v["documents"][0]["id"]
    assert vendor_row(db, v["id"])["name"] == "Changed Name"
    assert vendor_row(db, v["id"])["is_deleted"] == 1


# ---------------------------------------------------------------------------
# Missing or deleted vendor
# ---------------------------------------------------------------------------

def test_edit_missing_vendor_raises_not_found(db, make_conn, upload_dir):
    with pytest.raises(VendorNotFound):
        edit(make_conn, upload_dir, 999999, {"pan_card": PDF})
    assert files_on_disk(upload_dir) == []


def test_edit_deleted_vendor_raises_not_found_even_with_bad_data(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    assert soft_delete_vendor(make_conn(), v["id"]) is True
    before = snapshot(db, upload_dir)
    with pytest.raises(VendorNotFound):
        edit(make_conn, upload_dir, v["id"], {"pan_card": PNG}, name="")
    assert snapshot(db, upload_dir) == before


# ---------------------------------------------------------------------------
# soft_delete_vendor
# ---------------------------------------------------------------------------

def test_soft_delete_keeps_rows_and_files(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "cancelled_cheque": JPG})
    docs = doc_rows(db, v["id"])
    files = files_on_disk(upload_dir)

    assert soft_delete_vendor(make_conn(), v["id"]) is True
    row = vendor_row(db, v["id"])
    assert row["is_deleted"] == 1
    assert isinstance(row["deleted_at"], datetime)
    assert doc_rows(db, v["id"]) == docs
    assert files_on_disk(upload_dir) == files
    assert get_vendor(db, v["id"]) is None


def test_soft_delete_twice_or_missing_is_false(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    assert soft_delete_vendor(make_conn(), v["id"]) is True
    first = vendor_row(db, v["id"])["deleted_at"]
    assert soft_delete_vendor(make_conn(), v["id"]) is False
    # deleted_at keeps the time of the first delete.
    assert vendor_row(db, v["id"])["deleted_at"] == first
    assert soft_delete_vendor(make_conn(), 999999) is False


def test_soft_delete_only_that_vendor(db, make_conn, upload_dir):
    a = make_vendor(make_conn, upload_dir)
    b = make_vendor(make_conn, upload_dir, email="b@b.example", pan_number="BBBBB1111B")
    soft_delete_vendor(make_conn(), a["id"])
    assert get_vendor(db, b["id"]) is not None
