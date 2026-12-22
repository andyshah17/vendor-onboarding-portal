"""GET /documents/{id} reads the file into memory before answering (T5).

Why: with FileResponse the file was opened only AFTER the route returned.
If an edit deleted it in between (a replaced document), the response
failed half way with a 500. Reading the bytes (at most 2 MB) inside the
route turns that race into the normal 404.
"""

from __future__ import annotations

import app.main as main
from tests.test_api_read import NOT_FOUND_DOC, created, stored_name
from tests.test_api_vendors import client  # noqa: F401  (fixture)
from tests.test_vendors import PDF


def test_document_served_from_memory_has_headers(client, db):  # noqa: F811
    doc_id = created(client)["documents"][0]["id"]
    resp = client.get(f"/documents/{doc_id}", params={"download": "1"})
    assert resp.status_code == 200
    assert resp.content == PDF
    assert resp.headers["content-type"] == "application/pdf"
    assert resp.headers["content-length"] == str(len(PDF))
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["content-disposition"] == (
        f'attachment; filename="{stored_name(db, doc_id)}"')


def test_document_file_disappears_after_lookup_is_404(client, db, monkeypatch):  # noqa: F811
    doc_id = created(client)["documents"][0]["id"]
    real_find = main.find_document_file

    def find_then_delete(conn, upload_dir, document_id):
        # The lookup succeeds, then the file is removed (e.g. an edit
        # replaced the document and deleted the old file) before reading.
        found = real_find(conn, upload_dir, document_id)
        found[0].unlink()
        return found

    monkeypatch.setattr(main, "find_document_file", find_then_delete)
    resp = client.get(f"/documents/{doc_id}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


def test_document_name_not_ours_is_percent_encoded(client, db, upload_dir):  # noqa: F811
    # A row we did not write (e.g. fixed by hand in the DB) may hold any
    # name; a space or a non-ASCII letter must not break the header.
    from tests.test_vendors_read import add_document, add_vendor

    (upload_dir / 'pan card \u0915.pdf').write_bytes(PDF)
    doc_id = add_document(db, add_vendor(db, 1), 'pan card \u0915.pdf')
    resp = client.get(f"/documents/{doc_id}")
    assert resp.status_code == 200
    assert resp.headers["content-disposition"] == (
        "inline; filename*=utf-8''pan%20card%20%E0%A4%95.pdf")
