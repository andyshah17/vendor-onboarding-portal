"""Tests for the HTTP layer (app/main.py): POST /vendors.

The rules themselves are tested in test_vendors.py; here we check that
the route passes form fields and files through correctly and returns
the right status codes and JSON shapes.
"""

from __future__ import annotations

import dataclasses

import pytest
from fastapi.testclient import TestClient

from app.files import MAX_FILE_SIZE
from app.main import app, get_db, get_upload_dir
from tests.test_vendors import JPG, PDF, PNG, count, files_on_disk, valid_data


@pytest.fixture
def client(db, make_conn, upload_dir):
    """TestClient wired to the TEST database and a temporary uploads folder."""

    def test_db_conn():
        conn = make_conn()
        try:
            yield conn
        finally:
            conn.close()

    app.dependency_overrides[get_db] = test_db_conn
    app.dependency_overrides[get_upload_dir] = lambda: upload_dir
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def post(client, data=None, **files):
    """POST /vendors as multipart form. files: pan_card=(name, bytes, type)."""
    return client.post("/vendors", data=data if data is not None else valid_data(), files=files)


def pdf(name="doc.pdf", content=PDF):
    return (name, content, "application/pdf")


def test_create_returns_201_and_vendor(client, db, upload_dir):
    resp = post(client, pan_card=pdf())
    assert resp.status_code == 201
    body = resp.json()
    assert body["pan_number"] == "ABCDE1234F"
    assert body["status"] == "Active"
    assert [d["doc_type"] for d in body["documents"]] == ["PAN_CARD"]
    assert count(db, "vendors") == 1
    assert len(files_on_disk(upload_dir)) == 1


def test_create_with_all_three_files(client, db, upload_dir):
    resp = post(
        client,
        valid_data(gst_number="27ABCDE1234F1Z5"),
        pan_card=pdf(),
        gst_certificate=("gst.png", PNG, "image/png"),
        cancelled_cheque=("cheque.jpg", JPG, "image/jpeg"),
    )
    assert resp.status_code == 201
    assert len(resp.json()["documents"]) == 3
    assert count(db, "documents") == 3
    names = files_on_disk(upload_dir)
    vid = resp.json()["id"]
    assert [n.split("_")[0] for n in names] == [str(vid)] * 3
    assert sorted(n.rsplit(".", 1)[1] for n in names) == ["jpg", "pdf", "png"]


def test_response_never_contains_internal_fields(client):
    resp = post(client, pan_card=pdf())
    for hidden in ("file_path", "is_deleted", "deleted_at"):
        assert hidden not in resp.text


def test_validation_errors_return_422_with_errors(client, db):
    resp = post(client, valid_data(email="nope", phone="123"), pan_card=pdf())
    assert resp.status_code == 422
    assert set(resp.json()) == {"errors"}
    assert set(resp.json()["errors"]) == {"email", "phone"}
    assert count(db, "vendors") == 0


def test_empty_request_gets_our_errors_not_fastapis(client):
    # Every field missing: our validation must answer, with one message
    # per field, not FastAPI's generic {"detail": [...]}.
    resp = client.post("/vendors")
    assert resp.status_code == 422
    errors = resp.json()["errors"]
    assert {"name", "email", "phone", "pan_number", "category",
            "address", "city", "pincode", "pan_card"} <= set(errors)


def test_missing_pan_card(client):
    resp = post(client)
    assert resp.status_code == 422
    assert resp.json()["errors"] == {"pan_card": "PAN card copy is required."}


def test_empty_file_input_counts_as_not_provided(client):
    # A browser sends an empty part (no filename, no bytes) for a file
    # input left blank. That is "no file", not "an empty file".
    resp = post(client, pan_card=pdf(), cancelled_cheque=("", b"", "application/octet-stream"))
    assert resp.status_code == 201
    assert len(resp.json()["documents"]) == 1


def test_named_but_empty_file_is_rejected(client):
    resp = post(client, pan_card=pdf("pan.pdf", b""))
    assert resp.status_code == 422
    assert resp.json()["errors"] == {"pan_card": "The file is empty."}


def test_bad_file_type_by_content_not_name(client):
    resp = post(client, pan_card=("pan.pdf", b"GIF89a fake", "application/pdf"))
    assert resp.status_code == 422
    assert resp.json()["errors"] == {"pan_card": "Only PDF, JPG or PNG files are allowed."}


def test_oversized_file(client, upload_dir):
    big = b"%PDF-" + b"0" * MAX_FILE_SIZE
    resp = post(client, pan_card=pdf("big.pdf", big))
    assert resp.status_code == 422
    assert resp.json()["errors"] == {"pan_card": "The file is too large. The maximum size is 2 MB."}
    assert files_on_disk(upload_dir) == []


def test_text_in_a_file_field_gets_our_error_shape(client):
    resp = client.post("/vendors", data={**valid_data(), "pan_card": "not a file"})
    assert resp.status_code == 422
    assert set(resp.json()) == {"errors"}
    assert "pan_card" in resp.json()["errors"]


def test_gst_rules(client):
    no_cert = post(client, valid_data(gst_number="27ABCDE1234F1Z5"), pan_card=pdf())
    assert no_cert.json()["errors"] == {
        "gst_certificate": "GST certificate is required when a GST number is entered."
    }
    cert_only = post(client, pan_card=pdf(), gst_certificate=pdf())
    assert cert_only.status_code == 422
    assert set(cert_only.json()["errors"]) == {"gst_certificate"}


def test_duplicate_email_any_case(client):
    assert post(client, pan_card=pdf()).status_code == 201
    resp = post(
        client,
        valid_data(email="ACCOUNTS@Acme.Example", pan_number="ZZZZZ9999Z"),
        pan_card=pdf(),
    )
    assert resp.status_code == 422
    assert resp.json()["errors"] == {"email": "This email is already registered."}


def test_cors_allows_the_frontend(client):
    origin = app.state.settings.frontend_origin
    resp = client.options(
        "/vendors",
        headers={"Origin": origin, "Access-Control-Request-Method": "POST"},
    )
    assert resp.headers.get("access-control-allow-origin") == origin


def test_get_db_closes_the_connection(test_settings, test_db):
    # The real dependency (not the test override): it must close what it opens.
    settings = dataclasses.replace(test_settings, db_name=test_db)
    gen = get_db(settings)
    conn = next(gen)
    assert conn.open
    gen.close()
    assert not conn.open
