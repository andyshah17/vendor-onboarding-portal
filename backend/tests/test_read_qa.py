"""QA tests for the read side (T4).

    GET /vendors, GET /vendors/{id}, GET /documents/{id}
    validate_list_params, parse_id, list_vendors, find_document_file

Written by QA against the approved contract. Every route must answer
with our JSON shapes and never a 500, so the `api` client below turns
server exceptions into responses instead of raising them.
"""

from __future__ import annotations

from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.vendors import find_document_file, parse_id, validate_list_params
from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_vendors import JPG, PDF, PNG, valid_data
from tests.test_vendors_read import add_document, add_vendor

NOT_FOUND_VENDOR = {"error": "Vendor not found."}
NOT_FOUND_DOC = {"error": "Document not found."}
PAGE_ERROR = "Page must be a whole number of 1 or more."
SEARCH_TOO_LONG = "Search must be 100 characters or fewer."
LIST_KEYS = {"items", "page", "page_size", "total", "total_pages"}
VENDOR_KEYS = {"id", "name", "email", "phone", "pan_number", "gst_number", "category",
               "address", "city", "pincode", "status", "created_at", "updated_at"}


@pytest.fixture
def api(client):  # noqa: F811
    """Same app and overrides as `client`, but a crash comes back as a 500."""
    return TestClient(client.app, raise_server_exceptions=False)


def soft_delete(db, vendor_id: int) -> None:
    with db.cursor() as cur:
        cur.execute(
            "UPDATE vendors SET is_deleted = TRUE, deleted_at = %s WHERE id = %s",
            (datetime(2026, 12, 22), vendor_id),
        )


def listing(api, **q):
    resp = api.get("/vendors", params=q)
    assert resp.status_code == 200, resp.text
    return resp.json()


def names(api, **q):
    return sorted(v["name"] for v in listing(api, **q)["items"])


def snapshot(db):
    with db.cursor() as cur:
        cur.execute("SELECT * FROM vendors ORDER BY id")
        vendors = cur.fetchall()
        cur.execute("SELECT * FROM documents ORDER BY id")
        docs = cur.fetchall()
    return vendors, docs


def doc_with_file(db, upload_dir, file_path, content=PDF, n=1):
    """A live vendor whose PAN document row points at file_path (written if given)."""
    vid = add_vendor(db, n)
    if content is not None:
        target = upload_dir / file_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    return add_document(db, vid, file_path)


# ===========================================================================
# GET /vendors - page parameter
# ===========================================================================

@pytest.mark.parametrize("page", ["0", "-1", "1.5", "1e2", " 2", "2 ", "\uff12", "+1",
                                  "\u0968", "0x1", "1,000", "00", "", " ", "abc", "1\n"])
def test_list_bad_page_is_422_field_error(api, page):
    resp = api.get("/vendors", params={"page": page})
    assert resp.status_code == 422
    assert resp.json() == {"errors": {"page": PAGE_ERROR}}


@pytest.mark.parametrize("page,expected", [("1", 1), ("01", 1), ("002", 2)])
def test_list_page_leading_zeros_are_digits(api, db, page, expected):
    for n in range(1, 12):
        add_vendor(db, n)
    body = listing(api, page=page)
    assert body["page"] == expected
    assert len(body["items"]) == (10 if expected == 1 else 1)


def test_list_missing_page_is_one(api):
    assert listing(api)["page"] == 1


def test_list_huge_page_is_empty_not_error(api, db):
    add_vendor(db, 1)
    body = listing(api, page=str(10 ** 30))
    assert body["items"] == []
    assert body["page"] == 10 ** 30
    assert body["total"] == 1 and body["total_pages"] == 1


@pytest.mark.parametrize("digits", [4300, 4301, 5000])
def test_list_page_with_thousands_of_digits_never_500(api, digits):
    # Python refuses int() <-> str on more than 4300 digits by default.
    resp = api.get("/vendors", params={"page": "1" * digits})
    assert resp.status_code in (200, 422), resp.status_code
    if resp.status_code == 422:
        assert resp.json() == {"errors": {"page": PAGE_ERROR}}
    else:
        assert resp.json()["items"] == []


def test_list_repeated_page_param_does_not_crash(api, db):
    for n in range(1, 12):
        add_vendor(db, n)
    resp = api.get("/vendors?page=1&page=2")
    assert resp.status_code == 200
    assert resp.json()["page"] in (1, 2)


# ===========================================================================
# GET /vendors - totals and paging
# ===========================================================================

@pytest.mark.parametrize("count,pages", [(0, 0), (1, 1), (9, 1), (10, 1), (11, 2), (20, 2),
                                         (21, 3)])
def test_list_total_pages_exact(api, db, count, pages):
    for n in range(1, count + 1):
        add_vendor(db, n)
    body = listing(api)
    assert set(body) == LIST_KEYS
    assert body["total"] == count
    assert body["total_pages"] == pages
    assert body["page_size"] == 10
    assert len(body["items"]) == min(count, 10)


def test_list_last_page_and_one_past(api, db):
    for n in range(1, 21):
        add_vendor(db, n)
    assert len(listing(api, page="2")["items"]) == 10
    past = listing(api, page="3")
    assert past == {"items": [], "page": 3, "page_size": 10, "total": 20, "total_pages": 2}


def test_list_same_second_no_vendor_lost_or_repeated(api, db):
    same = datetime(2026, 12, 20, 9, 0, 0)
    ids = {add_vendor(db, n, created_at=same) for n in range(1, 36)}
    seen = []
    for p in range(1, 5):
        seen += [v["id"] for v in listing(api, page=str(p))["items"]]
    assert len(seen) == len(set(seen)) == 35
    assert set(seen) == ids
    assert seen == sorted(ids, reverse=True)


def test_list_order_newest_first_across_pages(api, db):
    # Created out of id order: created_at decides first, id only breaks ties.
    old = add_vendor(db, 1, created_at=datetime(2026, 1, 1))
    new = add_vendor(db, 2, created_at=datetime(2026, 12, 31))
    mid = add_vendor(db, 3, created_at=datetime(2026, 6, 1))
    assert [v["id"] for v in listing(api)["items"]] == [new, mid, old]


def test_list_items_have_exact_public_fields(api, client, db):  # noqa: F811
    resp = post(client, valid_data(gst_number="27ABCDE1234F1Z5"), pan_card=pdf(),
                gst_certificate=("g.png", PNG, "image/png"))
    assert resp.status_code == 201
    item = listing(api)["items"][0]
    assert set(item) == VENDOR_KEYS
    detail = resp.json()
    detail.pop("documents")
    assert item == detail


# ===========================================================================
# GET /vendors - deleted vendors
# ===========================================================================

def test_list_deleted_never_in_items_or_total(api, db):
    for n in range(1, 12):
        add_vendor(db, n)
    gone = add_vendor(db, 50, name="Ghost Traders", email="ghost@example.com",
                      created_at=datetime(2027, 1, 1))
    soft_delete(db, gone)
    body = listing(api)
    assert body["total"] == 11 and body["total_pages"] == 2
    all_ids = [v["id"] for p in ("1", "2") for v in listing(api, page=p)["items"]]
    assert gone not in all_ids


def test_search_matching_only_deleted_vendor(api, db):
    add_vendor(db, 1)
    add_vendor(db, 2, name="Ghost Traders", email="ghost@example.com", deleted=True)
    body = listing(api, search="ghost")
    assert body == {"items": [], "page": 1, "page_size": 10, "total": 0, "total_pages": 0}


def test_filters_never_show_deleted(api, db):
    add_vendor(db, 1, category="Services", status="Inactive", deleted=True)
    assert listing(api, category="services", status="inactive")["total"] == 0


# ===========================================================================
# GET /vendors - search
# ===========================================================================

@pytest.fixture
def tricky(db):
    """Vendors whose names contain LIKE wildcards and quote characters."""
    rows = {
        1: "100% Cotton", 2: "1000 Mills", 3: "a_b Corp", 4: "axb Corp",
        5: "Back\\slash Ltd", 6: "O'Brien Supplies", 7: 'Quote "Q" Co',
        8: "a%b Works", 9: "aXb Works", 10: "Plain Name",
    }
    for n, name in rows.items():
        add_vendor(db, n, name=name)
    return rows


@pytest.mark.parametrize("search,expected", [
    ("%", ["100% Cotton", "a%b Works"]),
    ("%%", []),
    ("_", ["a_b Corp"]),
    ("a_b", ["a_b Corp"]),
    ("a%b", ["a%b Works"]),
    ("\\", ["Back\\slash Ltd"]),
    ("k\\s", ["Back\\slash Ltd"]),
    ("'", ["O'Brien Supplies"]),
    ('"', ['Quote "Q" Co']),
    ("100%", ["100% Cotton"]),
    ("' OR '1'='1", []),
    ("'; DROP TABLE vendors; --", []),
    ("<script>alert(1)</script>", []),
])
def test_search_special_characters_match_literally(api, tricky, search, expected):
    assert names(api, search=search) == sorted(expected)


def test_search_injection_leaves_table_intact(api, db, tricky):
    api.get("/vendors", params={"search": "'; DROP TABLE vendors; --"})
    assert listing(api)["total"] == len(tricky)


def test_search_name_or_email_case_insensitive(api, db):
    add_vendor(db, 1, name="Zeta Foods", email="hello@zeta.example")
    add_vendor(db, 2, name="Other", email="ZETA.SALES@other.example")
    add_vendor(db, 3, name="Unrelated", email="u@x.example")
    assert names(api, search="ZeTa") == ["Other", "Zeta Foods"]


def test_search_is_trimmed(api, db):
    add_vendor(db, 1, name="Zeta Foods")
    add_vendor(db, 2, name="Other")
    assert names(api, search="  zeta \n") == ["Zeta Foods"]
    assert names(api, search="\tzeta\t") == ["Zeta Foods"]


@pytest.mark.parametrize("blank", ["", " ", "   ", "\n", "\t \n"])
def test_search_only_whitespace_is_no_filter(api, db, blank):
    add_vendor(db, 1)
    add_vendor(db, 2)
    assert listing(api, search=blank)["total"] == 2


def test_search_devanagari_and_emoji(api, db):
    add_vendor(db, 1, name="\u0938\u0942\u0930\u094d\u092f\u093e Traders")  # Devanagari
    add_vendor(db, 2, name="Rocket \U0001F680 Parts")
    add_vendor(db, 3, name="Plain")
    assert names(api, search="\u0938\u0942\u0930\u094d\u092f\u093e") == [
        "\u0938\u0942\u0930\u094d\u092f\u093e Traders"]
    assert names(api, search="\U0001F680") == ["Rocket \U0001F680 Parts"]


@pytest.mark.parametrize("search,ok", [
    ("a" * 100, True),
    ("a" * 101, False),
    ("  " + "a" * 100 + "  ", True),       # trimmed first
    ("\u0915" * 100, True),                # 100 Devanagari letters
    ("\u0915" * 101, False),
    ("\U0001F680" * 100, True),            # 100 emoji = 100 characters
    ("\U0001F680" * 101, False),
    ("a" * 5000, False),
])
def test_search_length_boundaries(api, search, ok):
    resp = api.get("/vendors", params={"search": search})
    if ok:
        assert resp.status_code == 200
    else:
        assert resp.status_code == 422
        assert resp.json() == {"errors": {"search": SEARCH_TOO_LONG}}


def test_search_nul_character_does_not_crash(api, db):
    add_vendor(db, 1)
    resp = api.get("/vendors", params={"search": "a\x00b"})
    assert resp.status_code in (200, 422)


def test_search_reflected_html_is_json_not_page(api):
    resp = api.get("/vendors", params={"search": "<script>alert(1)</script>"})
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/json")


# ===========================================================================
# GET /vendors - category and status filters
# ===========================================================================

@pytest.fixture
def mixed(db):
    add_vendor(db, 1, name="IT Active", category="IT", status="Active")
    add_vendor(db, 2, name="IT Inactive", category="IT", status="Inactive")
    add_vendor(db, 3, name="Svc Active", category="Services", status="Active")
    add_vendor(db, 4, name="Log Inactive", category="Logistics", status="Inactive")


@pytest.mark.parametrize("q,expected", [
    ({"category": "it"}, ["IT Active", "IT Inactive"]),
    ({"category": "IT "}, ["IT Active", "IT Inactive"]),
    ({"category": " logistics"}, ["Log Inactive"]),
    ({"status": "INACTIVE"}, ["IT Inactive", "Log Inactive"]),
    ({"status": "active"}, ["IT Active", "Svc Active"]),
    ({"category": "it", "status": "inactive"}, ["IT Inactive"]),
    ({"category": "Manufacturing"}, []),
    ({"category": "", "status": ""}, ["IT Active", "IT Inactive", "Log Inactive",
                                       "Svc Active"]),
    ({"category": "  ", "status": "  "}, ["IT Active", "IT Inactive", "Log Inactive",
                                           "Svc Active"]),
    ({"search": "active", "category": "it", "status": "active"}, ["IT Active"]),
    ({"search": "svc", "category": "it"}, []),
])
def test_filters(api, mixed, q, expected):
    assert names(api, **q) == expected


@pytest.mark.parametrize("q,field", [
    ({"category": "Unknown"}, "category"),
    ({"category": "I T"}, "category"),
    ({"category": "IT,Services"}, "category"),
    ({"category": "%"}, "category"),
    ({"status": "Deleted"}, "status"),
    ({"status": "activ"}, "status"),
    ({"status": "Active\x00"}, "status"),
])
def test_unknown_filter_is_422(api, q, field):
    resp = api.get("/vendors", params=q)
    assert resp.status_code == 422
    assert set(resp.json()) == {"errors"}
    assert set(resp.json()["errors"]) == {field}


def test_all_param_errors_at_once(api):
    resp = api.get("/vendors", params={"page": "0", "search": "x" * 101,
                                       "category": "Food", "status": "Gone"})
    assert resp.status_code == 422
    assert set(resp.json()["errors"]) == {"page", "search", "category", "status"}


def test_validate_list_params_non_string_values_do_not_crash():
    # Called directly (not via HTTP), wrong types must not raise.
    for raw in ({"page": None}, {"search": None}, {"category": None, "status": None}):
        clean, errors = validate_list_params(raw)
        assert errors == {}


# ===========================================================================
# GET /vendors/{id}
# ===========================================================================

@pytest.mark.parametrize("bad", ["0", "-1", "abc", "1.0", "+1", "%201", "1%20", "4294967296",
                                 "18446744073709551616", "1e3", "0x1", "\u0661",
                                 "\uff11", "%2e%2e", "1%00", "1" * 5000])
def test_detail_bad_id_is_404(api, db, bad):
    add_vendor(db, 1)
    resp = api.get(f"/vendors/{bad}")
    assert resp.status_code == 404, (bad, resp.status_code)
    assert resp.json() == NOT_FOUND_VENDOR


def test_detail_max_id_is_404_not_error(api):
    resp = api.get("/vendors/4294967295")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR


def test_detail_leading_zero_id_finds_vendor(api, db):
    vid = add_vendor(db, 1)
    resp = api.get(f"/vendors/{vid:05d}")
    assert resp.status_code == 200
    assert resp.json()["id"] == vid


def test_detail_shape_exact(api, client, db):  # noqa: F811
    resp = post(client, valid_data(gst_number="27ABCDE1234F1Z5"), pan_card=pdf(),
                gst_certificate=("g.png", PNG, "image/png"),
                cancelled_cheque=("c.jpg", JPG, "image/jpeg"))
    vid = resp.json()["id"]
    body = api.get(f"/vendors/{vid}").json()
    assert set(body) == VENDOR_KEYS | {"documents"}
    assert len(body["documents"]) == 3
    for d in body["documents"]:
        assert set(d) == {"id", "doc_type", "uploaded_at"}
    assert {d["doc_type"] for d in body["documents"]} == {
        "PAN_CARD", "GST_CERTIFICATE", "CANCELLED_CHEQUE"}


def test_detail_of_deleted_vendor_hides_even_with_documents(api, client, db):  # noqa: F811
    vid = post(client, pan_card=pdf()).json()["id"]
    soft_delete(db, vid)
    resp = api.get(f"/vendors/{vid}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_VENDOR


def test_detail_other_vendor_documents_not_mixed_in(api, db, upload_dir):
    a = add_vendor(db, 1)
    b = add_vendor(db, 2)
    add_document(db, a, "a.pdf")
    add_document(db, b, "b.pdf")
    add_document(db, b, "b2.png", doc_type="GST_CERTIFICATE")
    assert len(api.get(f"/vendors/{a}").json()["documents"]) == 1
    assert len(api.get(f"/vendors/{b}").json()["documents"]) == 2


# ===========================================================================
# GET /documents/{id}
# ===========================================================================

def stored_name(db, doc_id: int) -> str:
    with db.cursor() as cur:
        cur.execute("SELECT file_path FROM documents WHERE id = %s", (doc_id,))
        return cur.fetchone()["file_path"]


@pytest.mark.parametrize("bad", ["0", "-1", "abc", "1.0", "+1", "4294967296", "\u0661",
                                 "%2e%2e", "1" * 5000, "999999"])
def test_document_bad_id_is_404(api, bad):
    resp = api.get(f"/documents/{bad}")
    assert resp.status_code == 404, (bad, resp.status_code)
    assert resp.json() == NOT_FOUND_DOC


@pytest.mark.parametrize("flag,disposition", [
    (None, "inline"), ("0", "inline"), ("false", "inline"), ("yes", "inline"),
    ("no", "inline"), (" 1", "inline"),
    ("1", "attachment"), ("true", "attachment"), ("TRUE", "attachment"),
    ("tRuE", "attachment"),
])
def test_document_disposition(api, client, db, flag, disposition):  # noqa: F811
    doc_id = post(client, pan_card=pdf()).json()["documents"][0]["id"]
    params = {} if flag is None else {"download": flag}
    resp = api.get(f"/documents/{doc_id}", params=params)
    assert resp.status_code == 200
    assert resp.content == PDF
    assert resp.headers["content-disposition"] == (
        f'{disposition}; filename="{stored_name(db, doc_id)}"')
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["content-type"] == "application/pdf"


def test_document_bytes_equal_stored_file(api, client, db, upload_dir):  # noqa: F811
    doc_id = post(client, pan_card=pdf()).json()["documents"][0]["id"]
    on_disk = (upload_dir / stored_name(db, doc_id)).read_bytes()
    assert api.get(f"/documents/{doc_id}").content == on_disk


def test_document_media_type_from_extension_not_content(api, db, upload_dir):
    # PNG bytes in a .pdf file: the extension decides (we named it on upload).
    doc_id = doc_with_file(db, upload_dir, "1_PAN_CARD_1.pdf", content=PNG)
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/pdf"
    assert resp.headers["x-content-type-options"] == "nosniff"


def test_document_of_deleted_vendor_404_and_file_kept(api, client, db, upload_dir):  # noqa: F811
    vendor = post(client, pan_card=pdf()).json()
    doc_id = vendor["documents"][0]["id"]
    soft_delete(db, vendor["id"])
    for flag in (None, "1"):
        resp = api.get(f"/documents/{doc_id}", params={} if flag is None else {"download": flag})
        assert resp.status_code == 404
        assert resp.json() == NOT_FOUND_DOC
    assert (upload_dir / stored_name(db, doc_id)).is_file()


@pytest.mark.parametrize("file_path,content", [
    ("page.html", b"<script>alert(1)</script>"),
    ("note.txt", b"hello"),
    ("x.jpeg", JPG),
    ("x.gif", b"GIF89a"),
    ("x.svg", b"<svg onload=alert(1)>"),
    ("x.pdf.html", b"<html>"),
    ("noext", PDF),
    ("x.", PDF),
])
def test_document_unknown_extension_on_disk_is_404(api, db, upload_dir, file_path, content):
    doc_id = doc_with_file(db, upload_dir, file_path, content=content)
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


def test_document_folder_is_404(api, db, upload_dir):
    (upload_dir / "folder.pdf").mkdir()
    doc_id = doc_with_file(db, upload_dir, "folder.pdf", content=None)
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


@pytest.mark.parametrize("file_path", ["", ".", "./", "sub/.."])
def test_document_path_is_uploads_folder_itself_404(api, db, upload_dir, file_path):
    doc_id = doc_with_file(db, upload_dir, file_path, content=None)
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


@pytest.mark.parametrize("kind", ["parent", "nested", "absolute", "absolute_slash",
                                  "backslash"])
def test_document_path_outside_uploads_404(api, db, upload_dir, kind):
    secret = upload_dir.parent / "secret.pdf"
    secret.write_bytes(PDF)
    file_path = {
        "parent": "../secret.pdf",
        "nested": "sub/../../secret.pdf",
        "absolute": str(secret),
        "absolute_slash": secret.as_posix(),
        "backslash": "..\\secret.pdf",
    }[kind]
    (upload_dir / "sub").mkdir(exist_ok=True)
    vid = add_vendor(db, 1)
    doc_id = add_document(db, vid, file_path)
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


def test_document_in_subfolder_inside_uploads_does_not_crash(api, db, upload_dir):
    doc_id = doc_with_file(db, upload_dir, "sub/../inside.pdf")
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code in (200, 404)


@pytest.mark.parametrize("file_path", ["a\x00.pdf", "NUL.pdf", "nul", "x.pdf ",
                                       "<>:|?.pdf", "a" * 251 + ".pdf"])
def test_document_strange_stored_paths_never_500(api, db, file_path):
    vid = add_vendor(db, 1)
    doc_id = add_document(db, vid, file_path)
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code == 404, resp.status_code
    assert resp.json() == NOT_FOUND_DOC


def test_document_uppercase_extension_on_disk(api, db, upload_dir):
    # Our files are always lower case; an upper-case one must be either
    # refused (404) or served with the right type - never anything else.
    doc_id = doc_with_file(db, upload_dir, "X.PDF")
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code in (200, 404)
    if resp.status_code == 200:
        assert resp.headers["content-type"] == "application/pdf"
        assert resp.headers["x-content-type-options"] == "nosniff"
    else:
        assert resp.json() == NOT_FOUND_DOC


def test_document_file_removed_from_disk_404(api, db, upload_dir):
    doc_id = doc_with_file(db, upload_dir, "gone.png", content=PNG)
    (upload_dir / "gone.png").unlink()
    resp = api.get(f"/documents/{doc_id}", params={"download": "1"})
    assert resp.status_code == 404
    assert resp.json() == NOT_FOUND_DOC


def test_document_empty_file_on_disk_does_not_crash(api, db, upload_dir):
    doc_id = doc_with_file(db, upload_dir, "empty.pdf", content=b"")
    resp = api.get(f"/documents/{doc_id}")
    assert resp.status_code in (200, 404)


def test_find_document_file_direct_returns_none_for_outside(db, upload_dir):
    (upload_dir.parent / "secret.png").write_bytes(PNG)
    vid = add_vendor(db, 1)
    doc_id = add_document(db, vid, "../secret.png")
    assert find_document_file(db, upload_dir, doc_id) is None


# ===========================================================================
# parse_id direct
# ===========================================================================

@pytest.mark.parametrize("raw", [None, 5, 5.0, ["1"], "1" * 5000, "\u0967", "\uff11",
                                 "1\n", "\n1"])
def test_parse_id_rejects_wrong_types_and_text(raw):
    assert parse_id(raw) is None


# ===========================================================================
# Wrong methods, and the read routes never change anything
# ===========================================================================

@pytest.mark.parametrize("method,path", [
    ("HEAD", "/vendors"), ("HEAD", "/vendors/1"), ("HEAD", "/documents/1"),
    ("POST", "/vendors/1"), ("POST", "/documents/1"), ("PUT", "/documents/1"),
    ("DELETE", "/documents/1"), ("PATCH", "/vendors/1"),
])
def test_other_methods_never_500(api, db, method, path):
    add_vendor(db, 1)
    resp = api.request(method, path)
    assert resp.status_code < 500, (method, path, resp.status_code)


def test_read_routes_do_not_change_db_or_disk(api, client, db, upload_dir):  # noqa: F811
    v1 = post(client, valid_data(gst_number="27ABCDE1234F1Z5"), pan_card=pdf(),
              gst_certificate=("g.png", PNG, "image/png")).json()
    v2 = post(client, valid_data(email="b@b.example", pan_number="BBBBB1111B"),
              pan_card=pdf()).json()
    soft_delete(db, v2["id"])
    before = snapshot(db)
    files_before = sorted((p.name, p.read_bytes()) for p in upload_dir.iterdir())

    api.get("/vendors")
    api.get("/vendors", params={"search": "acme", "category": "it", "status": "active",
                                "page": "2"})
    api.get("/vendors", params={"page": "abc"})
    for vid in (v1["id"], v2["id"], 999999):
        api.get(f"/vendors/{vid}")
    for d in v1["documents"] + v2["documents"]:
        api.get(f"/documents/{d['id']}")
        api.get(f"/documents/{d['id']}", params={"download": "1"})
    api.head("/vendors")

    assert snapshot(db) == before
    assert sorted((p.name, p.read_bytes()) for p in upload_dir.iterdir()) == files_before
