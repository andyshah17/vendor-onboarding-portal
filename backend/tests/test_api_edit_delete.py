"""Tests for the edit and delete HTTP routes (T5):

    PUT    /vendors/{vendor_id}   full update, multipart like POST /vendors
    DELETE /vendors/{vendor_id}   soft delete, 204

The rules are tested in test_vendors_edit.py; here we check status codes,
JSON shapes and that the route passes fields and files through.
"""

from __future__ import annotations

import pytest

import app.vendors as vendors
from tests.test_api_read import NOT_FOUND_DOC, NOT_FOUND_VENDOR, created, soft_delete
from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_vendors import JPG, PNG, count, files_on_disk, valid_data

BAD_IDS = ["999999", "abc", "0", "-1", "1.5", "1" * 5000]


def put(client, vendor_id, data=None, **files):
    return client.put(f"/vendors/{vendor_id}",
                      data=data if data is not None else valid_data(), files=files)


def snapshot(db, upload_dir):
    with db.cursor() as cur:
        cur.execute("SELECT * FROM vendors ORDER BY id")
        v = cur.fetchall()
        cur.execute("SELECT * FROM documents ORDER BY id")
        d = cur.fetchall()
    return v, d, files_on_disk(upload_dir)


# ---------------------------------------------------------------------------
# PUT /vendors/{vendor_id}
# ---------------------------------------------------------------------------

def test_put_text_fields_returns_200_and_vendor(client, db, upload_dir):  # noqa: F811
    v = created(client)
    files_before = files_on_disk(upload_dir)
    resp = put(client, v["id"], valid_data(name="New Name Ltd", status="inactive"))
    assert resp.status_code == 200
    body = resp.json()
    assert body["id"] == v["id"]
    assert body["name"] == "New Name Ltd"
    assert body["status"] == "Inactive"
    assert body["documents"] == v["documents"]
    assert files_on_disk(upload_dir) == files_before
    for hidden in ("file_path", "is_deleted", "deleted_at"):
        assert hidden not in resp.text


def test_put_replaces_pan_card_and_serves_new_file(client, db, upload_dir):  # noqa: F811
    v = created(client)
    old_files = files_on_disk(upload_dir)
    resp = put(client, v["id"], pan_card=("new.png", PNG, "image/png"))
    assert resp.status_code == 200
    doc_id = resp.json()["documents"][0]["id"]
    got = client.get(f"/documents/{doc_id}")
    assert got.content == PNG
    assert got.headers["content-type"] == "image/png"
    assert set(files_on_disk(upload_dir)).isdisjoint(old_files)
    assert len(files_on_disk(upload_dir)) == 1


def test_put_adds_gst_number_with_certificate(client, db, upload_dir):  # noqa: F811
    v = created(client)
    resp = put(client, v["id"], valid_data(gst_number="27ABCDE1234F1Z5"),
               gst_certificate=("g.jpg", JPG, "image/jpeg"))
    assert resp.status_code == 200
    assert [d["doc_type"] for d in resp.json()["documents"]] == ["PAN_CARD", "GST_CERTIFICATE"]
    assert len(files_on_disk(upload_dir)) == 2


def test_put_empty_file_input_means_keep_current(client, db, upload_dir):  # noqa: F811
    v = created(client)
    before = snapshot(db, upload_dir)
    resp = put(client, v["id"], pan_card=("", b"", "application/octet-stream"))
    assert resp.status_code == 200
    assert snapshot(db, upload_dir)[1:] == before[1:]


def test_put_validation_errors_422_change_nothing(client, db, upload_dir):  # noqa: F811
    v = created(client)
    before = snapshot(db, upload_dir)
    resp = put(client, v["id"], valid_data(email="nope", pan_number="ZZZZZ9999Z"),
               cancelled_cheque=pdf())
    assert resp.status_code == 422
    assert resp.json() == {"errors": {
        "email": "Enter a valid email address.",
        "pan_card": "Upload the PAN card copy for the new PAN number.",
    }}
    assert snapshot(db, upload_dir) == before


def test_put_empty_request_gets_our_errors(client, db):  # noqa: F811
    v = created(client)
    resp = client.put(f"/vendors/{v['id']}")
    assert resp.status_code == 422
    assert {"name", "email", "phone", "pan_number", "category",
            "address", "city", "pincode"} <= set(resp.json()["errors"])


def test_put_text_in_file_field_gets_our_error_shape(client, db):  # noqa: F811
    v = created(client)
    resp = client.put(f"/vendors/{v['id']}", data={**valid_data(), "pan_card": "not a file"})
    assert resp.status_code == 422
    assert "pan_card" in resp.json()["errors"]


def test_put_duplicate_of_deleted_vendor_is_422(client, db):  # noqa: F811
    other = created(client, email="other@x.example", pan_number="OTHER1234O")
    soft_delete(db, other["id"])
    v = created(client)
    resp = put(client, v["id"], valid_data(email="OTHER@x.example"))
    assert resp.status_code == 422
    assert resp.json() == {"errors": {"email": "This email is already registered."}}


def test_put_same_second_is_422_try_again(client, db, upload_dir, monkeypatch):  # noqa: F811
    v = created(client)
    # Force the replace to get the very name the current PAN card has.
    current = files_on_disk(upload_dir)[0]
    monkeypatch.setattr(vendors, "make_filename", lambda *a: current)
    before = snapshot(db, upload_dir)
    resp = put(client, v["id"], pan_card=pdf())
    assert resp.status_code == 422
    assert resp.json() == {"errors": {"pan_card": "Please try again in a moment."}}
    assert snapshot(db, upload_dir) == before


def test_put_old_file_delete_fails_still_200(client, db, upload_dir, monkeypatch):  # noqa: F811
    v = created(client)

    def cannot_delete(directory, name):
        raise PermissionError("file in use (simulated)")

    monkeypatch.setattr(vendors, "delete_file", cannot_delete)
    # A PNG, so the new name differs from the PDF created this same second.
    resp = put(client, v["id"], valid_data(name="Saved Anyway"),
               pan_card=("new.png", PNG, "image/png"))
    assert resp.status_code == 200
    assert client.get(f"/vendors/{v['id']}").json()["name"] == "Saved Anyway"
    assert len(files_on_disk(upload_dir)) == 2  # old one left as a stray


@pytest.mark.parametrize("bad", BAD_IDS)
def test_put_bad_or_missing_id_404(client, db, upload_dir, bad):  # noqa: F811
    resp = put(client, bad, pan_card=pdf())
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR
    assert files_on_disk(upload_dir) == []


def test_put_deleted_vendor_404_even_with_bad_data(client, db, upload_dir):  # noqa: F811
    v = created(client)
    soft_delete(db, v["id"])
    before = snapshot(db, upload_dir)
    resp = put(client, v["id"], valid_data(name=""), pan_card=pdf())
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR
    assert snapshot(db, upload_dir) == before


def test_put_vendor_deleted_after_commit_returns_saved_vendor(
        client, db, upload_dir, monkeypatch):  # noqa: F811
    """Soft-deleted by someone else right after the edit's commit: the edit
    was saved, so 200 with the vendor as saved (never 200 with null)."""
    v = created(client)
    real_delete = vendors.delete_file

    def delete_file_then_vendor_gone(directory, name):
        soft_delete(db, v["id"])
        return real_delete(directory, name)

    monkeypatch.setattr(vendors, "delete_file", delete_file_then_vendor_gone)
    resp = put(client, v["id"], valid_data(name="Raced"), pan_card=("new.png", PNG, "image/png"))
    assert resp.status_code == 200
    assert resp.json()["id"] == v["id"]
    assert resp.json()["name"] == "Raced"
    # From now on it is gone, like after any delete.
    assert client.get(f"/vendors/{v['id']}").status_code == 404


def test_put_never_returns_200_with_no_vendor(client, db, monkeypatch):  # noqa: F811
    """Defensive: even if update_vendor ever returned (None, {}), the
    route must not send 200 with body null."""
    import app.main as main
    v = created(client)
    monkeypatch.setattr(main, "update_vendor", lambda *a, **k: (None, {}))
    resp = put(client, v["id"])
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR


# ---------------------------------------------------------------------------
# DELETE /vendors/{vendor_id}
# ---------------------------------------------------------------------------

def test_delete_204_hides_vendor_keeps_rows_and_files(client, db, upload_dir):  # noqa: F811
    v = created(client)
    doc_id = v["documents"][0]["id"]
    files_before = files_on_disk(upload_dir)

    resp = client.delete(f"/vendors/{v['id']}")
    assert resp.status_code == 204
    assert resp.content == b""

    assert client.get(f"/vendors/{v['id']}").json() == NOT_FOUND_VENDOR
    assert client.get("/vendors").json()["items"] == []
    assert client.get(f"/documents/{doc_id}").json() == NOT_FOUND_DOC
    assert count(db, "vendors") == 1
    assert count(db, "documents") == 1
    assert files_on_disk(upload_dir) == files_before


def test_delete_twice_second_is_404(client, db):  # noqa: F811
    v = created(client)
    assert client.delete(f"/vendors/{v['id']}").status_code == 204
    resp = client.delete(f"/vendors/{v['id']}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR


def test_deleted_vendors_email_still_blocks_new_vendor(client, db):  # noqa: F811
    v = created(client)
    client.delete(f"/vendors/{v['id']}")
    resp = post(client, valid_data(pan_number="NEWPN1234N"), pan_card=pdf())
    assert resp.status_code == 422
    assert resp.json() == {"errors": {"email": "This email is already registered."}}


@pytest.mark.parametrize("bad", BAD_IDS)
def test_delete_bad_or_missing_id_404(client, db, bad):  # noqa: F811
    created(client)
    resp = client.delete(f"/vendors/{bad}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR
    assert client.get("/vendors").json()["total"] == 1
