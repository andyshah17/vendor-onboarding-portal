"""Tests for the read-only HTTP routes (T4):

    GET /vendors                 list, search, filters, pages
    GET /vendors/{vendor_id}     one vendor with its documents
    GET /documents/{document_id} view (inline) or download (attachment)

The rules are tested in test_vendors_read.py; here we check status codes,
JSON shapes and headers.
"""

from __future__ import annotations

from datetime import datetime

import pytest

from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_vendors import JPG, PDF, PNG, valid_data
from tests.test_vendors_read import add_document, add_vendor

NOT_FOUND_VENDOR = {"error": "Vendor not found."}
NOT_FOUND_DOC = {"error": "Document not found."}


def soft_delete(db, vendor_id: int) -> None:
    with db.cursor() as cur:
        cur.execute(
            "UPDATE vendors SET is_deleted = TRUE, deleted_at = %s WHERE id = %s",
            (datetime(2026, 12, 22), vendor_id),
        )


def created(client, **changes):
    """Create a vendor through the API with a PAN card; returns the JSON."""
    resp = post(client, valid_data(**changes), pan_card=pdf())
    assert resp.status_code == 201, resp.text
    return resp.json()


# ---------------------------------------------------------------------------
# GET /vendors
# ---------------------------------------------------------------------------

def test_list_empty(client):
    resp = client.get("/vendors")
    assert resp.status_code == 200
    assert resp.json() == {"items": [], "page": 1, "page_size": 10, "total": 0, "total_pages": 0}


def test_list_pages(client, db):
    for n in range(1, 26):
        add_vendor(db, n)
    sizes = [len(client.get("/vendors", params={"page": p}).json()["items"]) for p in (1, 2, 3)]
    assert sizes == [10, 10, 5]
    body = client.get("/vendors", params={"page": "4"}).json()
    assert body["items"] == [] and body["total"] == 25 and body["total_pages"] == 3


def test_list_newest_first_ties_by_id(client, db):
    same = datetime(2026, 12, 20, 9, 0, 0)
    a = add_vendor(db, 1, created_at=same)
    b = add_vendor(db, 2, created_at=same)
    c = add_vendor(db, 3, created_at=datetime(2026, 12, 21))
    ids = [v["id"] for v in client.get("/vendors").json()["items"]]
    assert ids == [c, b, a]


def test_list_excludes_deleted(client, db):
    add_vendor(db, 1)
    add_vendor(db, 2, deleted=True)
    body = client.get("/vendors").json()
    assert [v["name"] for v in body["items"]] == ["Vendor 001"]
    assert body["total"] == 1


def test_list_never_exposes_internal_fields(client):
    created(client)
    resp = client.get("/vendors")
    for hidden in ("file_path", "is_deleted", "deleted_at", "documents"):
        assert hidden not in resp.text


def test_list_search_and_filters(client, db):
    add_vendor(db, 1, name="Acme IT", email="it@acme.example", category="IT")
    add_vendor(db, 2, name="Acme Services", email="svc@acme.example", category="Services",
               status="Inactive")
    add_vendor(db, 3, name="100% Cotton", email="c@cotton.example", category="Manufacturing")

    def names(**q):
        return sorted(v["name"] for v in client.get("/vendors", params=q).json()["items"])

    assert names(search="ACME") == ["Acme IT", "Acme Services"]
    assert names(search="cotton.EX") == ["100% Cotton"]
    assert names(search="%") == ["100% Cotton"]
    assert names(search="_") == []
    assert names(category="services") == ["Acme Services"]
    assert names(status="inactive") == ["Acme Services"]
    assert names(search="acme", category="it", status="ACTIVE") == ["Acme IT"]
    assert names(search="  ", category="", status="") == [
        "100% Cotton", "Acme IT", "Acme Services"]


@pytest.mark.parametrize("query,field", [
    ({"page": "0"}, "page"),
    ({"page": "-1"}, "page"),
    ({"page": "1.5"}, "page"),
    ({"page": "abc"}, "page"),
    ({"page": ""}, "page"),
    ({"page": "1" * 5000}, "page"),
    ({"category": "Food"}, "category"),
    ({"status": "Deleted"}, "status"),
    ({"search": "x" * 101}, "search"),
])
def test_list_invalid_params_422(client, query, field):
    resp = client.get("/vendors", params=query)
    assert resp.status_code == 422
    assert set(resp.json()) == {"errors"}
    assert set(resp.json()["errors"]) == {field}


def test_list_page_error_message(client):
    resp = client.get("/vendors", params={"page": "abc"})
    assert resp.json() == {"errors": {"page": "Page must be a whole number of 1 or more."}}


# ---------------------------------------------------------------------------
# GET /vendors/{vendor_id}
# ---------------------------------------------------------------------------

def test_detail_returns_vendor_with_documents(client):
    resp = post(
        client,
        valid_data(gst_number="27ABCDE1234F1Z5"),
        pan_card=pdf(),
        gst_certificate=("gst.png", PNG, "image/png"),
    )
    vendor = resp.json()
    got = client.get(f"/vendors/{vendor['id']}")
    assert got.status_code == 200
    assert got.json() == vendor
    assert [d["doc_type"] for d in got.json()["documents"]] == ["PAN_CARD", "GST_CERTIFICATE"]
    for hidden in ("file_path", "is_deleted", "deleted_at"):
        assert hidden not in got.text


@pytest.mark.parametrize("bad", ["999999", "abc", "0", "-1", "1.5", "99999999999999999999",
                                 "1" * 5000])
def test_detail_404_for_missing_or_bad_id(client, bad):
    resp = client.get(f"/vendors/{bad}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR


def test_detail_404_for_deleted(client, db):
    vid = created(client)["id"]
    soft_delete(db, vid)
    resp = client.get(f"/vendors/{vid}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR


# ---------------------------------------------------------------------------
# GET /documents/{document_id}
# ---------------------------------------------------------------------------

def upload(client, field, name, content, mime, **changes):
    """Create a vendor whose `field` file is (name, content); return that document's id."""
    files = {"pan_card": pdf()}
    files[field] = (name, content, mime)
    resp = post(client, valid_data(**changes), **files)
    assert resp.status_code == 201, resp.text
    return next(d["id"] for d in resp.json()["documents"]
                if d["doc_type"] == field.upper())


def stored_name(db, doc_id: int) -> str:
    with db.cursor() as cur:
        cur.execute("SELECT file_path FROM documents WHERE id = %s", (doc_id,))
        return cur.fetchone()["file_path"]


@pytest.mark.parametrize("field,content,media_type,extra", [
    ("pan_card", PDF, "application/pdf", {}),
    ("cancelled_cheque", JPG, "image/jpeg", {}),
    ("gst_certificate", PNG, "image/png", {"gst_number": "27ABCDE1234F1Z5"}),
])
def test_document_inline_by_default(client, db, field, content, media_type, extra):
    doc_id = upload(client, field, "x", content, "application/octet-stream", **extra)
    resp = client.get(f"/documents/{doc_id}")
    assert resp.status_code == 200
    assert resp.content == content
    assert resp.headers["content-type"] == media_type
    assert resp.headers["x-content-type-options"] == "nosniff"
    name = stored_name(db, doc_id)
    assert resp.headers["content-disposition"] == f'inline; filename="{name}"'


@pytest.mark.parametrize("flag", ["1", "true", "TRUE", "True"])
def test_document_download(client, db, flag):
    doc_id = upload(client, "pan_card", "p.pdf", PDF, "application/pdf")
    resp = client.get(f"/documents/{doc_id}", params={"download": flag})
    assert resp.status_code == 200
    assert resp.content == PDF
    assert resp.headers["content-disposition"] == (
        f'attachment; filename="{stored_name(db, doc_id)}"')
    assert resp.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize("flag", ["0", "false", "yes", "", "2"])
def test_document_other_download_values_are_inline(client, flag):
    doc_id = upload(client, "pan_card", "p.pdf", PDF, "application/pdf")
    resp = client.get(f"/documents/{doc_id}", params={"download": flag})
    assert resp.status_code == 200
    assert resp.headers["content-disposition"].startswith("inline;")


@pytest.mark.parametrize("bad", ["999999", "abc", "0", "1.5", "1" * 5000])
def test_document_404_missing_or_bad_id(client, bad):
    resp = client.get(f"/documents/{bad}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


def test_document_404_deleted_vendor(client, db):
    vendor = created(client)
    soft_delete(db, vendor["id"])
    resp = client.get(f"/documents/{vendor['documents'][0]['id']}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


def test_document_404_file_missing_on_disk(client, db, upload_dir):
    vendor = created(client)
    doc_id = vendor["documents"][0]["id"]
    (upload_dir / stored_name(db, doc_id)).unlink()
    resp = client.get(f"/documents/{doc_id}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


@pytest.mark.parametrize("bad", ["../secret.pdf", "a/../../secret.pdf"])
def test_document_404_path_outside_uploads(client, db, upload_dir, bad):
    (upload_dir.parent / "secret.pdf").write_bytes(PDF)
    vid = add_vendor(db, 1)
    doc_id = add_document(db, vid, bad)
    resp = client.get(f"/documents/{doc_id}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC
