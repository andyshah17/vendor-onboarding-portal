"""
The FastAPI app: HTTP in, HTTP out. The rules live elsewhere.

Each route only:
    1. turns the request into plain Python (a dict of text, bytes per file),
    2. calls the framework-neutral function (app/vendors.py),
    3. turns the result into a response: 201 + vendor, or 422 + errors.

Run it from backend/:   uvicorn app.main:app --reload
Interactive docs then at http://localhost:8000/docs

Every 422 has the same shape, {"errors": {field: message}}, so the
frontend has one way to show errors next to the fields.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import Settings, load_settings
from app.db import get_connection
from app.files import MAX_FILE_SIZE
from app.vendors import create_vendor


@lru_cache
def get_settings() -> Settings:
    """Read the settings once per process (the env file does not change while running)."""
    return load_settings()


app = FastAPI(title="Vendor Onboarding Portal API")
app.state.settings = get_settings()

# CORS: the React dev server runs on another port (another "origin"), and
# browsers block its requests unless the API says that origin is allowed.
# Only the configured frontend is allowed, not "*".
app.add_middleware(
    CORSMiddleware,
    allow_origins=[app.state.settings.frontend_origin],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Dependencies (tests replace these via app.dependency_overrides)
# ---------------------------------------------------------------------------

def get_db(settings: Settings = Depends(get_settings)):
    """One DB connection per request, always closed afterwards.

    Closing without commit discards anything the route did not commit.
    """
    conn = get_connection(settings.db_name, settings)
    try:
        yield conn
    finally:
        conn.close()


def get_upload_dir(settings: Settings = Depends(get_settings)) -> Path:
    return settings.upload_dir


# ---------------------------------------------------------------------------
# Error shape
# ---------------------------------------------------------------------------

@app.exception_handler(RequestValidationError)
def request_validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    """FastAPI's own 422s, reshaped to {"errors": {field: message}}.

    Our text fields are all optional strings, so FastAPI itself almost
    never rejects a request. The case left is a malformed one, such as
    plain text sent in a file field. Its "detail" list is reshaped so
    the frontend only ever has to handle one error format.
    """
    errors: dict[str, str] = {}
    for err in exc.errors():
        field = str(err["loc"][-1]) if err.get("loc") else "request"
        errors.setdefault(field, "Invalid value.")
    return JSONResponse(status_code=422, content={"errors": errors})


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def read_upload(upload: UploadFile | None) -> bytes | None:
    """The file's bytes, or None if no file was chosen.

    Reads at most MAX_FILE_SIZE + 1 bytes: one byte over the limit is
    enough for check_file() to say "too large", and a huge upload is not
    loaded into memory. (The web server still receives the whole body;
    a hard limit on request size belongs in the server or proxy.)

    An empty file input in a browser form arrives as a part with no
    filename and no bytes; that means "not provided". A named file with
    no bytes is a real, empty file and check_file() rejects it.
    """
    if upload is None:
        return None
    data = upload.file.read(MAX_FILE_SIZE + 1)
    if not upload.filename and not data:
        return None
    return data


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

# Plain `def`, not `async def`: PyMySQL and file writes block, and FastAPI
# runs plain `def` routes in a worker thread so they do not stall others.
@app.post("/vendors", status_code=201)
def create_vendor_route(
    # Every text field is an optional string on purpose: FastAPI then
    # accepts anything and OUR validation (validation.py) decides, with
    # our messages. Missing = None, which validation treats as blank.
    name: str | None = Form(None),
    email: str | None = Form(None),
    phone: str | None = Form(None),
    pan_number: str | None = Form(None),
    gst_number: str | None = Form(None),
    category: str | None = Form(None),
    address: str | None = Form(None),
    city: str | None = Form(None),
    pincode: str | None = Form(None),
    status: str | None = Form(None),
    pan_card: UploadFile | None = File(None),
    gst_certificate: UploadFile | None = File(None),
    cancelled_cheque: UploadFile | None = File(None),
    conn=Depends(get_db),
    upload_dir: Path = Depends(get_upload_dir),
):
    data = {
        "name": name, "email": email, "phone": phone,
        "pan_number": pan_number, "gst_number": gst_number,
        "category": category, "address": address, "city": city,
        "pincode": pincode, "status": status,
    }
    files = {
        "pan_card": read_upload(pan_card),
        "gst_certificate": read_upload(gst_certificate),
        "cancelled_cheque": read_upload(cancelled_cheque),
    }
    vendor, errors = create_vendor(conn, data, files, upload_dir)
    if errors:
        return JSONResponse(status_code=422, content={"errors": errors})
    return vendor
