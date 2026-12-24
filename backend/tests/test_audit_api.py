"""Tests for GET /audit-log (the rules are tested in test_audit_db.py)."""

from __future__ import annotations

import pytest

from tests.test_api_edit_delete import put
from tests.test_api_read import created
from tests.test_api_vendors import client  # noqa: F401  (client is a fixture)
from tests.test_vendors import valid_data

PAGE_ERROR = {"errors": {"page": "Page must be a whole number of 1 or more."}}


def test_audit_log_lists_create_edit_and_delete_newest_first(client, db):  # noqa: F811
    v = created(client)
    put(client, v["id"], valid_data(city="Mumbai"))
    assert client.delete(f"/vendors/{v['id']}").status_code == 204
    resp = client.get("/audit-log")
    assert resp.status_code == 200
    body = resp.json()
    assert (body["page"], body["page_size"], body["total"], body["total_pages"]) == (1, 20, 3, 1)
    assert [i["action"] for i in body["items"]] == ["DELETE", "UPDATE", "CREATE"]
    update = body["items"][1]
    assert update["vendor_id"] == v["id"]
    assert update["vendor_name"] == v["name"]
    assert update["changed_by"] == "admin"
    assert update["changes"] == {"fields": {"city": {"old": "Pune", "new": "Mumbai"}}}
    assert set(update) == {"id", "vendor_id", "vendor_name", "action", "changed_by",
                           "changed_at", "changes"}


def test_audit_log_page_two_and_past_the_end(client, db):  # noqa: F811
    created(client)
    resp = client.get("/audit-log", params={"page": "2"})
    assert resp.status_code == 200
    assert resp.json()["items"] == []
    assert resp.json()["total"] == 1


@pytest.mark.parametrize("page", ["0", "abc", "-1", " 2", "1.5", ""])
def test_audit_log_bad_page_is_422_with_the_list_message(client, db, page):  # noqa: F811
    resp = client.get("/audit-log", params={"page": page})
    assert resp.status_code == 422
    assert resp.json() == PAGE_ERROR


def test_audit_log_never_exposes_internal_fields(client, db):  # noqa: F811
    v = created(client)
    assert client.delete(f"/vendors/{v['id']}").status_code == 204
    text = client.get("/audit-log").text
    for hidden in ("file_path", "is_deleted", "deleted_at"):
        assert hidden not in text
