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
