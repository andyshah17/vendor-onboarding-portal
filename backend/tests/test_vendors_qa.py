"""QA tests for app/vendors.py: create_vendor() (task T3). Written by the QA tester.

Tests the contract approved for T3 against the MySQL TEST database
(fixtures from conftest.py). A failing test here is a finding, not
something to fix by changing the assertion.
"""

from __future__ import annotations

import threading
from datetime import datetime

import pymysql
import pytest

import app.vendors as vendors
from app.vendors import create_vendor
from tests.test_vendors import (
    JPG,
    NOW,
    PDF,
    PNG,
    STAMP,
    count,
    files_on_disk,
    insert_vendor_row,
    valid_data,
)

MB2 = 2 * 1024 * 1024
GST = "27ABCDE1234F1Z5"


def assert_nothing_written(db, upload_dir):
    assert count(db, "vendors") == 0
    assert count(db, "documents") == 0
    assert files_on_disk(upload_dir) == []


def stored(db, column):
    with db.cursor() as cur:
        cur.execute(f"SELECT {column} FROM vendors")
        return cur.fetchone()[column]


# ---------------------------------------------------------------------------
# Duplicates: case, spaces, soft-deleted holders
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("deleted", [False, True], ids=["active", "soft_deleted"])
@pytest.mark.parametrize(
    "typed",
    ["ACCOUNTS@ACME.EXAMPLE", "  accounts@acme.example  ", "\taccounts@Acme.Example\n",
     "<b>accounts@acme.example</b>"],
    ids=["upper", "spaces", "tab_newline", "html_wrapped"],
)
def test_duplicate_email_variants(db, make_conn, upload_dir, typed, deleted):
    insert_vendor_row(db, email="accounts@acme.example", pan="ZZZZZ9999Z", deleted=deleted)
    vendor, errors = create_vendor(
        make_conn(), valid_data(email=typed), {"pan_card": PDF}, upload_dir
    )
    assert vendor is None
    assert errors == {"email": "This email is already registered."}
    assert count(db, "vendors") == 1
    assert files_on_disk(upload_dir) == []


@pytest.mark.parametrize("deleted", [False, True], ids=["active", "soft_deleted"])
@pytest.mark.parametrize("typed", ["abcde1234f", " AbCdE1234F ", "ABCDE1234F\n"])
def test_duplicate_pan_variants(db, make_conn, upload_dir, typed, deleted):
    insert_vendor_row(db, email="other@x.example", pan="ABCDE1234F", deleted=deleted)
    vendor, errors = create_vendor(
        make_conn(), valid_data(pan_number=typed), {"pan_card": PDF}, upload_dir
    )
    assert vendor is None
    assert errors == {"pan_number": "This PAN number is already registered."}
    assert count(db, "vendors") == 1


@pytest.mark.parametrize("deleted", [False, True], ids=["active", "soft_deleted"])
@pytest.mark.parametrize("typed", ["27abcde1234f1z5", " 27AbCdE1234F1z5 "])
def test_duplicate_gst_variants(db, make_conn, upload_dir, typed, deleted):
    insert_vendor_row(db, email="other@x.example", pan="ZZZZZ9999Z", gst=GST, deleted=deleted)
    vendor, errors = create_vendor(
        make_conn(),
        valid_data(gst_number=typed),
        {"pan_card": PDF, "gst_certificate": PDF},
        upload_dir,
    )
    assert vendor is None
    assert errors == {"gst_number": "This GST number is already registered."}
    assert files_on_disk(upload_dir) == []


def test_duplicate_plus_validation_errors_together(db, make_conn, upload_dir):
    insert_vendor_row(db, email="accounts@acme.example", pan="ZZZZZ9999Z", deleted=True)
    _, errors = create_vendor(
        make_conn(), valid_data(phone="12345"), {}, upload_dir
    )
    assert set(errors) == {"email", "phone", "pan_card"}
    assert count(db, "vendors") == 1


def test_invalid_email_is_not_looked_up_as_duplicate(db, make_conn, upload_dir):
    _, errors = create_vendor(make_conn(), valid_data(email="nope"), {"pan_card": PDF}, upload_dir)
    assert errors == {"email": "Enter a valid email address."}


# ---------------------------------------------------------------------------
# Race: two creates with the same email at the same moment
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "field, second",
    [
        ("email", {"email": "ACCOUNTS@acme.example", "pan_number": "QQQQQ1111Q",
                   "gst_number": "29QQQQQ1111Q1Z5"}),
        ("pan_number", {"email": "second@acme.example", "gst_number": "29QQQQQ1111Q1Z5"}),
        ("gst_number", {"email": "second@acme.example", "pan_number": "QQQQQ1111Q"}),
    ],
)
def test_concurrent_creates_one_wins_one_gets_field_error(
    db, make_conn, upload_dir, monkeypatch, field, second
):
    """Both requests pass the friendly check (barrier), then race to INSERT."""
    real_find = vendors.find_duplicates
    barrier = threading.Barrier(2, timeout=15)

    def find_then_wait(conn, clean):
        found = real_find(conn, clean)
        barrier.wait()
        return found

    monkeypatch.setattr(vendors, "find_duplicates", find_then_wait)

    conns = [make_conn(), make_conn()]
    base = valid_data(gst_number=GST)
    payloads = [base, {**base, **second}]
    results: list = [None, None]

    def run(i):
        try:
            results[i] = create_vendor(
                conns[i],
                payloads[i],
                {"pan_card": PDF, "gst_certificate": PNG, "cancelled_cheque": JPG},
                upload_dir,
                now=NOW,
            )
        except BaseException as exc:  # noqa: BLE001 - recorded and asserted below
            results[i] = exc

    threads = [threading.Thread(target=run, args=(i,)) for i in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)
    assert not any(t.is_alive() for t in threads)

    for r in results:
        assert not isinstance(r, BaseException), repr(r)
    oks = [r for r in results if r[1] == {}]
    fails = [r for r in results if r[1] != {}]
    assert len(oks) == 1 and len(fails) == 1
    assert fails[0] == (None, {field: vendors.UNIQUE_FIELDS[field]})

    winner = oks[0][0]
    assert count(db, "vendors") == 1
    assert count(db, "documents") == 3
    vid = winner["id"]
    assert files_on_disk(upload_dir) == sorted([
        f"{vid}_PAN_CARD_{STAMP}.pdf",
        f"{vid}_GST_CERTIFICATE_{STAMP}.png",
        f"{vid}_CANCELLED_CHEQUE_{STAMP}.jpg",
    ])


# ---------------------------------------------------------------------------
# Failures after the vendor insert: nothing in DB, nothing on disk
# ---------------------------------------------------------------------------

class _FlakyCursor:
    def __init__(self, cur, owner):
        self._cur = cur
        self._owner = owner

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self._cur.close()
        return False

    def execute(self, sql, args=None):
        if sql.lstrip().upper().startswith("INSERT INTO DOCUMENTS"):
            self._owner.doc_inserts += 1
            if self._owner.doc_inserts == self._owner.fail_doc_insert:
                raise self._owner.doc_error
        return self._cur.execute(sql, args)

    def __getattr__(self, name):
        return getattr(self._cur, name)


class FlakyConn:
    """Wraps a real connection and fails on demand."""

    def __init__(self, conn, *, fail_doc_insert=None, doc_error=None, fail_commit=False):
        self._conn = conn
        self.fail_doc_insert = fail_doc_insert
        self.doc_error = doc_error or pymysql.err.OperationalError(2013, "Lost connection (simulated)")
        self.fail_commit = fail_commit
        self.doc_inserts = 0

    def cursor(self):
        return _FlakyCursor(self._conn.cursor(), self)

    def commit(self):
        if self.fail_commit:
            raise pymysql.err.OperationalError(2013, "Lost connection during commit (simulated)")
        return self._conn.commit()

    def __getattr__(self, name):
        return getattr(self._conn, name)


ALL_THREE = {"pan_card": PDF, "gst_certificate": PNG, "cancelled_cheque": JPG}


@pytest.mark.parametrize("nth", [1, 2, 3])
def test_failure_at_nth_document_insert_leaves_nothing(db, make_conn, upload_dir, nth):
    conn = FlakyConn(make_conn(), fail_doc_insert=nth)
    with pytest.raises(pymysql.err.OperationalError, match="simulated"):
        create_vendor(conn, valid_data(gst_number=GST), dict(ALL_THREE), upload_dir, now=NOW)
    assert_nothing_written(db, upload_dir)


def test_failure_at_commit_leaves_nothing(db, make_conn, upload_dir):
    conn = FlakyConn(make_conn(), fail_commit=True)
    with pytest.raises(pymysql.err.OperationalError, match="simulated"):
        create_vendor(conn, valid_data(gst_number=GST), dict(ALL_THREE), upload_dir, now=NOW)
    assert_nothing_written(db, upload_dir)


def test_documents_unique_path_clash_is_not_turned_into_a_field_error(db, make_conn, upload_dir):
    # A 1062 on a key that is not email/PAN/GST must not be reported as
    # "already registered" on some field; it is a server error.
    err = pymysql.err.IntegrityError(
        1062, "Duplicate entry 'x.pdf' for key 'documents.uq_documents_file_path'"
    )
    conn = FlakyConn(make_conn(), fail_doc_insert=2, doc_error=err)
    with pytest.raises(pymysql.err.IntegrityError):
        create_vendor(conn, valid_data(gst_number=GST), dict(ALL_THREE), upload_dir, now=NOW)
    assert_nothing_written(db, upload_dir)


def test_existing_file_with_same_name_is_never_deleted(db, make_conn, upload_dir, monkeypatch):
    # A file that already exists in the uploads folder belongs to someone
    # else. A clash must fail the create, and the cleanup must not delete it.
    other = upload_dir / "taken.pdf"
    other.write_bytes(b"someone else's file")
    monkeypatch.setattr(vendors, "make_filename", lambda *a: "taken.pdf")
    with pytest.raises(FileExistsError):
        create_vendor(make_conn(), valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert other.read_bytes() == b"someone else's file"
    assert count(db, "vendors") == 0
    assert count(db, "documents") == 0


def test_connection_usable_after_error_return(db, make_conn, upload_dir):
    # A 422-style return must leave the connection clean for the next call.
    conn = make_conn()
    _, errors = create_vendor(conn, valid_data(email="bad"), {"pan_card": PDF}, upload_dir)
    assert errors
    vendor, errors = create_vendor(conn, valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert errors == {}
    assert count(db, "vendors") == 1


# ---------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------

def test_all_three_documents_rows_match_files(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(), valid_data(gst_number=GST), dict(ALL_THREE), upload_dir, now=NOW
    )
    assert errors == {}
    with db.cursor() as cur:
        cur.execute("SELECT id, vendor_id, doc_type, file_path FROM documents ORDER BY id")
        rows = cur.fetchall()
    assert len(rows) == 3
    assert sorted(r["file_path"] for r in rows) == files_on_disk(upload_dir)
    assert [d["id"] for d in vendor["documents"]] == [r["id"] for r in rows]
    contents = {"PAN_CARD": PDF, "GST_CERTIFICATE": PNG, "CANCELLED_CHEQUE": JPG}
    for r in rows:
        assert r["file_path"] == f"{vendor['id']}_{r['doc_type']}_{STAMP}." + {
            "PAN_CARD": "pdf", "GST_CERTIFICATE": "png", "CANCELLED_CHEQUE": "jpg"
        }[r["doc_type"]]
        assert (upload_dir / r["file_path"]).read_bytes() == contents[r["doc_type"]]


@pytest.mark.parametrize("field", ["pan_card", "gst_certificate", "cancelled_cheque"])
def test_exactly_2mb_accepted_per_field(db, make_conn, upload_dir, field):
    files = dict(ALL_THREE)
    files[field] = b"%PDF-" + b"0" * (MB2 - 5)
    assert len(files[field]) == MB2
    vendor, errors = create_vendor(
        make_conn(), valid_data(gst_number=GST), files, upload_dir, now=NOW
    )
    assert errors == {}
    assert len(vendor["documents"]) == 3


@pytest.mark.parametrize("field", ["pan_card", "gst_certificate", "cancelled_cheque"])
def test_2mb_plus_one_rejected_per_field(db, make_conn, upload_dir, field):
    files = dict(ALL_THREE)
    files[field] = b"%PDF-" + b"0" * (MB2 - 4)
    assert len(files[field]) == MB2 + 1
    vendor, errors = create_vendor(make_conn(), valid_data(gst_number=GST), files, upload_dir)
    assert vendor is None
    assert errors == {field: "The file is too large. The maximum size is 2 MB."}
    assert_nothing_written(db, upload_dir)


@pytest.mark.parametrize(
    "content",
    [b"MZ\x90\x00 renamed exe", b"plain text pretending", b"GIF89a", b"%PD", b"\x89PNG", b"\xff\xd8"],
    ids=["exe", "txt", "gif", "short_pdf_magic", "short_png_magic", "short_jpg_magic"],
)
def test_disguised_pan_card_rejected(db, make_conn, upload_dir, content):
    vendor, errors = create_vendor(make_conn(), valid_data(), {"pan_card": content}, upload_dir)
    assert vendor is None
    assert errors == {"pan_card": "Only PDF, JPG or PNG files are allowed."}
    assert_nothing_written(db, upload_dir)


def test_empty_gst_certificate_with_gst_number(db, make_conn, upload_dir):
    _, errors = create_vendor(
        make_conn(), valid_data(gst_number=GST), {"pan_card": PDF, "gst_certificate": b""}, upload_dir
    )
    assert errors == {"gst_certificate": "The file is empty."}
    assert_nothing_written(db, upload_dir)


def test_bad_certificate_without_gst_number_reports_file_problem(db, make_conn, upload_dir):
    # Either message is about gst_certificate; it must not be saved.
    _, errors = create_vendor(
        make_conn(), valid_data(), {"pan_card": PDF, "gst_certificate": b"MZ exe"}, upload_dir
    )
    assert set(errors) == {"gst_certificate"}
    assert_nothing_written(db, upload_dir)


@pytest.mark.parametrize("blank", ["   ", "\n", "<b></b>", "<script>x</script>"])
def test_blank_gst_number_counts_as_not_entered(db, make_conn, upload_dir, blank):
    vendor, errors = create_vendor(
        make_conn(), valid_data(gst_number=blank), {"pan_card": PDF}, upload_dir, now=NOW
    )
    assert errors == {}
    assert vendor["gst_number"] is None


def test_blank_gst_number_with_certificate_is_rejected(db, make_conn, upload_dir):
    _, errors = create_vendor(
        make_conn(), valid_data(gst_number="   "), {"pan_card": PDF, "gst_certificate": PDF}, upload_dir
    )
    assert set(errors) == {"gst_certificate"}
    assert_nothing_written(db, upload_dir)


def test_invalid_gst_and_no_certificate_both_reported(db, make_conn, upload_dir):
    _, errors = create_vendor(
        make_conn(), valid_data(gst_number="27ABCDE1234F1Z"), {"pan_card": PDF}, upload_dir
    )
    assert errors == {
        "gst_number": "Enter a valid 15-character GSTIN, e.g. 27ABCDE1234F1Z5.",
        "gst_certificate": "GST certificate is required when a GST number is entered.",
    }
    assert_nothing_written(db, upload_dir)


# ---------------------------------------------------------------------------
# Text traps and wrong types
# ---------------------------------------------------------------------------

def test_html_and_script_stripped_before_saving(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(),
        valid_data(
            name="<script>alert(1)</script><b>Acme</b> Traders",
            address='12 <img src=x onerror="alert(1)">MG Road',
            city="<i>Pune</i>",
        ),
        {"pan_card": PDF},
        upload_dir,
        now=NOW,
    )
    assert errors == {}
    assert vendor["name"] == "Acme Traders"
    assert vendor["address"] == "12 MG Road"
    assert vendor["city"] == "Pune"
    assert stored(db, "name") == "Acme Traders"


def test_name_only_script_is_required_error(db, make_conn, upload_dir):
    _, errors = create_vendor(
        make_conn(), valid_data(name="<script>alert(1)</script>"), {"pan_card": PDF}, upload_dir
    )
    assert errors == {"name": "Vendor name is required."}


@pytest.mark.parametrize(
    "field, value",
    [("phone", "९८७६५४३२१०"), ("pincode", "४११००१"), ("phone", "９８７６５４３２１０"),
     ("pincode", "４１１００１"), ("phone", "98765-43210"), ("pincode", "011001"),
     ("pincode", "41100"), ("pincode", "4110011")],
)
def test_non_ascii_digits_and_bad_formats_rejected(db, make_conn, upload_dir, field, value):
    vendor, errors = create_vendor(make_conn(), valid_data(**{field: value}), {"pan_card": PDF}, upload_dir)
    assert vendor is None
    assert set(errors) == {field}
    assert_nothing_written(db, upload_dir)


def test_trailing_newlines_are_trimmed_and_accepted(db, make_conn, upload_dir):
    vendor, errors = create_vendor(
        make_conn(),
        valid_data(phone="9876543210\n", pincode="411001\n", email="accounts@acme.example\n"),
        {"pan_card": PDF},
        upload_dir,
        now=NOW,
    )
    assert errors == {}
    assert (vendor["phone"], vendor["pincode"], vendor["email"]) == (
        "9876543210", "411001", "accounts@acme.example"
    )


@pytest.mark.parametrize(
    "field, ok_len, limit_msg",
    [("name", 100, "Vendor name must be at most 100 characters."),
     ("address", 255, "Address must be at most 255 characters."),
     ("city", 100, "City must be at most 100 characters.")],
)
def test_length_limits_at_and_over(db, make_conn, upload_dir, field, ok_len, limit_msg):
    vendor, errors = create_vendor(
        make_conn(), valid_data(**{field: "क" * ok_len}), {"pan_card": PDF}, upload_dir, now=NOW
    )
    assert errors == {}
    assert vendor[field] == "क" * ok_len
    assert stored(db, field) == "क" * ok_len

    _, errors = create_vendor(
        make_conn(),
        valid_data(**{field: "a" * (ok_len + 1)}, email="x@y.example", pan_number="QQQQQ1111Q"),
        {"pan_card": PDF},
        upload_dir,
    )
    assert errors == {field: limit_msg}
    assert count(db, "vendors") == 1


@pytest.mark.parametrize("name, ok", [("ab", False), ("abc", True), (" ab ", False), ("नमस", True)])
def test_name_lower_bound(db, make_conn, upload_dir, name, ok):
    _, errors = create_vendor(make_conn(), valid_data(name=name), {"pan_card": PDF}, upload_dir, now=NOW)
    assert (errors == {}) is ok


def test_unicode_and_emoji_name_round_trips(db, make_conn, upload_dir):
    name = "श्री गणेश ट्रेडर्स 🚚"
    vendor, errors = create_vendor(make_conn(), valid_data(name=name), {"pan_card": PDF}, upload_dir, now=NOW)
    assert errors == {}
    assert vendor["name"] == name
    assert stored(db, "name") == name


@pytest.mark.parametrize("status, expected", [("inactive", "Inactive"), ("ACTIVE", "Active"),
                                              (None, "Active"), ("  Inactive ", "Inactive")])
def test_status_case_and_default(db, make_conn, upload_dir, status, expected):
    data = valid_data(status=status)
    if status is None:
        del data["status"]
    vendor, errors = create_vendor(make_conn(), data, {"pan_card": PDF}, upload_dir, now=NOW)
    assert errors == {}
    assert vendor["status"] == expected


def test_unknown_status_rejected(db, make_conn, upload_dir):
    _, errors = create_vendor(make_conn(), valid_data(status="Deleted"), {"pan_card": PDF}, upload_dir)
    assert set(errors) == {"status"}


def test_extra_keys_cannot_set_internal_columns(db, make_conn, upload_dir):
    data = valid_data(
        id=999999, is_deleted=True, deleted_at="2000-01-01 00:00:00",
        created_at="2000-01-01 00:00:00", updated_at="2000-01-01 00:00:00",
    )
    vendor, errors = create_vendor(make_conn(), data, {"pan_card": PDF}, upload_dir, now=NOW)
    assert errors == {}
    assert vendor["id"] != 999999
    with db.cursor() as cur:
        cur.execute("SELECT id, is_deleted, deleted_at, created_at FROM vendors")
        row = cur.fetchone()
    assert row["id"] == vendor["id"]
    assert row["is_deleted"] == 0
    assert row["deleted_at"] is None
    assert row["created_at"].year != 2000


@pytest.mark.parametrize("value", [9876543210, ["Acme"], {"a": 1}, 3.5, True])
def test_wrong_types_rejected_not_crashing(db, make_conn, upload_dir, value):
    vendor, errors = create_vendor(
        make_conn(), valid_data(name=value, phone=value), {"pan_card": PDF}, upload_dir
    )
    assert vendor is None
    assert errors == {"name": "Must be text.", "phone": "Must be text."}
    assert_nothing_written(db, upload_dir)


def test_missing_fields_reported(db, make_conn, upload_dir):
    _, errors = create_vendor(make_conn(), {}, {"pan_card": PDF}, upload_dir)
    assert set(errors) == {"name", "email", "phone", "pan_number", "category",
                           "address", "city", "pincode"}
    assert_nothing_written(db, upload_dir)


def test_default_now_used_for_filenames(db, make_conn, upload_dir):
    before = datetime.now().replace(microsecond=0)
    vendor, errors = create_vendor(make_conn(), valid_data(), {"pan_card": PDF}, upload_dir)
    after = datetime.now()
    assert errors == {}
    (name,) = files_on_disk(upload_dir)
    prefix, stamp = name.rsplit(".", 1)[0].rsplit("_", 1)
    assert prefix == f"{vendor['id']}_PAN_CARD"
    assert before <= datetime.strptime(stamp, "%Y%m%d%H%M%S") <= after
