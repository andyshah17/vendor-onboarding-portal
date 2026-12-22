"""Tests for app/files.py (file checks, naming, save and delete).

Every test that touches the disk uses pytest's tmp_path, a fresh empty
folder per test, so nothing is written into the real uploads folder.
"""

from datetime import datetime

import pytest

from app.files import (
    DOC_TYPES,
    MAX_FILE_SIZE,
    check_file,
    delete_file,
    detect_file_type,
    make_filename,
    resolve_upload_path,
    save_file,
)

PDF = b"%PDF-1.7\n rest of the file"
PNG = b"\x89PNG\r\n\x1a\n rest of the file"
JPG = b"\xff\xd8\xff\xe0 rest of the file"

NOW = datetime(2026, 12, 21, 9, 30, 15)


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

def test_constants_match_the_spec_and_schema():
    assert MAX_FILE_SIZE == 2 * 1024 * 1024
    assert DOC_TYPES == ("PAN_CARD", "GST_CERTIFICATE", "CANCELLED_CHEQUE")


# ---------------------------------------------------------------------------
# detect_file_type
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "data, expected",
    [(PDF, "pdf"), (PNG, "png"), (JPG, "jpg")],
)
def test_detect_each_allowed_type(data, expected):
    assert detect_file_type(data) == expected


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"hello, this is plain text",
        b"MZ\x90\x00 windows exe",          # .exe / .dll header
        b"PK\x03\x04 zip or docx",
        b"%PDF",                            # too short, missing the dash
        b"\x89PNG",                         # cut-off PNG signature
        b" %PDF-1.7",                       # signature not at the start
    ],
)
def test_detect_unknown_returns_none(data):
    assert detect_file_type(data) is None


# ---------------------------------------------------------------------------
# check_file
# ---------------------------------------------------------------------------

def test_check_ok_returns_extension_and_no_error():
    assert check_file(PDF) == ("pdf", None)
    assert check_file(PNG) == ("png", None)
    assert check_file(JPG) == ("jpg", None)


def test_check_empty_file_rejected():
    ext, error = check_file(b"")
    assert ext is None
    assert "empty" in error.lower()


def test_check_exactly_2mb_is_allowed():
    data = PDF + b"\0" * (MAX_FILE_SIZE - len(PDF))
    assert len(data) == MAX_FILE_SIZE
    assert check_file(data) == ("pdf", None)


def test_check_2mb_plus_one_byte_rejected():
    data = PDF + b"\0" * (MAX_FILE_SIZE - len(PDF) + 1)
    ext, error = check_file(data)
    assert ext is None
    assert "2 MB" in error


@pytest.mark.parametrize("data", [b"just some text", b"MZ\x90\x00 exe"])
def test_check_unknown_type_rejected(data):
    ext, error = check_file(data)
    assert ext is None
    assert "PDF, JPG or PNG" in error


def test_check_too_big_wins_over_unknown_type():
    # Size is checked before type, so a huge text file gets the size message.
    ext, error = check_file(b"x" * (MAX_FILE_SIZE + 1))
    assert ext is None
    assert "2 MB" in error


# ---------------------------------------------------------------------------
# make_filename
# ---------------------------------------------------------------------------

def test_make_filename_format():
    assert make_filename(12, "PAN_CARD", "pdf", NOW) == "12_PAN_CARD_20261221093015.pdf"


def test_make_filename_every_doc_type_and_ext():
    for doc_type in DOC_TYPES:
        for ext in ("pdf", "jpg", "png"):
            name = make_filename(1, doc_type, ext, NOW)
            assert name == f"1_{doc_type}_20261221093015.{ext}"


@pytest.mark.parametrize("vendor_id", [0, -1, True, False, "12", 1.0, None])
def test_make_filename_rejects_bad_vendor_id(vendor_id):
    with pytest.raises(ValueError):
        make_filename(vendor_id, "PAN_CARD", "pdf", NOW)


@pytest.mark.parametrize("doc_type", ["pan_card", "AADHAAR", "", "PAN_CARD/../x", None])
def test_make_filename_rejects_bad_doc_type(doc_type):
    with pytest.raises(ValueError):
        make_filename(1, doc_type, "pdf", NOW)


@pytest.mark.parametrize("ext", ["exe", "PDF", ".pdf", "jpeg", "", None])
def test_make_filename_rejects_bad_ext(ext):
    with pytest.raises(ValueError):
        make_filename(1, "PAN_CARD", ext, NOW)


# ---------------------------------------------------------------------------
# save_file
# ---------------------------------------------------------------------------

def test_save_returns_relative_name_and_writes_bytes(tmp_path):
    rel = save_file(tmp_path, "1_PAN_CARD_20261221093015.pdf", PDF)
    assert rel == "1_PAN_CARD_20261221093015.pdf"
    assert (tmp_path / rel).read_bytes() == PDF


def test_save_refuses_to_overwrite(tmp_path):
    name = "1_PAN_CARD_20261221093015.pdf"
    save_file(tmp_path, name, PDF)
    with pytest.raises(FileExistsError):
        save_file(tmp_path, name, PNG)
    # The original must be untouched.
    assert (tmp_path / name).read_bytes() == PDF


def test_save_creates_missing_folder(tmp_path):
    upload_dir = tmp_path / "uploads" / "nested"
    rel = save_file(upload_dir, "1_PAN_CARD_20261221093015.pdf", PDF)
    assert (upload_dir / rel).read_bytes() == PDF


@pytest.mark.parametrize(
    "name", ["", ".", "..", "../x.pdf", "a/b.pdf", "a\\b.pdf", "/abs.pdf"]
)
def test_save_rejects_bad_names(tmp_path, name):
    with pytest.raises(ValueError):
        save_file(tmp_path, name, PDF)


# Names that are fine on Linux but misbehave on Windows. They are rejected
# on every OS so the rule is the same wherever the server runs.
@pytest.mark.parametrize(
    "name",
    [
        "C:x.pdf",          # drive-relative path
        "ab:c.pdf",         # NTFS alternate data stream
        "a\x00b.pdf",       # NUL byte
        "a\nb.pdf",         # control character
        "a\x1fb.pdf",       # last control character (ord 31)
        "x.pdf.",           # Windows drops trailing dots...
        "x.pdf ",           # ...and trailing spaces
        "x.pdf. .",
        "NUL", "nul", "CON.pdf", "prn.pdf", "Aux.pdf", "nul.pdf",
        "COM1.pdf", "com9", "LPT1.pdf", "lpt9.tar.pdf",
    ],
)
def test_save_rejects_windows_unsafe_names(tmp_path, name):
    with pytest.raises(ValueError):
        save_file(tmp_path, name, PDF)
    assert list(tmp_path.iterdir()) == []


# Look-alikes of the reserved names are ordinary names and must still work.
@pytest.mark.parametrize(
    "name", ["CONSOLE.pdf", "COM10.pdf", "COM0.pdf", "xNUL.pdf", "LPT.pdf", "a.CON"]
)
def test_save_allows_names_that_only_look_reserved(tmp_path, name):
    rel = save_file(tmp_path, name, PDF)
    assert (tmp_path / rel).read_bytes() == PDF


# ---------------------------------------------------------------------------
# delete_file
# ---------------------------------------------------------------------------

def test_delete_true_then_false(tmp_path):
    rel = save_file(tmp_path, "1_PAN_CARD_20261221093015.pdf", PDF)
    assert delete_file(tmp_path, rel) is True
    assert not (tmp_path / rel).exists()
    # Second cleanup run: already gone, no error.
    assert delete_file(tmp_path, rel) is False


def test_delete_refuses_parent_path(tmp_path):
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()
    outside = tmp_path / "secret.txt"
    outside.write_text("keep me")
    with pytest.raises(ValueError):
        delete_file(upload_dir, "../secret.txt")
    assert outside.exists()


def test_delete_refuses_absolute_path(tmp_path):
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()
    outside = tmp_path / "secret.txt"
    outside.write_text("keep me")
    with pytest.raises(ValueError):
        delete_file(upload_dir, str(outside))
    assert outside.exists()


def test_delete_refuses_the_folder_itself_and_subfolders(tmp_path):
    (tmp_path / "sub").mkdir()
    for rel in ("", ".", "sub"):
        with pytest.raises(ValueError):
            delete_file(tmp_path, rel)
    assert (tmp_path / "sub").is_dir()


# ---------------------------------------------------------------------------
# resolve_upload_path (shared with the future download endpoint)
# ---------------------------------------------------------------------------

def test_resolve_inside_folder(tmp_path):
    path = resolve_upload_path(tmp_path, "1_PAN_CARD_20261221093015.pdf")
    assert path == (tmp_path / "1_PAN_CARD_20261221093015.pdf").resolve()


@pytest.mark.parametrize("rel", ["../x.pdf", "a/../../x.pdf"])
def test_resolve_rejects_escape(tmp_path, rel):
    with pytest.raises(ValueError):
        resolve_upload_path(tmp_path, rel)
