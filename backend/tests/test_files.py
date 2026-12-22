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
    detect_file_type,
    make_filename,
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
