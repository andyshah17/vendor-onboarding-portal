"""QA tests for app/files.py (task T2). Written by the QA tester.

Tests the contract approved for T2. A failing test here is a finding,
not something to fix by changing the assertion.
"""

import os
import sys
from datetime import datetime
from pathlib import Path

import pytest

from app.files import (
    MAX_FILE_SIZE,
    check_file,
    delete_file,
    make_filename,
    resolve_upload_path,
    save_file,
)

MB2 = 2 * 1024 * 1024
PDF = b"%PDF-1.7\n"
PNG = b"\x89PNG\r\n\x1a\n"
JPG = b"\xff\xd8\xff\xe0"
NOW = datetime(2026, 12, 21, 9, 30, 15)
WINDOWS = sys.platform == "win32"


# ---------------------------------------------------------------------------
# check_file
# ---------------------------------------------------------------------------

def test_max_size_is_exactly_2_mib():
    assert MAX_FILE_SIZE == MB2


@pytest.mark.parametrize(
    "data, ext",
    [(PDF + b"\0" * (MB2 - len(PDF)), "pdf"),
     (PNG + b"\0" * (MB2 - len(PNG)), "png"),
     (JPG + b"\0" * (MB2 - len(JPG)), "jpg")],
)
def test_exactly_2mb_each_type_ok(data, ext):
    assert len(data) == MB2
    assert check_file(data) == (ext, None)


def test_2mb_minus_one_ok():
    data = PDF + b"\0" * (MB2 - 1 - len(PDF))
    assert check_file(data) == ("pdf", None)


@pytest.mark.parametrize("sig", [PDF, PNG, JPG])
def test_2mb_plus_one_rejected_for_every_type(sig):
    data = sig + b"\0" * (MB2 + 1 - len(sig))
    ext, err = check_file(data)
    assert ext is None and err


@pytest.mark.parametrize(
    "data",
    [
        b"%PDF",                      # truncated PDF signature
        b"%PDF ",                     # wrong 5th byte
        b"%pdf-1.7",                  # lowercase
        b" %PDF-1.7",                 # leading space
        b"\xef\xbb\xbf%PDF-1.7",      # UTF-8 BOM before signature
        b"\n%PDF-1.7",                # leading newline
        b"\x89PNG",                   # truncated PNG
        b"\x89PNG\r\n\x1a",           # PNG one byte short
        b"\x89png\r\n\x1a\n",         # lowercase png
        b"\xff\xd8",                  # truncated JPG
        b"\xff\xd8\xfe",              # wrong 3rd JPG byte
        b"MZ\x90\x00",                # Windows exe
        b"PK\x03\x04",                # zip / docx
        b"GIF89a",                    # gif
        b"RIFF\x00\x00\x00\x00WEBP",  # webp
        b"<svg xmlns='http://www.w3.org/2000/svg'></svg>",
        b"<html><script>alert(1)</script></html>",
        b"\x7fELF",                   # linux binary
        b"%!PS-Adobe",                # postscript
        b"just some text, renamed to .pdf",
        b"\0",                        # single null byte
        b" ",                         # single space
    ],
)
def test_disguised_or_unknown_bytes_rejected(data):
    ext, err = check_file(data)
    assert ext is None
    assert isinstance(err, str) and err


def test_signature_later_in_file_does_not_count():
    ext, err = check_file(b"MZ" + PDF)
    assert ext is None and err


def test_exact_signature_only_is_accepted():
    assert check_file(b"%PDF-") == ("pdf", None)
    assert check_file(PNG) == ("png", None)
    assert check_file(b"\xff\xd8\xff") == ("jpg", None)


def test_empty_message_differs_from_type_message():
    _, empty = check_file(b"")
    _, bad = check_file(b"xyz")
    _, big = check_file(b"x" * (MB2 + 1))
    assert len({empty, bad, big}) == 3


def test_huge_disguised_file_gets_size_error_not_type_error():
    _, big_bad = check_file(b"MZ" + b"\0" * MB2)
    _, big_pdf = check_file(PDF + b"\0" * MB2)
    assert big_bad == big_pdf


def test_bytearray_input_works():
    assert check_file(bytearray(PDF)) == ("pdf", None)


def test_check_file_does_not_modify_input():
    data = bytearray(PNG + b"rest")
    before = bytes(data)
    check_file(data)
    assert bytes(data) == before


# ---------------------------------------------------------------------------
# make_filename
# ---------------------------------------------------------------------------

def test_make_filename_contract_example():
    assert make_filename(12, "PAN_CARD", "pdf", NOW) == "12_PAN_CARD_20261221093015.pdf"


@pytest.mark.parametrize(
    "now, stamp",
    [
        (datetime(2026, 12, 31, 23, 59, 59), "20261231235959"),
        (datetime(2027, 1, 1, 0, 0, 0), "20270101000000"),
        (datetime(2028, 2, 29, 12, 0, 0), "20280229120000"),
        (datetime(2026, 1, 2, 3, 4, 5), "20260102030405"),  # zero padding
    ],
)
def test_make_filename_timestamp_boundaries(now, stamp):
    assert make_filename(1, "GST_CERTIFICATE", "png", now) == f"1_GST_CERTIFICATE_{stamp}.png"


def test_make_filename_ignores_microseconds():
    now = datetime(2026, 12, 21, 9, 30, 15, 999999)
    assert make_filename(5, "CANCELLED_CHEQUE", "jpg", now) == "5_CANCELLED_CHEQUE_20261221093015.jpg"


def test_make_filename_large_id():
    assert make_filename(10**12, "PAN_CARD", "pdf", NOW).startswith("1000000000000_PAN_CARD_")


@pytest.mark.parametrize(
    "vendor_id",
    [0, -1, True, False, 1.0, 12.5, "12", " 12", None, [12], float("nan"), float("inf")],
)
def test_make_filename_bad_vendor_id(vendor_id):
    with pytest.raises(ValueError):
        make_filename(vendor_id, "PAN_CARD", "pdf", NOW)


@pytest.mark.parametrize(
    "doc_type",
    ["pan_card", "Pan_Card", "PAN_CARD ", " PAN_CARD", "PAN_CARD\n", "PAN CARD",
     "", None, "../PAN_CARD", "PAN_CARD/x", "OTHER"],
)
def test_make_filename_bad_doc_type(doc_type):
    with pytest.raises(ValueError):
        make_filename(1, doc_type, "pdf", NOW)


@pytest.mark.parametrize(
    "ext",
    ["PDF", "Pdf", "pdf ", " pdf", ".pdf", "jpeg", "JPG", "gif", "exe", "",
     None, "pdf\n", "pdf/../x", "pdf\0"],
)
def test_make_filename_bad_ext(ext):
    with pytest.raises(ValueError):
        make_filename(1, "PAN_CARD", ext, NOW)


def test_make_filename_output_is_plain_and_savable(tmp_path):
    name = make_filename(7, "CANCELLED_CHEQUE", "jpg", NOW)
    assert "/" not in name and "\\" not in name and ":" not in name
    assert save_file(tmp_path, name, JPG) == name
    assert (tmp_path / name).read_bytes() == JPG


# ---------------------------------------------------------------------------
# save_file
# ---------------------------------------------------------------------------

def test_refused_overwrite_keeps_original_bytes_exactly(tmp_path):
    original = PDF + b"original content" * 1000
    save_file(tmp_path, "1_PAN_CARD_20261221093015.pdf", original)
    stat_before = (tmp_path / "1_PAN_CARD_20261221093015.pdf").stat()
    with pytest.raises(FileExistsError):
        save_file(tmp_path, "1_PAN_CARD_20261221093015.pdf", PNG + b"new")
    path = tmp_path / "1_PAN_CARD_20261221093015.pdf"
    assert path.read_bytes() == original
    assert path.stat().st_size == stat_before.st_size
    assert sorted(p.name for p in tmp_path.iterdir()) == ["1_PAN_CARD_20261221093015.pdf"]


def test_refused_overwrite_with_empty_data_keeps_original(tmp_path):
    save_file(tmp_path, "a.pdf", PDF)
    with pytest.raises(FileExistsError):
        save_file(tmp_path, "a.pdf", b"")
    assert (tmp_path / "a.pdf").read_bytes() == PDF


@pytest.mark.skipif(not WINDOWS, reason="Windows is case-insensitive")
def test_case_only_different_name_does_not_overwrite(tmp_path):
    save_file(tmp_path, "a.pdf", PDF)
    with pytest.raises(FileExistsError):
        save_file(tmp_path, "A.PDF", PNG)
    assert (tmp_path / "a.pdf").read_bytes() == PDF


def test_save_creates_nested_missing_folders(tmp_path):
    target = tmp_path / "x" / "y" / "uploads"
    assert save_file(target, "a.pdf", PDF) == "a.pdf"
    assert (target / "a.pdf").read_bytes() == PDF


def test_save_with_str_upload_dir(tmp_path):
    assert save_file(str(tmp_path), "a.pdf", PDF) == "a.pdf"
    assert (tmp_path / "a.pdf").read_bytes() == PDF


def test_save_returns_relative_name_not_absolute(tmp_path):
    rel = save_file(tmp_path, "a.pdf", PDF)
    assert not Path(rel).is_absolute()
    assert resolve_upload_path(tmp_path, rel) == (tmp_path / "a.pdf").resolve()


def test_save_writes_exact_2mb_bytes(tmp_path):
    data = PDF + os.urandom(MB2 - len(PDF))
    save_file(tmp_path, "big.pdf", data)
    assert (tmp_path / "big.pdf").read_bytes() == data


def test_save_unicode_name(tmp_path):
    name = "\u0928\u093e\u092e.pdf"
    assert save_file(tmp_path, name, PDF) == name
    assert (tmp_path / name).read_bytes() == PDF


@pytest.mark.parametrize(
    "name",
    [
        "", ".", "..", "../x.pdf", "..\\x.pdf", "a/b.pdf", "a\\b.pdf",
        "/x.pdf", "\\x.pdf", "sub/", "./x.pdf", ".\\x.pdf",
        "a\0b.pdf",
        None, 123, b"x.pdf",
    ],
)
def test_save_rejects_non_plain_names(tmp_path, name):
    up = tmp_path / "up"
    with pytest.raises(ValueError):
        save_file(up, name, PDF)
    # nothing written anywhere under tmp_path
    assert [p for p in tmp_path.rglob("*") if p.is_file()] == []


def test_save_rejects_absolute_path_name(tmp_path):
    up = tmp_path / "up"
    outside = tmp_path / "outside.pdf"
    with pytest.raises(ValueError):
        save_file(up, str(outside), PDF)
    assert not outside.exists()


@pytest.mark.skipif(not WINDOWS, reason="drive-relative names are Windows only")
def test_save_rejects_drive_relative_name_same_drive(tmp_path):
    # "C:x.pdf" (same drive as upload_dir) is not a plain file name.
    drive = Path(tmp_path).resolve().drive        # e.g. "C:"
    name = f"{drive}x.pdf"
    with pytest.raises(ValueError):
        save_file(tmp_path, name, PDF)
    assert list(tmp_path.iterdir()) == []


@pytest.mark.skipif(not WINDOWS, reason="drive-relative names are Windows only")
def test_save_rejects_drive_relative_name_other_drive(tmp_path):
    drive = Path(tmp_path).resolve().drive
    other = "Q:" if drive.upper() != "Q:" else "R:"
    with pytest.raises(ValueError):
        save_file(tmp_path, f"{other}x.pdf", PDF)
    assert list(tmp_path.iterdir()) == []


@pytest.mark.skipif(not WINDOWS, reason="NTFS alternate data streams")
def test_save_rejects_colon_in_name(tmp_path):
    # "ab:c.pdf" on NTFS writes to a hidden stream of a file named "ab".
    with pytest.raises(ValueError):
        save_file(tmp_path, "ab:c.pdf", PDF)
    assert list(tmp_path.iterdir()) == []


@pytest.mark.skipif(not WINDOWS, reason="Windows reserved device names")
@pytest.mark.parametrize("name", ["NUL", "CON.pdf", "nul.pdf", "COM1.pdf"])
def test_save_rejects_reserved_device_names(tmp_path, name):
    # Writing to NUL silently throws the data away but returns success.
    try:
        rel = save_file(tmp_path, name, PDF)
    except ValueError:
        return
    stored = resolve_upload_path(tmp_path, rel)
    assert stored.is_file() and stored.read_bytes() == PDF, (
        f"save_file({name!r}) returned {rel!r} but the bytes are not in a real file"
    )


@pytest.mark.skipif(not WINDOWS, reason="Windows strips trailing dots/spaces")
@pytest.mark.parametrize("name", ["x.pdf.", "x.pdf ", "x.pdf. ."])
def test_save_returned_name_matches_file_on_disk(tmp_path, name):
    # Windows silently drops trailing dots/spaces, so the returned name would
    # not be the name on disk. Either refuse it or return the real name.
    try:
        rel = save_file(tmp_path, name, PDF)
    except ValueError:
        return
    assert [p.name for p in tmp_path.iterdir()] == [rel]


# ---------------------------------------------------------------------------
# delete_file
# ---------------------------------------------------------------------------

def test_delete_double_delete(tmp_path):
    save_file(tmp_path, "a.pdf", PDF)
    assert delete_file(tmp_path, "a.pdf") is True
    assert delete_file(tmp_path, "a.pdf") is False
    assert not (tmp_path / "a.pdf").exists()


def test_delete_missing_in_missing_upload_dir_is_false(tmp_path):
    assert delete_file(tmp_path / "nope", "a.pdf") is False


def test_delete_only_removes_the_named_file(tmp_path):
    save_file(tmp_path, "a.pdf", PDF)
    save_file(tmp_path, "b.pdf", PDF)
    delete_file(tmp_path, "a.pdf")
    assert [p.name for p in tmp_path.iterdir()] == ["b.pdf"]


@pytest.mark.parametrize("rel", ["", ".", "./", "sub/..", "sub/../."])
def test_delete_refuses_upload_dir_itself(tmp_path, rel):
    (tmp_path / "keep.pdf").write_bytes(PDF)
    (tmp_path / "sub").mkdir()
    with pytest.raises(ValueError):
        delete_file(tmp_path, rel)
    assert (tmp_path / "keep.pdf").exists()


@pytest.mark.parametrize(
    "rel", ["../outside.pdf", "..\\outside.pdf", "sub/../../outside.pdf", "sub/../../up/../outside.pdf"]
)
def test_delete_refuses_parent_traversal(tmp_path, rel):
    up = tmp_path / "up"
    (up / "sub").mkdir(parents=True)
    outside = tmp_path / "outside.pdf"
    outside.write_bytes(PDF)
    with pytest.raises(ValueError):
        delete_file(up, rel)
    assert outside.read_bytes() == PDF


def test_delete_refuses_absolute_path_outside(tmp_path):
    up = tmp_path / "up"
    up.mkdir()
    outside = tmp_path / "outside.pdf"
    outside.write_bytes(PDF)
    with pytest.raises(ValueError):
        delete_file(up, str(outside.resolve()))
    assert outside.exists()


def test_delete_refuses_sibling_folder_with_same_prefix(tmp_path):
    # "uploads_evil" starts with "uploads" as a string but is not inside it.
    up = tmp_path / "uploads"
    up.mkdir()
    evil = tmp_path / "uploads_evil"
    evil.mkdir()
    (evil / "x.pdf").write_bytes(PDF)
    with pytest.raises(ValueError):
        delete_file(up, "../uploads_evil/x.pdf")
    assert (evil / "x.pdf").exists()


def test_delete_refuses_a_folder_inside(tmp_path):
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "a.pdf").write_bytes(PDF)
    with pytest.raises(ValueError):
        delete_file(tmp_path, "sub")
    assert (tmp_path / "sub" / "a.pdf").exists()


def test_delete_file_in_subfolder_inside_is_allowed(tmp_path):
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "a.pdf").write_bytes(PDF)
    assert delete_file(tmp_path, "sub/a.pdf") is True


def test_delete_absolute_path_inside_is_allowed_or_refused_but_safe(tmp_path):
    # An absolute path that points inside upload_dir: never deletes anything else.
    (tmp_path / "a.pdf").write_bytes(PDF)
    (tmp_path / "b.pdf").write_bytes(PDF)
    try:
        delete_file(tmp_path, str((tmp_path / "a.pdf").resolve()))
    except ValueError:
        pass
    assert (tmp_path / "b.pdf").exists()


def _symlink_or_skip(link: Path, target: Path, is_dir=False):
    try:
        link.symlink_to(target, target_is_directory=is_dir)
    except (OSError, NotImplementedError) as e:
        pytest.skip(f"symlinks unavailable: {e}")


def test_delete_refuses_symlink_pointing_outside(tmp_path):
    up = tmp_path / "up"
    up.mkdir()
    outside = tmp_path / "secret.pdf"
    outside.write_bytes(PDF)
    _symlink_or_skip(up / "link.pdf", outside)
    with pytest.raises(ValueError):
        delete_file(up, "link.pdf")
    assert outside.read_bytes() == PDF


def test_delete_refuses_through_symlinked_folder_pointing_outside(tmp_path):
    up = tmp_path / "up"
    up.mkdir()
    other = tmp_path / "other"
    other.mkdir()
    (other / "x.pdf").write_bytes(PDF)
    _symlink_or_skip(up / "dirlink", other, is_dir=True)
    with pytest.raises(ValueError):
        delete_file(up, "dirlink/x.pdf")
    assert (other / "x.pdf").exists()


def test_delete_with_null_byte_never_deletes(tmp_path):
    # Not in the contract whether this raises or returns False; it must
    # never delete "a.pdf" and must never report success.
    (tmp_path / "a.pdf").write_bytes(PDF)
    try:
        result = delete_file(tmp_path, "a.pdf\0")
    except ValueError:
        result = None
    assert result is not True
    assert (tmp_path / "a.pdf").exists()


# ---------------------------------------------------------------------------
# resolve_upload_path
# ---------------------------------------------------------------------------

def test_resolve_with_relative_upload_dir(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    (tmp_path / "uploads").mkdir()
    p = resolve_upload_path(Path("uploads"), "a.pdf")
    assert p == (tmp_path / "uploads" / "a.pdf").resolve()
    assert p.is_absolute()
    with pytest.raises(ValueError):
        resolve_upload_path(Path("uploads"), "../a.pdf")


@pytest.mark.parametrize("suffix", ["/", "\\", "/./", "//"])
def test_resolve_with_trailing_slash_upload_dir(tmp_path, suffix):
    base = str(tmp_path / "uploads") + suffix
    p = resolve_upload_path(base, "a.pdf")
    assert p == (tmp_path / "uploads" / "a.pdf").resolve()


def test_resolve_with_dotdot_inside_upload_dir_arg(tmp_path):
    base = tmp_path / "x" / ".." / "uploads"
    p = resolve_upload_path(base, "a.pdf")
    assert p == (tmp_path / "uploads" / "a.pdf").resolve()


def test_resolve_does_not_need_folder_to_exist(tmp_path):
    p = resolve_upload_path(tmp_path / "missing", "a.pdf")
    assert p.name == "a.pdf"
    assert not (tmp_path / "missing").exists()


@pytest.mark.parametrize("rel", ["", ".", "..", "../", "a/../..", "a/../../x"])
def test_resolve_rejects_self_and_escapes(tmp_path, rel):
    with pytest.raises(ValueError):
        resolve_upload_path(tmp_path / "up", rel)


def test_resolve_returns_path_inside_upload_dir(tmp_path):
    p = resolve_upload_path(tmp_path, "sub/../a.pdf")
    assert p == (tmp_path / "a.pdf").resolve()
    assert tmp_path.resolve() in p.parents


# ---------------------------------------------------------------------------
# Round 2: attacks on the file-name guard used by save_file (commit 2fff8d8)
# ---------------------------------------------------------------------------

def _files_under(root):
    return [p for p in Path(root).rglob("*") if p.is_file()]


def _refused_or_really_stored(tmp_path, name, data=PDF):
    """Either save_file refuses (and writes nothing) or the bytes really are
    in a regular file whose name on disk is exactly the returned name."""
    up = tmp_path / "up"
    try:
        rel = save_file(up, name, data)
    except (ValueError, OSError):
        assert _files_under(tmp_path) == [], f"refused {name!r} but left a file"
        return None
    assert [p.name for p in up.iterdir()] == [rel] == [name]
    assert (up / rel).is_file() and (up / rel).read_bytes() == data
    return rel


@pytest.mark.parametrize(
    "name",
    [
        # reserved device names, any case, with or without extensions
        "con", "CON", "Con", "prn", "aux", "nul", "NUL",
        "COM1", "com9", "LPT1", "lpt9", "Com5.pdf",
        "Nul.txt.pdf", "con.pdf", "AUX.PNG", "PRN.jpg", "LPT3.tar.gz",
        # control characters (ord < 32) anywhere, including trailing
        "x.pdf\t", "\tx.pdf", "x\n.pdf", "x.pdf\n", "x\r.pdf", "x\x1f.pdf",
        "x\x01.pdf", "\x00",
        # trailing dot / space; names made only of spaces or dots
        " ", "   ", "...", "x.", "x ", "x.pdf .", "\u0928\u093e\u092e.pdf ",
        # colons anywhere
        ":", "x:", ":x.pdf", "x.pdf:", "x.pdf::$DATA",
    ],
)
def test_guard_refuses_and_writes_nothing(tmp_path, name):
    up = tmp_path / "up"
    with pytest.raises(ValueError):
        save_file(up, name, PDF)
    assert _files_under(tmp_path) == []
    # a refused name must not even create the uploads folder's contents
    assert not up.exists() or list(up.iterdir()) == []


@pytest.mark.parametrize(
    "name",
    [
        "COM10.pdf", "LPT10.pdf", "COM10", "CONSOLE.pdf", "NULL.pdf",
        "AUXILIARY.pdf", "xCON.pdf", "con_1.pdf", "PRN1.pdf", "COMX.pdf",
        "a.con", "file.NUL", "x.COM1",              # reserved word only as an extension
        "x.pdf.pdf", "x..pdf", "a b.pdf",            # inner dots and spaces are fine
        "\u0928\u093e\u092e.pdf",                    # Devanagari allowed on purpose
        "\u0966\u0967\u0968.pdf",                    # Devanagari digits
    ],
)
def test_guard_allows_ordinary_names(tmp_path, name):
    assert save_file(tmp_path, name, PDF) == name
    assert [p.name for p in tmp_path.iterdir()] == [name]
    assert (tmp_path / name).read_bytes() == PDF


@pytest.mark.parametrize(
    "name",
    [
        # Not in the guard's list. Older Windows treated these as devices too;
        # whatever the OS does, the bytes must not be silently lost.
        "CON .pdf", "AUX .pdf", "nul .txt.pdf",
        "COM0.pdf", "LPT0.pdf",
        "COM\u00b9.pdf", "COM\u00b2", "LPT\u00b3.pdf",   # superscript digits
        "CONIN$", "CONOUT$.pdf",
        # DEL (127) and a C1 control: contract rejects only ord < 32
        "x\x7f.pdf", "x\x85.pdf",
        # leading space / leading dot
        " x.pdf", ".hidden", ".pdf", "..x.pdf",
        # characters Windows forbids but the guard does not list
        "a?b.pdf", "a*b.pdf", "a<b.pdf", "a>b.pdf", 'a"b.pdf', "a|b.pdf",
    ],
)
def test_unlisted_odd_names_never_lose_data(tmp_path, name):
    _refused_or_really_stored(tmp_path, name)


@pytest.mark.parametrize("length", [255, 256, 300, 5000])
def test_very_long_names_never_lose_data(tmp_path, length):
    name = "x" * (length - 4) + ".pdf"
    assert len(name) == length
    _refused_or_really_stored(tmp_path, name)


@pytest.mark.parametrize("length", [256, 300])
def test_names_over_255_chars_are_never_stored(tmp_path, length):
    # NTFS and ext4 both cap one name at 255 chars, so this must fail somehow.
    name = "x" * (length - 4) + ".pdf"
    with pytest.raises((ValueError, OSError)):
        save_file(tmp_path / "up", name, PDF)
    assert _files_under(tmp_path) == []


@pytest.mark.parametrize("vendor_id", [1, 9, 10, 2**31 - 1, 10**18])
@pytest.mark.parametrize("doc_type", ["PAN_CARD", "GST_CERTIFICATE", "CANCELLED_CHEQUE"])
@pytest.mark.parametrize("ext, data", [("pdf", PDF), ("png", PNG), ("jpg", JPG)])
def test_every_make_filename_output_still_saves(tmp_path, vendor_id, doc_type, ext, data):
    name = make_filename(vendor_id, doc_type, ext, NOW)
    assert save_file(tmp_path, name, data) == name
    assert (tmp_path / name).read_bytes() == data


@pytest.mark.parametrize("now", [datetime(1, 1, 1), datetime(9999, 12, 31, 23, 59, 59)])
def test_make_filename_extreme_dates_still_save(tmp_path, now):
    name = make_filename(1, "PAN_CARD", "pdf", now)
    assert save_file(tmp_path, name, PDF) == name


def test_refused_name_does_not_disturb_existing_files(tmp_path):
    save_file(tmp_path, "1_PAN_CARD_20261221093015.pdf", PDF)
    for bad in ["CON", "nul.pdf", "x.pdf ", "x\t.pdf", "a:b.pdf"]:
        with pytest.raises(ValueError):
            save_file(tmp_path, bad, PNG)
    assert [p.name for p in tmp_path.iterdir()] == ["1_PAN_CARD_20261221093015.pdf"]
    assert (tmp_path / "1_PAN_CARD_20261221093015.pdf").read_bytes() == PDF


@pytest.mark.parametrize("name", [["x.pdf"], ("x.pdf",), 1.5, True, Path("x.pdf")])
def test_guard_refuses_non_str_names(tmp_path, name):
    with pytest.raises(ValueError):
        save_file(tmp_path / "up", name, PDF)
    assert _files_under(tmp_path) == []


class _StrSub(str):
    pass


def test_str_subclass_name_still_checked(tmp_path):
    with pytest.raises(ValueError):
        save_file(tmp_path / "up", _StrSub("CON.pdf"), PDF)
    assert _files_under(tmp_path) == []
