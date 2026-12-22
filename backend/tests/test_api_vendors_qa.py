"""QA tests for POST /vendors (app/main.py, task T3). Written by the QA tester.

Uses the TEST database and a temporary uploads folder through the
`client` fixture of test_api_vendors.py. A failing test here is a
finding, not something to fix by changing the assertion.
"""

from __future__ import annotations

import json

import pytest

from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_vendors import JPG, PDF, PNG, count, files_on_disk, insert_vendor_row, valid_data

MB2 = 2 * 1024 * 1024
GST = "27ABCDE1234F1Z5"
HIDDEN = ("file_path", "is_deleted", "deleted_at")


def assert_error_shape(resp):
    assert resp.status_code == 422
    body = resp.json()
    assert set(body) == {"errors"}
    assert isinstance(body["errors"], dict) and body["errors"]
    for key, msg in body["errors"].items():
        assert isinstance(key, str) and isinstance(msg, str) and msg
    return body["errors"]


def assert_nothing_written(db, upload_dir):
    assert count(db, "vendors") == 0
    assert count(db, "documents") == 0
    assert files_on_disk(upload_dir) == []


def all_three():
    return dict(
        pan_card=pdf(),
        gst_certificate=("gst.png", PNG, "image/png"),
        cancelled_cheque=("cheque.jpg", JPG, "image/jpeg"),
    )


# ---------------------------------------------------------------------------
# 201 shape
# ---------------------------------------------------------------------------

def test_201_body_keys_and_no_internal_fields_anywhere(client, db, upload_dir):
    resp = post(client, valid_data(gst_number=GST), **all_three())
    assert resp.status_code == 201
    body = resp.json()
    assert set(body) == {"id", "name", "email", "phone", "pan_number", "gst_number", "category",
                         "address", "city", "pincode", "status", "created_at", "updated_at",
                         "documents"}
    for doc in body["documents"]:
        assert set(doc) == {"id", "doc_type", "uploaded_at"}
    for hidden in HIDDEN:
        assert hidden not in json.dumps(body)
    # The stored file names are never leaked either.
    for name in files_on_disk(upload_dir):
        assert name not in resp.text
    with db.cursor() as cur:
        cur.execute("SELECT id, doc_type FROM documents ORDER BY id")
        rows = cur.fetchall()
    assert [(d["id"], d["doc_type"]) for d in body["documents"]] == [
        (r["id"], r["doc_type"]) for r in rows
    ]


def test_all_three_files_names_equal_db_paths(client, db, upload_dir):
    resp = post(client, valid_data(gst_number=GST), **all_three())
    assert resp.status_code == 201
    vid = resp.json()["id"]
    with db.cursor() as cur:
        cur.execute("SELECT doc_type, file_path FROM documents")
        rows = cur.fetchall()
    assert sorted(r["file_path"] for r in rows) == files_on_disk(upload_dir)
    for r in rows:
        assert r["file_path"].startswith(f"{vid}_{r['doc_type']}_")


# ---------------------------------------------------------------------------
# 422 shape (ours and FastAPI's), nothing written
# ---------------------------------------------------------------------------

def test_text_field_sent_as_file_gets_error_shape(client, db, upload_dir):
    data = valid_data()
    del data["name"]
    resp = client.post("/vendors", data=data,
                       files={"name": ("n.txt", b"Acme Traders", "text/plain"), "pan_card": pdf()})
    errors = assert_error_shape(resp)
    assert "name" in errors
    assert_nothing_written(db, upload_dir)


@pytest.mark.parametrize("field", ["gst_certificate", "cancelled_cheque"])
def test_plain_text_in_optional_file_field_gets_error_shape(client, db, upload_dir, field):
    resp = client.post("/vendors", data={**valid_data(gst_number=GST), field: "hello"},
                       files={"pan_card": pdf(), "gst_certificate": ("g.pdf", PDF, "application/pdf")}
                       if field == "cancelled_cheque" else {"pan_card": pdf()})
    errors = assert_error_shape(resp)
    assert field in errors
    assert_nothing_written(db, upload_dir)


def test_json_body_instead_of_form_gets_our_errors(client, db, upload_dir):
    resp = client.post("/vendors", json=valid_data())
    errors = assert_error_shape(resp)
    assert "pan_card" in errors
    assert_nothing_written(db, upload_dir)


def test_urlencoded_form_without_files(client, db, upload_dir):
    resp = client.post("/vendors", data=valid_data())
    assert assert_error_shape(resp) == {"pan_card": "PAN card copy is required."}
    assert_nothing_written(db, upload_dir)


def test_blank_browser_file_part_for_pan_is_required_error(client, db, upload_dir):
    resp = post(client, pan_card=("", b"", "application/octet-stream"))
    assert assert_error_shape(resp) == {"pan_card": "PAN card copy is required."}
    assert_nothing_written(db, upload_dir)


def test_pdf_with_empty_filename_is_still_a_file(client, db, upload_dir):
    # Bytes were sent; the missing filename must not make the file vanish.
    resp = post(client, pan_card=("", PDF, "application/pdf"))
    if resp.status_code == 422:
        assert_error_shape(resp)
        assert_nothing_written(db, upload_dir)
    else:
        assert resp.status_code == 201
        assert [d["doc_type"] for d in resp.json()["documents"]] == ["PAN_CARD"]
        assert len(files_on_disk(upload_dir)) == 1


# ---------------------------------------------------------------------------
# File boundaries and disguises over HTTP
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("field", ["pan_card", "gst_certificate", "cancelled_cheque"])
def test_exactly_2mb_accepted(client, db, upload_dir, field):
    files = all_three()
    big = b"%PDF-" + b"0" * (MB2 - 5)
    assert len(big) == MB2
    files[field] = ("big.pdf", big, "application/pdf")
    resp = post(client, valid_data(gst_number=GST), **files)
    assert resp.status_code == 201, resp.text
    with db.cursor() as cur:
        cur.execute("SELECT file_path FROM documents WHERE doc_type = %s",
                    ({"pan_card": "PAN_CARD", "gst_certificate": "GST_CERTIFICATE",
                      "cancelled_cheque": "CANCELLED_CHEQUE"}[field],))
        path = cur.fetchone()["file_path"]
    assert (upload_dir / path).stat().st_size == MB2


@pytest.mark.parametrize("field", ["pan_card", "gst_certificate", "cancelled_cheque"])
def test_2mb_plus_one_rejected(client, db, upload_dir, field):
    files = all_three()
    files[field] = ("big.pdf", b"%PDF-" + b"0" * (MB2 - 4), "application/pdf")
    resp = post(client, valid_data(gst_number=GST), **files)
    assert assert_error_shape(resp) == {field: "The file is too large. The maximum size is 2 MB."}
    assert_nothing_written(db, upload_dir)


def test_much_larger_file_rejected(client, db, upload_dir):
    resp = post(client, pan_card=pdf("huge.pdf", b"%PDF-" + b"0" * (5 * MB2)))
    assert assert_error_shape(resp) == {"pan_card": "The file is too large. The maximum size is 2 MB."}
    assert_nothing_written(db, upload_dir)


@pytest.mark.parametrize(
    "upload",
    [("pan.pdf", b"MZ\x90\x00 this is an exe", "application/pdf"),
     ("pan.png", b"just some text\n", "image/png"),
     ("pan.PDF", b"<html><script>alert(1)</script></html>", "application/pdf"),
     ("pan", b"\x00\x00\x00", "application/octet-stream")],
    ids=["renamed_exe", "renamed_txt", "html_upper_ext", "no_ext_garbage"],
)
def test_disguised_files_rejected(client, db, upload_dir, upload):
    resp = post(client, pan_card=upload)
    assert assert_error_shape(resp) == {"pan_card": "Only PDF, JPG or PNG files are allowed."}
    assert_nothing_written(db, upload_dir)


@pytest.mark.parametrize(
    "upload, ext",
    [(("PAN.PDF", PDF, "application/pdf"), "pdf"),
     (("pan", PNG, "application/octet-stream"), "png"),
     (("pan.pdf", JPG, "application/pdf"), "jpg"),
     (("../../evil.exe", PDF, "application/x-msdownload"), "pdf")],
    ids=["upper_ext", "no_ext", "jpg_named_pdf", "traversal_name"],
)
def test_stored_name_comes_from_content_not_client(client, db, upload_dir, upload, ext):
    resp = post(client, pan_card=upload)
    assert resp.status_code == 201, resp.text
    vid = resp.json()["id"]
    (name,) = files_on_disk(upload_dir)
    assert name.startswith(f"{vid}_PAN_CARD_") and name.endswith(f".{ext}")
    assert list(upload_dir.parent.iterdir()) == [upload_dir]


def test_two_pan_card_parts_store_one_document(client, db, upload_dir):
    resp = client.post(
        "/vendors",
        data=valid_data(),
        files=[("pan_card", ("a.pdf", PDF, "application/pdf")),
               ("pan_card", ("b.png", PNG, "image/png"))],
    )
    assert resp.status_code in (201, 422)
    if resp.status_code == 201:
        assert count(db, "documents") == 1
        assert len(files_on_disk(upload_dir)) == 1
    else:
        assert_error_shape(resp)
        assert_nothing_written(db, upload_dir)


# ---------------------------------------------------------------------------
# GST rules over HTTP
# ---------------------------------------------------------------------------

def test_invalid_gst_and_no_certificate_both_errors(client, db, upload_dir):
    resp = post(client, valid_data(gst_number="27ABCDE1234F1Z"), pan_card=pdf())
    assert set(assert_error_shape(resp)) == {"gst_number", "gst_certificate"}
    assert_nothing_written(db, upload_dir)


def test_certificate_without_gst_number_writes_nothing(client, db, upload_dir):
    resp = post(client, pan_card=pdf(), gst_certificate=("g.png", PNG, "image/png"))
    assert set(assert_error_shape(resp)) == {"gst_certificate"}
    assert_nothing_written(db, upload_dir)


# ---------------------------------------------------------------------------
# Duplicates over HTTP
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("deleted", [False, True], ids=["active", "soft_deleted"])
def test_duplicates_case_and_spaces_soft_deleted(client, db, upload_dir, deleted):
    insert_vendor_row(db, email="accounts@acme.example", pan="ABCDE1234F", gst=GST, deleted=deleted)
    resp = post(
        client,
        valid_data(email="  ACCOUNTS@Acme.Example ", pan_number=" abcde1234f",
                   gst_number="27abcde1234f1z5 "),
        pan_card=pdf(),
        gst_certificate=pdf(),
    )
    assert assert_error_shape(resp) == {
        "email": "This email is already registered.",
        "pan_number": "This PAN number is already registered.",
        "gst_number": "This GST number is already registered.",
    }
    assert count(db, "vendors") == 1
    assert count(db, "documents") == 0
    assert files_on_disk(upload_dir) == []


def test_second_identical_post_is_rejected(client, db, upload_dir):
    assert post(client, pan_card=pdf()).status_code == 201
    resp = post(client, pan_card=pdf())
    assert set(assert_error_shape(resp)) == {"email", "pan_number"}
    assert count(db, "vendors") == 1
    assert len(files_on_disk(upload_dir)) == 1


# ---------------------------------------------------------------------------
# Form text traps
# ---------------------------------------------------------------------------

def test_extra_form_fields_ignored(client, db, upload_dir):
    data = {**valid_data(), "id": "999999", "is_deleted": "1",
            "deleted_at": "2000-01-01 00:00:00", "created_at": "2000-01-01 00:00:00",
            "file_path": "../../etc/passwd", "doc_type": "PAN_CARD"}
    resp = post(client, data, pan_card=pdf())
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["id"] != 999999
    assert not body["created_at"].startswith("2000")
    with db.cursor() as cur:
        cur.execute("SELECT is_deleted, deleted_at FROM vendors")
        row = cur.fetchone()
        cur.execute("SELECT file_path FROM documents")
        path = cur.fetchone()["file_path"]
    assert row == {"is_deleted": 0, "deleted_at": None}
    assert path.startswith(f"{body['id']}_PAN_CARD_")


def test_html_and_script_stripped(client, db):
    resp = post(
        client,
        valid_data(name="<b>Acme</b> <script>alert('x')</script>Traders",
                   address="<img src=x onerror=alert(1)>12 MG Road"),
        pan_card=pdf(),
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["name"] == "Acme Traders"
    assert body["address"] == "12 MG Road"
    assert "<" not in resp.text


@pytest.mark.parametrize("field, value", [("phone", "९८७६५४३२१०"), ("pincode", "४११००१")])
def test_devanagari_digits_rejected(client, db, upload_dir, field, value):
    resp = post(client, valid_data(**{field: value}), pan_card=pdf())
    assert set(assert_error_shape(resp)) == {field}
    assert_nothing_written(db, upload_dir)


def test_unicode_name_round_trips(client, db):
    name = "मेहता एंड संस 🚚"
    resp = post(client, valid_data(name=name), pan_card=pdf())
    assert resp.status_code == 201, resp.text
    assert resp.json()["name"] == name


@pytest.mark.parametrize("status, expected", [("inactive", "Inactive"), (None, "Active")])
def test_status_lowercase_or_missing(client, status, expected):
    data = valid_data(status=status)
    if status is None:
        del data["status"]
    resp = post(client, data, pan_card=pdf())
    assert resp.status_code == 201, resp.text
    assert resp.json()["status"] == expected


@pytest.mark.parametrize(
    "field, value",
    [("name", "a" * 101), ("address", "a" * 256), ("city", "a" * 101), ("name", "ab"),
     ("email", "a" * 250 + "@x.example")],
)
def test_too_long_or_short_fields(client, db, upload_dir, field, value):
    resp = post(client, valid_data(**{field: value}), pan_card=pdf())
    assert set(assert_error_shape(resp)) == {field}
    assert_nothing_written(db, upload_dir)


@pytest.mark.parametrize("field, value", [("name", "a" * 100), ("address", "a" * 255),
                                          ("city", "a" * 100)])
def test_max_length_fields_accepted(client, field, value):
    resp = post(client, valid_data(**{field: value}), pan_card=pdf())
    assert resp.status_code == 201, resp.text
    assert resp.json()[field] == value
