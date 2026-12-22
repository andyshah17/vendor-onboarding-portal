"""
Uploaded document handling: check, name, save and delete files.

Plain Python on purpose, like validation.py: no FastAPI, no database.
The API routes (and a future CSV import or tests) call these functions,
and they do not change if the web framework changes.

How it is meant to be used (e.g. inside a FastAPI route later):

    ext, error = check_file(data)
    if error:
        return 422 with {"pan_card": error}
    # vendor row already inserted inside a transaction, so we have its id
    name = make_filename(vendor_id, "PAN_CARD", ext, datetime.now())
    rel = save_file(UPLOAD_DIR, name, data)      # store `rel` in documents
    ... commit; on failure roll back and delete_file(UPLOAD_DIR, rel)

Rules this module follows (see CLAUDE.md, "Delete and files"):
    * The real type comes from the file's first bytes, never from the
      user's filename or the browser's Content-Type, both of which the
      client controls. The saved extension comes from the detected type.
    * Max 2 MB. Allowed: PDF, JPG, PNG.
    * Filenames are built by us: vendorId_docType_timestamp.ext.
    * Saving never overwrites an existing file. When a document is
      replaced, the old file must survive until the DB commit succeeds;
      only then is it deleted.
    * Every path is checked to stay inside the uploads folder, so a bad
      value from the DB or a request can never read or delete other files.

KNOWN LIMIT: checking the first bytes ("magic number") proves what kind
of file it claims to be, not that the whole file is valid. A file that
starts with "%PDF-" and is garbage after that still passes. Fully parsing
PDFs/images would need extra packages and is out of scope; files are only
stored and served back as downloads, never opened by the server.

NOT done here (other layers own these):
    * "Every vendor has a PAN card" and "GST number entered => GST
      certificate required"           -> the route, it sees all fields.
    * Which old file to delete after a replace / GST cleared
                                      -> the route, it reads the DB.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

# ---------------------------------------------------------------------------
# Allowed values and limits (kept identical to backend/schema.sql).
# ---------------------------------------------------------------------------

MAX_FILE_SIZE = 2 * 1024 * 1024   # 2 MB, in bytes. Exactly 2 MB is allowed.

# Same values, same order as the documents.doc_type ENUM in schema.sql.
DOC_TYPES = ("PAN_CARD", "GST_CERTIFICATE", "CANCELLED_CHEQUE")

# File signatures ("magic numbers"): the fixed bytes every file of that
# kind starts with. Checked in this order; the first match wins.
#   PDF : the text "%PDF-" (followed by the version, e.g. "1.7").
#   PNG : the 8-byte PNG signature, always the same.
#   JPG : FF D8 (start of image) + FF (start of the next marker). Every
#         JPEG/JFIF/EXIF file starts this way.
_SIGNATURES = (
    (b"%PDF-", "pdf"),
    (b"\x89PNG\r\n\x1a\n", "png"),
    (b"\xff\xd8\xff", "jpg"),
)

# Extensions we may write to disk: exactly the ones detect_file_type returns.
ALLOWED_EXTS = tuple(ext for _, ext in _SIGNATURES)


# ---------------------------------------------------------------------------
# Checking an upload
# ---------------------------------------------------------------------------

def detect_file_type(data: bytes) -> str | None:
    """Return "pdf", "png" or "jpg" from the file's first bytes, else None."""
    for signature, ext in _SIGNATURES:
        if data.startswith(signature):
            return ext
    return None


def check_file(data: bytes) -> tuple[str | None, str | None]:
    """Check one uploaded file.

    Returns:
        (ext, None)    - OK. `ext` is the extension to save it with.
        (None, error)  - rejected, with a message for the admin.

    Order: empty, then size, then type. Size comes before type so a huge
    file gets the size message (the more useful fix) whatever it is.
    """
    if len(data) == 0:
        return None, "The file is empty."
    if len(data) > MAX_FILE_SIZE:
        return None, "The file is too large. The maximum size is 2 MB."
    ext = detect_file_type(data)
    if ext is None:
        return None, "Only PDF, JPG or PNG files are allowed."
    return ext, None


# ---------------------------------------------------------------------------
# Naming
# ---------------------------------------------------------------------------

def make_filename(vendor_id: int, doc_type: str, ext: str, now: datetime) -> str:
    """Build the stored filename, e.g. "12_PAN_CARD_20261221093015.pdf".

    Every part is checked, so the result is always a plain, safe name
    with no slashes or dots that could point somewhere else on disk.
    Raises ValueError on bad input: that is a bug in the caller, not a
    user mistake, so it is not returned as a friendly message.
    """
    # bool is a subclass of int in Python (True == 1), so reject it
    # explicitly: make_filename(True, ...) would otherwise give "True_...".
    if isinstance(vendor_id, bool) or not isinstance(vendor_id, int) or vendor_id < 1:
        raise ValueError(f"vendor_id must be a positive integer, got {vendor_id!r}.")
    if doc_type not in DOC_TYPES:
        raise ValueError(f"doc_type must be one of {DOC_TYPES}, got {doc_type!r}.")
    if ext not in ALLOWED_EXTS:
        raise ValueError(f"ext must be one of {ALLOWED_EXTS}, got {ext!r}.")
    return f"{vendor_id}_{doc_type}_{now:%Y%m%d%H%M%S}.{ext}"


# ---------------------------------------------------------------------------
# Paths inside the uploads folder
# ---------------------------------------------------------------------------

def resolve_upload_path(upload_dir: Path, relative_path: str) -> Path:
    """Turn a stored relative path into a full path, refusing to leave upload_dir.

    The one place that decides "is this inside the uploads folder?".
    Used by save_file, delete_file and (later) the document download
    endpoint, so the rule cannot drift between them.

    How: resolve both paths (this collapses "..", and follows symlinks)
    and require upload_dir to be a parent of the result. That rejects
    "../x", "a/../../x", absolute paths like "C:/x" or "/etc/x" (joining
    an absolute path replaces upload_dir entirely), and upload_dir itself.
    """
    base = Path(upload_dir).resolve()
    target = (base / relative_path).resolve()
    if base not in target.parents:
        raise ValueError(f"Path {relative_path!r} is outside the uploads folder.")
    return target


# ---------------------------------------------------------------------------
# Saving and deleting
# ---------------------------------------------------------------------------

# Windows reserves these names for devices (console, printer, serial and
# parallel ports, the "null" bin). Opening "NUL" or "nul.pdf" does not
# create a file: the bytes go to the device and are lost.
_WINDOWS_RESERVED = frozenset(
    ["CON", "PRN", "AUX", "NUL"]
    + [f"COM{i}" for i in range(1, 10)]
    + [f"LPT{i}" for i in range(1, 10)]
)


def _is_plain_filename(filename: object) -> bool:
    """True if `filename` is one ordinary file name, safe on Windows and Linux.

    We reject names that are harmless on Linux but do something surprising
    on Windows, on every OS, so the rule does not depend on where the
    server runs. Non-ASCII letters (e.g. Hindi) are allowed on purpose.
    """
    if not isinstance(filename, str) or filename in ("", ".", ".."):
        return False
    # Slashes would put the file in another folder.
    if "/" in filename or "\\" in filename:
        return False
    # A colon is never part of a normal Windows name. "C:x.pdf" means
    # "x.pdf in the current folder of drive C" (pathlib then quietly drops
    # the "C:" and the returned name no longer matches the file), and
    # "ab:c.pdf" writes into a hidden "alternate data stream" of file "ab".
    if ":" in filename:
        return False
    # Control characters (tab, newline, the NUL byte, ...) are not allowed
    # in Windows names and only cause trouble in logs and headers elsewhere.
    if any(ord(ch) < 32 for ch in filename):
        return False
    # Windows silently strips trailing dots and spaces: "x.pdf. " is saved
    # as "x.pdf", so the name we store in the DB would point at nothing.
    if filename.endswith((".", " ")):
        return False
    # Reserved device names count with any extension ("CON.pdf" is still
    # the console), so compare the part before the first dot.
    if filename.split(".", 1)[0].upper() in _WINDOWS_RESERVED:
        return False
    return True


def save_file(upload_dir: Path, filename: str, data: bytes) -> str:
    """Write `data` to upload_dir/filename and return the path to store in the DB.

    The returned path is relative to upload_dir (here just the filename),
    so the uploads folder can move without updating every DB row.

    Never overwrites: the file is opened with "xb" (exclusive create),
    so if the name already exists FileExistsError is raised and the
    existing file is untouched. This matters when a document is replaced
    twice within the same second: both get the same timestamped name,
    and overwriting would destroy the file the DB still points to before
    the new row is committed. The caller can retry a second later.
    """
    if not _is_plain_filename(filename):
        raise ValueError(f"filename must be a plain file name, got {filename!r}.")

    target = resolve_upload_path(upload_dir, filename)
    # Belt and braces: _is_plain_filename should already guarantee this,
    # but if a name we did not think of still resolves somewhere other
    # than directly inside upload_dir, refuse it.
    if target.parent != Path(upload_dir).resolve():
        raise ValueError(f"filename must be a plain file name, got {filename!r}.")

    target.parent.mkdir(parents=True, exist_ok=True)
    # open() is outside the try on purpose: if it raises FileExistsError
    # the file belongs to someone else and must NOT be cleaned up below.
    f = open(target, "xb")
    try:
        with f:
            f.write(data)
    except BaseException:
        # Writing failed half way (e.g. disk full): do not leave a
        # truncated file behind. We just created it, so it is ours to remove.
        target.unlink(missing_ok=True)
        raise
    return filename


def delete_file(upload_dir: Path, relative_path: str) -> bool:
    """Delete one stored file.

    Returns True if it was deleted, False if it was already gone. Missing
    is not an error because cleanup can run twice (e.g. a retry after a
    crash) and the goal, "the file is not there", is already met.

    Raises ValueError if the path leaves upload_dir or points at something
    that is not a file (a folder), so a bad DB value can never delete
    anything else.
    """
    target = resolve_upload_path(upload_dir, relative_path)
    if not target.exists():
        return False
    if not target.is_file():
        raise ValueError(f"Path {relative_path!r} is not a file.")
    try:
        target.unlink()
    except FileNotFoundError:
        # Removed by someone else between the check and the unlink.
        return False
    return True
