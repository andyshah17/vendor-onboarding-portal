"""QA tests for T5: edit (update_vendor, PUT /vendors/{id}), soft delete
(soft_delete_vendor, DELETE /vendors/{id}) and GET /documents/{id} served
from memory.

Uses the developer's fixtures (conftest.py) and helpers: the MySQL TEST
database and a temporary uploads folder only.
"""

from __future__ import annotations

import re
import threading
import time
from datetime import datetime, timedelta

import pymysql
import pytest

import app.vendors as vendors
from app.files import MAX_FILE_SIZE
from app.vendors import (
    GST_CERT_NEW_NUMBER,
    GST_CERT_REQUIRED,
    GST_CERT_WITHOUT_NUMBER,
    PAN_CARD_NEW_NUMBER,
    TRY_AGAIN,
    VendorNotFound,
    soft_delete_vendor,
    update_vendor,
)
from tests.test_api_read import NOT_FOUND_DOC, NOT_FOUND_VENDOR, created
from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_vendors import JPG, PDF, PNG, files_on_disk, insert_vendor_row, valid_data
from tests.test_vendors_edit import (
    LATER,
    LATER_STAMP,
    doc_rows,
    edit,
    make_vendor,
    snapshot,
    vendor_row,
)

GST = "27ABCDE1234F1Z5"
OTHER_GST = "29ABCDE1234F1Z5"
DUP_EMAIL = "This email is already registered."
DUP_PAN = "This PAN number is already registered."
DUP_GST = "This GST number is already registered."
REQUIRED_TEXT = ["name", "email", "phone", "pan_number", "category",
                 "address", "city", "pincode"]


def put(client, vendor_id, data=None, **files):  # noqa: F811
    return client.put(f"/vendors/{vendor_id}",
                      data=data if data is not None else valid_data(), files=files)


def png(name="new.png", content=PNG):
    return (name, content, "image/png")


def full_vendor(make_conn, upload_dir):
    """Vendor with all three documents, GST set, created at NOW."""
    return make_vendor(make_conn, upload_dir,
                       {"pan_card": PDF, "gst_certificate": PDF, "cancelled_cheque": PDF},
                       gst_number=GST)


def referenced_files_exist(db, upload_dir):
    with db.cursor() as cur:
        cur.execute("SELECT file_path FROM documents")
        paths = [r["file_path"] for r in cur.fetchall()]
    return all((upload_dir / p).is_file() for p in paths), paths


# ---------------------------------------------------------------------------
# GST transitions (function level, fixed `now`)
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("start_gst,new_gst,files,expected_errors", [
    # none -> set
    ("", GST, {}, {"gst_certificate": GST_CERT_NEW_NUMBER}),
    ("", GST, {"gst_certificate": JPG}, {}),
    # set -> same (also lower case and padded = same after cleaning)
    (GST, GST, {}, {}),
    (GST, GST.lower(), {}, {}),
    (GST, f"  {GST}  ", {}, {}),
    (GST, GST, {"gst_certificate": PNG}, {}),
    # set -> different
    (GST, OTHER_GST, {}, {"gst_certificate": GST_CERT_NEW_NUMBER}),
    (GST, OTHER_GST, {"gst_certificate": PNG}, {}),
    # set -> cleared
    (GST, "", {}, {}),
    (GST, "   ", {}, {}),
    (GST, "", {"gst_certificate": PNG}, {"gst_certificate": GST_CERT_WITHOUT_NUMBER}),
    # none -> none with a certificate upload
    ("", "", {"gst_certificate": PNG}, {"gst_certificate": GST_CERT_WITHOUT_NUMBER}),
])
def test_gst_transitions(db, make_conn, upload_dir, start_gst, new_gst, files, expected_errors):
    start_files = {"pan_card": PDF}
    if start_gst:
        start_files["gst_certificate"] = PDF
    v = make_vendor(make_conn, upload_dir, start_files, gst_number=start_gst)
    before = snapshot(db, upload_dir)
    old_cert = doc_rows(db, v["id"]).get("GST_CERTIFICATE")

    vendor, errors = edit(make_conn, upload_dir, v["id"], files, gst_number=new_gst)
    assert errors == expected_errors
    if expected_errors:
        assert vendor is None
        assert snapshot(db, upload_dir) == before
        return

    rows = doc_rows(db, v["id"])
    on_disk = files_on_disk(upload_dir)
    cleaned = new_gst.strip().upper() or None
    assert vendor_row(db, v["id"])["gst_number"] == cleaned
    if cleaned is None:
        assert "GST_CERTIFICATE" not in rows
        assert old_cert is None or old_cert not in on_disk
    else:
        assert "GST_CERTIFICATE" in rows
        assert rows["GST_CERTIFICATE"] in on_disk
        if "gst_certificate" in files:
            assert (upload_dir / rows["GST_CERTIFICATE"]).read_bytes() == files["gst_certificate"]
            assert old_cert is None or old_cert not in on_disk
        else:
            assert rows["GST_CERTIFICATE"] == old_cert
    assert sorted(rows.values()) == on_disk  # no strays, nothing missing


@pytest.mark.parametrize("has_cert_on_file", [True, False])
def test_invalid_gst_typed_changes_nothing(db, make_conn, upload_dir, has_cert_on_file):
    start = {"pan_card": PDF, "gst_certificate": PDF} if has_cert_on_file else {"pan_card": PDF}
    v = make_vendor(make_conn, upload_dir, start, gst_number=GST if has_cert_on_file else "")
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"gst_certificate": PNG},
                          gst_number="NOT-A-GST")
    assert vendor is None
    assert "gst_number" in errors
    assert snapshot(db, upload_dir) == before


def test_invalid_gst_typed_without_any_cert_asks_for_both(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], {}, gst_number="12345")
    assert "gst_number" in errors
    assert errors.get("gst_certificate") == GST_CERT_REQUIRED


def test_gst_cleared_cert_file_already_missing_still_saves(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    (upload_dir / doc_rows(db, v["id"])["GST_CERTIFICATE"]).unlink()
    vendor, errors = edit(make_conn, upload_dir, v["id"], {}, gst_number="")
    assert errors == {}
    assert [d["doc_type"] for d in vendor["documents"]] == ["PAN_CARD"]


def test_gst_cleared_delete_file_fails_still_saves(db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)

    def cannot_delete(directory, name):
        raise PermissionError("locked (simulated)")

    monkeypatch.setattr(vendors, "delete_file", cannot_delete)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {}, gst_number="")
    assert errors == {}
    assert vendor_row(db, v["id"])["gst_number"] is None
    assert "GST_CERTIFICATE" not in doc_rows(db, v["id"])


# ---------------------------------------------------------------------------
# PAN rules
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("pan", ["abcde1234f", "ABCDE1234F", " AbCdE1234f ", "<b>ABCDE1234F</b>"])
def test_pan_same_after_cleaning_needs_no_new_card(db, make_conn, upload_dir, pan):
    v = make_vendor(make_conn, upload_dir)  # stored as ABCDE1234F
    before_files = files_on_disk(upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {}, pan_number=pan)
    assert errors == {}
    assert vendor["pan_number"] == "ABCDE1234F"
    assert files_on_disk(upload_dir) == before_files


def test_pan_changed_without_card_changes_nothing(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"cancelled_cheque": JPG},
                          pan_number="ZZZZZ9999Z", name="Other Name")
    assert vendor is None
    assert errors == {"pan_card": PAN_CARD_NEW_NUMBER}
    assert snapshot(db, upload_dir) == before


def test_pan_changed_with_bad_card_reports_file_error(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": b"MZ\x90\x00 exe"},
                     pan_number="ZZZZZ9999Z")
    assert set(errors) == {"pan_card"}
    assert snapshot(db, upload_dir) == before


# ---------------------------------------------------------------------------
# Duplicates against other vendors (incl. soft-deleted)
# ---------------------------------------------------------------------------

def test_take_other_vendors_email_any_case(db, make_conn, upload_dir):
    insert_vendor_row(db, email="b@x.example", pan="BBBBB1111B")
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {}, email="B@X.EXAMPLE")
    assert vendor is None
    assert errors == {"email": DUP_EMAIL}
    assert snapshot(db, upload_dir) == before


def test_take_soft_deleted_vendors_pan_with_new_card(db, make_conn, upload_dir):
    insert_vendor_row(db, email="gone@x.example", pan="DDDDD1111D", deleted=True)
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PNG},
                          pan_number="ddddd1111d")
    assert vendor is None
    assert errors == {"pan_number": DUP_PAN}
    assert snapshot(db, upload_dir) == before  # the new card was never written


def test_take_soft_deleted_vendors_gst_with_cert(db, make_conn, upload_dir):
    insert_vendor_row(db, email="gone@x.example", pan="DDDDD1111D", gst=OTHER_GST, deleted=True)
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"gst_certificate": PNG},
                          gst_number=OTHER_GST.lower())
    assert vendor is None
    assert errors == {"gst_number": DUP_GST}
    assert snapshot(db, upload_dir) == before


def test_own_email_case_change_is_fine(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {}, email="ACCOUNTS@Acme.Example")
    assert errors == {}
    assert vendor["email"].lower() == "accounts@acme.example"


def test_two_vendors_swap_emails_blocked(db, make_conn, upload_dir):
    a = make_vendor(make_conn, upload_dir)
    b = make_vendor(make_conn, upload_dir, {"pan_card": PNG},
                    email="b@x.example", pan_number="BBBBB1111B")
    _, errors = edit(make_conn, upload_dir, a["id"], {}, email="b@x.example")
    assert errors == {"email": DUP_EMAIL}
    _, errors = edit(make_conn, upload_dir, b["id"], {}, email="accounts@acme.example",
                     pan_number="BBBBB1111B")
    assert errors == {"email": DUP_EMAIL}


# ---------------------------------------------------------------------------
# Replace all three at once; same-second clash
# ---------------------------------------------------------------------------

def test_replace_all_three_documents(db, make_conn, upload_dir):
    v = full_vendor(make_conn, upload_dir)
    old = doc_rows(db, v["id"])
    vendor, errors = edit(make_conn, upload_dir, v["id"],
                          {"pan_card": PNG, "gst_certificate": JPG, "cancelled_cheque": PNG},
                          gst_number=GST)
    assert errors == {}
    new = doc_rows(db, v["id"])
    assert set(new) == {"PAN_CARD", "GST_CERTIFICATE", "CANCELLED_CHEQUE"}
    assert files_on_disk(upload_dir) == sorted(new.values())
    assert set(old.values()).isdisjoint(files_on_disk(upload_dir))
    assert all(LATER_STAMP in name for name in new.values())
    assert (upload_dir / new["GST_CERTIFICATE"]).read_bytes() == JPG
    # Same document ids as before (rows updated, not re-inserted).
    assert [d["id"] for d in vendor["documents"]] == [d["id"] for d in v["documents"]]


def test_same_second_second_replace_changes_nothing(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    _, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PNG})
    assert errors == {}
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PNG + b"2"},
                          name="Second Edit Name")
    assert vendor is None
    assert errors == {"pan_card": TRY_AGAIN}
    assert snapshot(db, upload_dir) == before
    assert (upload_dir / doc_rows(db, v["id"])["PAN_CARD"]).read_bytes() == PNG


def test_same_second_clash_on_added_document(db, make_conn, upload_dir):
    """A stray file already holds the name a NEW (inserted) document would get."""
    v = make_vendor(make_conn, upload_dir)
    stray = upload_dir / f"{v['id']}_CANCELLED_CHEQUE_{LATER_STAMP}.jpg"
    stray.write_bytes(b"stray")
    before = snapshot(db, upload_dir)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {"pan_card": PNG,
                                                          "cancelled_cheque": JPG})
    assert vendor is None
    assert errors == {"cancelled_cheque": TRY_AGAIN}
    assert snapshot(db, upload_dir) == before
    assert stray.read_bytes() == b"stray"


# ---------------------------------------------------------------------------
# Injected failures at each SQL step and at commit
# ---------------------------------------------------------------------------

class _FailingCursor:
    def __init__(self, inner, pattern):
        self._inner = inner
        self._pattern = pattern

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self._inner.close()
        return False

    def execute(self, sql, args=None):
        if re.search(self._pattern, sql):
            raise pymysql.err.OperationalError(2013, "Lost connection (simulated)")
        return self._inner.execute(sql, args)

    def __getattr__(self, name):
        return getattr(self._inner, name)


class _FailingConn:
    def __init__(self, conn, pattern):
        self._conn = conn
        self._pattern = pattern

    def cursor(self, *a, **kw):
        return _FailingCursor(self._conn.cursor(*a, **kw), self._pattern)

    def __getattr__(self, name):
        return getattr(self._conn, name)


@pytest.mark.parametrize("pattern", [
    r"^UPDATE vendors",
    r"^UPDATE documents",
    r"^INSERT INTO documents",
    r"^DELETE FROM documents",
])
def test_failure_at_each_sql_step_leaves_old_state(db, make_conn, upload_dir, pattern):
    # PAN + GST cert on file, no cheque. The edit replaces the PAN card
    # (UPDATE documents), adds a cheque (INSERT) and clears the GST (DELETE).
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    before = snapshot(db, upload_dir)
    conn = _FailingConn(make_conn(), pattern)
    with pytest.raises(pymysql.err.OperationalError, match="simulated"):
        update_vendor(conn, v["id"], valid_data(name="Changed", gst_number=""),
                      {"pan_card": PNG, "cancelled_cheque": JPG}, upload_dir, now=LATER)
    assert snapshot(db, upload_dir) == before


def test_failure_at_commit_with_gst_clear_leaves_old_state(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    before = snapshot(db, upload_dir)
    conn = make_conn()

    def broken_commit():
        raise pymysql.err.OperationalError(2013, "commit lost (simulated)")

    conn.commit = broken_commit
    with pytest.raises(pymysql.err.OperationalError, match="simulated"):
        update_vendor(conn, v["id"], valid_data(gst_number=""),
                      {"pan_card": PNG, "cancelled_cheque": JPG}, upload_dir, now=LATER)
    assert snapshot(db, upload_dir) == before


def test_failed_edit_releases_lock(db, make_conn, upload_dir):
    """After a failed edit the same vendor can be edited again right away."""
    v = make_vendor(make_conn, upload_dir)
    conn = _FailingConn(make_conn(), r"^UPDATE vendors")
    with pytest.raises(pymysql.err.OperationalError):
        update_vendor(conn, v["id"], valid_data(), {}, upload_dir, now=LATER)
    vendor, errors = edit(make_conn, upload_dir, v["id"], {}, name="After Failure")
    assert errors == {}
    assert vendor["name"] == "After Failure"


# ---------------------------------------------------------------------------
# Concurrency (separate connections, threads)
# ---------------------------------------------------------------------------

def _run(target, *args):
    box = {}

    def wrapper():
        try:
            box["result"] = target(*args)
        except BaseException as exc:  # noqa: BLE001
            box["error"] = exc

    t = threading.Thread(target=wrapper, daemon=True)
    t.start()
    return t, box


def _blocking_save(monkeypatch, gate, entered, only_first=True):
    real_save = vendors.save_file
    calls = {"n": 0}

    def save(directory, filename, data):
        calls["n"] += 1
        if calls["n"] == 1 or not only_first:
            entered.set()
            assert gate.wait(20)
        return real_save(directory, filename, data)

    monkeypatch.setattr(vendors, "save_file", save)


def test_two_concurrent_pan_replacements(db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    old = doc_rows(db, v["id"])["PAN_CARD"]
    gate, entered = threading.Event(), threading.Event()
    _blocking_save(monkeypatch, gate, entered)

    t1, r1 = _run(update_vendor, make_conn(), v["id"], valid_data(name="First"),
                  {"pan_card": PNG}, upload_dir, LATER)
    assert entered.wait(10)
    t2, r2 = _run(update_vendor, make_conn(), v["id"], valid_data(name="Second"),
                  {"pan_card": JPG}, upload_dir, LATER + timedelta(seconds=1))
    time.sleep(0.5)
    assert t2.is_alive(), "second edit should wait for the first one's row lock"
    gate.set()
    t1.join(30)
    t2.join(30)
    assert "error" not in r1 and "error" not in r2, (r1, r2)
    assert r1["result"][1] == {} and r2["result"][1] == {}

    rows = doc_rows(db, v["id"])
    assert vendor_row(db, v["id"])["name"] == "Second"
    assert (upload_dir / rows["PAN_CARD"]).read_bytes() == JPG
    assert files_on_disk(upload_dir) == [rows["PAN_CARD"]]
    assert old not in files_on_disk(upload_dir)


def test_concurrent_same_second_replacements_one_tries_again(db, make_conn, upload_dir,
                                                            monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    gate, entered = threading.Event(), threading.Event()
    _blocking_save(monkeypatch, gate, entered)
    t1, r1 = _run(update_vendor, make_conn(), v["id"], valid_data(),
                  {"pan_card": PNG}, upload_dir, LATER)
    assert entered.wait(10)
    t2, r2 = _run(update_vendor, make_conn(), v["id"], valid_data(),
                  {"pan_card": PNG + b"x"}, upload_dir, LATER)
    gate.set()
    t1.join(30)
    t2.join(30)
    assert r1["result"][1] == {}
    assert r2["result"] == (None, {"pan_card": TRY_AGAIN})
    ok, paths = referenced_files_exist(db, upload_dir)
    assert ok
    assert files_on_disk(upload_dir) == sorted(paths)
    assert (upload_dir / paths[0]).read_bytes() == PNG


def test_delete_waits_for_running_edit(db, make_conn, upload_dir, monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    old = doc_rows(db, v["id"])["PAN_CARD"]
    gate, entered = threading.Event(), threading.Event()
    _blocking_save(monkeypatch, gate, entered)
    t1, r1 = _run(update_vendor, make_conn(), v["id"], valid_data(name="Edited"),
                  {"pan_card": PNG}, upload_dir, LATER)
    assert entered.wait(10)
    t2, r2 = _run(soft_delete_vendor, make_conn(), v["id"])
    time.sleep(0.5)
    assert t2.is_alive(), "delete should wait for the edit's row lock"
    gate.set()
    t1.join(30)
    t2.join(30)
    assert "error" not in r1 and "error" not in r2, (r1, r2)
    assert r2["result"] is True
    row = vendor_row(db, v["id"])
    assert row["is_deleted"] == 1 and row["name"] == "Edited"
    ok, paths = referenced_files_exist(db, upload_dir)
    assert ok
    assert old not in files_on_disk(upload_dir)


def test_edit_waits_for_uncommitted_delete_then_404(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before_files = snapshot(db, upload_dir)[2]
    deleter = make_conn()
    with deleter.cursor() as cur:
        cur.execute("UPDATE vendors SET is_deleted = TRUE, deleted_at = NOW() WHERE id = %s",
                    (v["id"],))
    t, r = _run(update_vendor, make_conn(), v["id"], valid_data(name="Too Late"),
                {"pan_card": PNG}, upload_dir, LATER)
    time.sleep(0.5)
    assert t.is_alive()
    deleter.commit()
    t.join(30)
    assert isinstance(r.get("error"), VendorNotFound), r
    assert vendor_row(db, v["id"])["name"] == "Acme Traders"
    assert snapshot(db, upload_dir)[2] == before_files


def test_concurrent_edits_to_same_new_email(db, make_conn, upload_dir, monkeypatch):
    a = make_vendor(make_conn, upload_dir)
    b = make_vendor(make_conn, upload_dir, {"pan_card": PNG},
                    email="b@x.example", pan_number="BBBBB1111B")
    gate, entered = threading.Event(), threading.Event()
    _blocking_save(monkeypatch, gate, entered)
    # A has run its UPDATE (email taken, not yet committed) and waits in save_file.
    t1, r1 = _run(update_vendor, make_conn(), a["id"], valid_data(email="new@x.example"),
                  {"cancelled_cheque": JPG}, upload_dir, LATER)
    assert entered.wait(10)
    t2, r2 = _run(update_vendor, make_conn(), b["id"],
                  valid_data(email="NEW@x.example", pan_number="BBBBB1111B"),
                  {}, upload_dir, LATER)
    time.sleep(0.5)
    gate.set()
    t1.join(30)
    t2.join(30)
    assert r1.get("result", (None, None))[1] == {}, r1
    assert r2.get("result") == (None, {"email": DUP_EMAIL}), r2
    assert vendor_row(db, b["id"])["email"] == "b@x.example"


# ---------------------------------------------------------------------------
# PUT /vendors/{id} over HTTP
# ---------------------------------------------------------------------------

def api_snapshot(db, upload_dir):
    return snapshot(db, upload_dir)


@pytest.mark.parametrize("missing", REQUIRED_TEXT)
def test_put_missing_field_422_nothing_changed(client, db, upload_dir, missing):  # noqa: F811
    v = created(client)
    before = api_snapshot(db, upload_dir)
    data = valid_data(name="Changed Name")
    del data[missing]
    if missing == "name":
        data["city"] = "Changed City"
    resp = put(client, v["id"], data, cancelled_cheque=png())
    assert resp.status_code == 422
    assert missing in resp.json()["errors"]
    assert api_snapshot(db, upload_dir) == before


def test_put_extra_fields_ignored(client, db, upload_dir):  # noqa: F811
    v = created(client)
    other = created(client, email="o@x.example", pan_number="OOOOO1111O")
    data = valid_data(name="Extra Fields")
    data.update({"id": str(other["id"]), "is_deleted": "1", "deleted_at": "2026-01-01",
                 "created_at": "2000-01-01 00:00:00", "updated_at": "2000-01-01 00:00:00",
                 "vendor_id": str(other["id"])})
    resp = put(client, v["id"], data)
    assert resp.status_code == 200
    assert resp.json()["id"] == v["id"]
    row = vendor_row(db, v["id"])
    assert row["is_deleted"] == 0 and row["deleted_at"] is None
    assert row["created_at"].year != 2000
    assert vendor_row(db, other["id"])["name"] == "Acme Traders"


def test_put_updated_at_changes_created_at_does_not(client, db):  # noqa: F811
    v = created(client)
    old = datetime(2020, 1, 1, 0, 0, 0)
    with db.cursor() as cur:
        cur.execute("UPDATE vendors SET created_at = %s, updated_at = %s WHERE id = %s",
                    (old, old, v["id"]))
    resp = put(client, v["id"], valid_data(name="Touched"))
    assert resp.status_code == 200
    row = vendor_row(db, v["id"])
    assert row["created_at"] == old
    assert row["updated_at"] > old
    body = resp.json()
    assert body["created_at"].startswith("2020-01-01")
    assert not body["updated_at"].startswith("2020-01-01")


def test_put_response_shape_matches_get(client, db):  # noqa: F811
    v = created(client)
    resp = put(client, v["id"], valid_data(name="Shape Check"), cancelled_cheque=png())
    assert resp.status_code == 200
    assert resp.json() == client.get(f"/vendors/{v['id']}").json()


def test_put_json_body_is_422_nothing_changed(client, db, upload_dir):  # noqa: F811
    v = created(client)
    before = api_snapshot(db, upload_dir)
    resp = client.put(f"/vendors/{v['id']}", json=valid_data(name="Json"))
    assert resp.status_code == 422
    assert "errors" in resp.json()
    assert api_snapshot(db, upload_dir) == before


def test_put_html_in_name_is_stripped(client, db):  # noqa: F811
    v = created(client)
    resp = put(client, v["id"], valid_data(name="<script>alert(1)</script>Acme <b>Ltd</b>"))
    # Sanitize first: tags are stripped, never stored.
    assert resp.status_code in (200, 422)
    assert "<" not in vendor_row(db, v["id"])["name"]
    if resp.status_code == 200:
        assert "<" not in resp.json()["name"]


@pytest.mark.parametrize("bad_file,field_type", [
    (("evil.pdf", b"MZ\x90\x00\x03 windows exe", "application/pdf"), "exe as pdf"),
    (("notes.png", b"just some text\n", "image/png"), "txt as png"),
    (("empty.pdf", b"", "application/pdf"), "empty"),
    (("noext", b"plain", "application/octet-stream"), "no extension"),
    (("big.PNG", PNG + b"\0" * (MAX_FILE_SIZE + 1 - len(PNG)), "image/png"), "2 MB + 1"),
])
def test_put_bad_replacement_old_file_untouched(client, db, upload_dir, bad_file, field_type):  # noqa: F811
    v = created(client)
    before = api_snapshot(db, upload_dir)
    resp = put(client, v["id"], valid_data(name="Should Not Save"), pan_card=bad_file)
    assert resp.status_code == 422, field_type
    assert set(resp.json()["errors"]) == {"pan_card"}
    assert api_snapshot(db, upload_dir) == before


def test_put_replacement_exactly_2mb_accepted(client, db, upload_dir):  # noqa: F811
    v = created(client)
    content = PNG + b"\0" * (MAX_FILE_SIZE - len(PNG))
    assert len(content) == MAX_FILE_SIZE
    resp = put(client, v["id"], pan_card=("exact.PNG", content, "image/png"))
    assert resp.status_code == 200
    doc_id = resp.json()["documents"][0]["id"]
    assert client.get(f"/documents/{doc_id}").content == content


def test_put_jpg_disguised_as_pdf_stored_by_real_type(client, db, upload_dir):  # noqa: F811
    v = created(client)
    resp = put(client, v["id"], cancelled_cheque=("cheque.pdf", JPG, "application/pdf"))
    assert resp.status_code == 200
    doc = resp.json()["documents"][-1]
    got = client.get(f"/documents/{doc['id']}")
    assert got.headers["content-type"] == "image/jpeg"
    assert any(n.endswith(".jpg") and "CANCELLED_CHEQUE" in n for n in files_on_disk(upload_dir))


@pytest.mark.parametrize("make_bad", [
    lambda i: "".join(chr(0x0966 + int(c)) for c in str(i)),  # Devanagari digits
    lambda i: f"+{i}",
    lambda i: f"{i}.0",
    lambda i: f"{i}%20",
    lambda i: f"{i};",
])
def test_put_and_delete_disguised_ids_404(client, db, upload_dir, make_bad):  # noqa: F811
    v = created(client)
    before = api_snapshot(db, upload_dir)
    bad = make_bad(v["id"])
    resp = put(client, bad, valid_data(name="Hacked"), pan_card=png())
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR
    resp = client.delete(f"/vendors/{bad}")
    assert resp.status_code == 404
    assert api_snapshot(db, upload_dir) == before


def test_put_takes_other_vendors_gst_422_no_file(client, db, upload_dir):  # noqa: F811
    other = post(client, valid_data(email="o@x.example", pan_number="OOOOO1111O",
                                    gst_number=GST),
                 pan_card=pdf(), gst_certificate=pdf())
    assert other.status_code == 201
    v = created(client)
    before = api_snapshot(db, upload_dir)
    resp = put(client, v["id"], valid_data(gst_number=GST.lower()),
               gst_certificate=png())
    assert resp.status_code == 422
    assert resp.json() == {"errors": {"gst_number": DUP_GST}}
    assert api_snapshot(db, upload_dir) == before


def test_put_vendor_deleted_after_commit_does_not_return_null(
        client, db, upload_dir, monkeypatch):  # noqa: F811
    """The edit commits, then another request soft-deletes the vendor before
    the edit re-reads it. The answer must be a vendor JSON or a 404, never
    a 200 with an empty/null body."""
    v = created(client)
    real_delete = vendors.delete_file

    def delete_then_vendor_gone(directory, name):
        with db.cursor() as cur:
            cur.execute("UPDATE vendors SET is_deleted = TRUE, deleted_at = NOW()"
                        " WHERE id = %s", (v["id"],))
        return real_delete(directory, name)

    monkeypatch.setattr(vendors, "delete_file", delete_then_vendor_gone)
    resp = put(client, v["id"], valid_data(name="Raced"), pan_card=png())
    assert resp.status_code in (200, 404)
    if resp.status_code == 200:
        body = resp.json()
        assert isinstance(body, dict) and body.get("id") == v["id"], resp.text
    else:
        assert resp.json() == NOT_FOUND_VENDOR


# ---------------------------------------------------------------------------
# DELETE /vendors/{id}
# ---------------------------------------------------------------------------

def test_delete_changes_only_delete_columns(client, db, upload_dir):  # noqa: F811
    v = post(client, valid_data(gst_number=GST), pan_card=pdf(),
             gst_certificate=png(), cancelled_cheque=("c.jpg", JPG, "image/jpeg")).json()
    before_v, before_d, before_f = api_snapshot(db, upload_dir)
    resp = client.delete(f"/vendors/{v['id']}")
    assert resp.status_code == 204
    assert resp.content == b""
    after_v, after_d, after_f = api_snapshot(db, upload_dir)
    assert after_d == before_d
    assert after_f == before_f
    skip = {"is_deleted", "deleted_at", "updated_at"}
    assert {k: x for k, x in after_v[0].items() if k not in skip} == \
        {k: x for k, x in before_v[0].items() if k not in skip}
    assert after_v[0]["is_deleted"] == 1 and after_v[0]["deleted_at"] is not None
    for doc in v["documents"]:
        got = client.get(f"/documents/{doc['id']}")
        assert got.status_code == 404
        assert got.json() == NOT_FOUND_DOC


def test_second_delete_keeps_first_deleted_at(client, db):  # noqa: F811
    v = created(client)
    assert client.delete(f"/vendors/{v['id']}").status_code == 204
    first = datetime(2026, 12, 1, 8, 0, 0)
    with db.cursor() as cur:
        cur.execute("UPDATE vendors SET deleted_at = %s WHERE id = %s", (first, v["id"]))
    assert client.delete(f"/vendors/{v['id']}").status_code == 404
    assert vendor_row(db, v["id"])["deleted_at"] == first


def test_edit_right_after_delete_is_404_nothing_changed(client, db, upload_dir):  # noqa: F811
    v = created(client)
    assert client.delete(f"/vendors/{v['id']}").status_code == 204
    before = api_snapshot(db, upload_dir)
    resp = put(client, v["id"], valid_data(name="Zombie"), pan_card=png())
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR
    assert api_snapshot(db, upload_dir) == before


@pytest.mark.parametrize("bad", ["0", "abc", "9" * 5000, "4294967296", "-0", "0x1"])
def test_delete_bad_ids_404(client, db, bad):  # noqa: F811
    created(client)
    resp = client.delete(f"/vendors/{bad}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR
    assert client.get("/vendors").json()["total"] == 1


def test_deleted_vendor_values_block_other_vendors_edit(client, db, upload_dir):  # noqa: F811
    gone = post(client, valid_data(email="gone@x.example", pan_number="GGGGG1111G",
                                   gst_number=GST),
                pan_card=pdf(), gst_certificate=pdf()).json()
    assert client.delete(f"/vendors/{gone['id']}").status_code == 204
    v = created(client)
    resp = put(client, v["id"], valid_data(email="GONE@x.example", pan_number="ggggg1111g",
                                           gst_number=GST),
               pan_card=png(), gst_certificate=png())
    assert resp.status_code == 422
    assert resp.json()["errors"] == {"email": DUP_EMAIL, "pan_number": DUP_PAN,
                                     "gst_number": DUP_GST}


def test_delete_does_not_affect_other_vendor_documents(client, db):  # noqa: F811
    a = created(client)
    b = created(client, email="b@x.example", pan_number="BBBBB1111B")
    assert client.delete(f"/vendors/{a['id']}").status_code == 204
    doc = b["documents"][0]["id"]
    assert client.get(f"/documents/{doc}").status_code == 200
    assert [x["id"] for x in client.get("/vendors").json()["items"]] == [b["id"]]


# ---------------------------------------------------------------------------
# GET /documents/{id} after edits
# ---------------------------------------------------------------------------

def test_document_after_replace_same_id_new_file_headers(client, db, upload_dir):  # noqa: F811
    v = created(client)
    doc_id = v["documents"][0]["id"]
    resp = put(client, v["id"], pan_card=png())
    assert resp.status_code == 200
    assert resp.json()["documents"][0]["id"] == doc_id
    name = doc_rows(db, v["id"])["PAN_CARD"]
    assert name.endswith(".png")

    got = client.get(f"/documents/{doc_id}")
    assert got.status_code == 200
    assert got.content == PNG
    assert got.headers["content-type"] == "image/png"
    assert got.headers["x-content-type-options"] == "nosniff"
    assert got.headers["content-disposition"] == f'inline; filename="{name}"'

    got = client.get(f"/documents/{doc_id}", params={"download": "TRUE"})
    assert got.headers["content-disposition"] == f'attachment; filename="{name}"'


def test_document_gst_cert_after_gst_cleared_404(client, db, upload_dir):  # noqa: F811
    v = post(client, valid_data(gst_number=GST), pan_card=pdf(), gst_certificate=png()).json()
    cert_id = v["documents"][1]["id"]
    assert client.get(f"/documents/{cert_id}").status_code == 200
    resp = put(client, v["id"], valid_data(gst_number=""))
    assert resp.status_code == 200
    assert [d["doc_type"] for d in resp.json()["documents"]] == ["PAN_CARD"]
    got = client.get(f"/documents/{cert_id}")
    assert got.status_code == 404
    assert got.json() == NOT_FOUND_DOC
    assert len(files_on_disk(upload_dir)) == 1


def test_document_file_removed_from_disk_404_not_500(client, db, upload_dir):  # noqa: F811
    v = created(client)
    doc_id = v["documents"][0]["id"]
    for f in upload_dir.iterdir():
        f.unlink()
    got = client.get(f"/documents/{doc_id}")
    assert got.status_code == 404
    assert got.json() == NOT_FOUND_DOC


def test_document_path_replaced_by_folder_404(client, db, upload_dir):  # noqa: F811
    v = created(client)
    doc_id = v["documents"][0]["id"]
    name = doc_rows(db, v["id"])["PAN_CARD"]
    (upload_dir / name).unlink()
    (upload_dir / name).mkdir()
    got = client.get(f"/documents/{doc_id}")
    assert got.status_code == 404


def test_document_read_error_404(client, db, upload_dir, monkeypatch):  # noqa: F811
    v = created(client)
    doc_id = v["documents"][0]["id"]
    from pathlib import Path

    def broken_read(self):
        raise PermissionError("locked (simulated)")

    monkeypatch.setattr(Path, "read_bytes", broken_read)
    got = client.get(f"/documents/{doc_id}")
    assert got.status_code == 404
    assert got.json() == NOT_FOUND_DOC
