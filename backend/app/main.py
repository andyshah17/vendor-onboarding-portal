"""
The FastAPI app: HTTP in, HTTP out. The rules live elsewhere.

Each route only:
    1. turns the request into plain Python (a dict of text, bytes per file),
    2. calls the framework-neutral function (app/vendors.py),
    3. turns the result into a response: 200/201 + data, 422 + errors,
       or 404 + {"error": "... not found."}.

Every route except POST /login and POST /logout needs a signed-in admin
(require_admin below). Signed out, the answer is 401 {"error": "Please
sign in."}. A test walks every route to make sure none is left open.

Run it from backend/:   uvicorn app.main:app --reload
Interactive docs then at http://localhost:8000/docs

Every 422 has the same shape, {"errors": {field: message}}, so the
frontend has one way to show errors next to the fields.
"""

from __future__ import annotations

from datetime import datetime
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote

from fastapi import Depends, FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from app.accounts import end_session, session_admin, start_session
from app.audit import list_audit_log
from app.auth import (
    LOGIN_FAILED,
    LOGIN_USERNAME_CHARACTERS,
    SESSION_COOKIE,
    SESSION_HOURS,
    is_utf8_text,
    username_characters_ok,
)
from app.config import Settings, load_settings
from app.db import get_connection
from app.files import MAX_FILE_SIZE
from app.vendors import (
    VendorNotFound,
    create_vendor,
    export_vendors_csv,
    find_document_file,
    get_vendor,
    list_vendors,
    parse_id,
    soft_delete_vendor,
    update_vendor,
    validate_list_params,
)


@lru_cache
def get_settings() -> Settings:
    """Read the settings once per process (the env file does not change while running)."""
    return load_settings()


app = FastAPI(title="Vendor Onboarding Portal API")
app.state.settings = get_settings()

# CORS: the React dev server runs on another port (another "origin"), and
# browsers block its requests unless the API says that origin is allowed.
# Only the configured frontend is allowed, not "*".
# allow_credentials: the browser may send the login cookie with these
# requests. Browsers refuse that together with "*", so the single,
# named origin above must stay.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[app.state.settings.frontend_origin],
    allow_credentials=True,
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


class NotSignedIn(Exception):
    """No valid login cookie; the handler below answers 401."""


def require_admin(request: Request, conn=Depends(get_db)) -> str:
    """The signed-in admin's username, from the login cookie.

    Raises NotSignedIn when the cookie is missing, unknown or expired.
    It is listed FIRST in every route, so a signed-out request is turned
    away before its form is even checked.

    It shares the route's DB connection (FastAPI gives each request one
    get_db). session_admin ends its read with a rollback, so the route
    still starts with a fresh transaction, as the edit code expects.
    """
    token = request.cookies.get(SESSION_COOKIE)
    username = session_admin(conn, token) if token else None
    if username is None:
        raise NotSignedIn()
    return username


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


SIGN_IN_REQUIRED = {"error": "Please sign in."}


@app.exception_handler(NotSignedIn)
def not_signed_in(request: Request, exc: NotSignedIn) -> JSONResponse:
    """401 in the same plain {"error": ...} shape as our 404s, not
    FastAPI's {"detail": ...}, so the frontend reads one shape."""
    return JSONResponse(status_code=401, content=SIGN_IN_REQUIRED)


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

def vendor_form(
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
) -> tuple[dict[str, str | None], dict[str, bytes | None]]:
    """The vendor form (create and edit send the same one) as plain Python:
    (text fields, file bytes). Written once so the two routes cannot drift.
    """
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
    return data, files


# Plain `def`, not `async def`: PyMySQL and file writes block, and FastAPI
# runs plain `def` routes in a worker thread so they do not stall others.
@app.post("/vendors", status_code=201)
def create_vendor_route(
    admin: str = Depends(require_admin),
    form=Depends(vendor_form),
    conn=Depends(get_db),
    upload_dir: Path = Depends(get_upload_dir),
):
    data, files = form
    vendor, errors = create_vendor(conn, data, files, upload_dir, changed_by=admin)
    if errors:
        return JSONResponse(status_code=422, content={"errors": errors})
    return vendor


@app.get("/vendors")
def list_vendors_route(
    admin: str = Depends(require_admin),
    # Optional strings for the same reason as the form fields above: our
    # validate_list_params decides, so "page=abc" gets our message.
    page: str | None = None,
    search: str | None = None,
    category: str | None = None,
    status: str | None = None,
    conn=Depends(get_db),
):
    clean, errors = validate_list_params(
        {"page": page, "search": search, "category": category, "status": status}
    )
    if errors:
        return JSONResponse(status_code=422, content={"errors": errors})
    return list_vendors(conn, clean["page"], clean["search"], clean["category"], clean["status"])


# This route MUST stay above GET /vendors/{vendor_id}. FastAPI tries the
# routes in the order they are written, and "/vendors/{vendor_id}" also
# matches "/vendors/export" (with vendor_id = "export"), which would
# answer 404 "Vendor not found." instead of the file.
@app.get("/vendors/export")
def export_vendors_route(
    admin: str = Depends(require_admin),
    search: str | None = None,
    category: str | None = None,
    status: str | None = None,
    conn=Depends(get_db),
):
    """Download every matching vendor as vendors.csv (no pages).

    Same search and filters, same checks and same 422 messages as
    GET /vendors. A `page` parameter is not read at all, so one left in
    the URL by the list page does no harm.
    """
    clean, errors = validate_list_params(
        {"page": None, "search": search, "category": category, "status": status}
    )
    if errors:
        return JSONResponse(status_code=422, content={"errors": errors})
    text = export_vendors_csv(conn, clean["search"], clean["category"], clean["status"])
    return Response(
        content=text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="vendors.csv"'},
    )


VENDOR_NOT_FOUND = {"error": "Vendor not found."}
DOCUMENT_NOT_FOUND = {"error": "Document not found."}


# The id is taken as text, not `int`: with `int`, FastAPI would answer
# "/vendors/abc" with its own 422 shape. An id that is not a number
# cannot exist, so it gets the same 404 as any other missing vendor.
@app.get("/vendors/{vendor_id}")
def get_vendor_route(
    vendor_id: str, admin: str = Depends(require_admin), conn=Depends(get_db)
):
    vid = parse_id(vendor_id)
    vendor = get_vendor(conn, vid) if vid is not None else None
    if vendor is None:
        return JSONResponse(status_code=404, content=VENDOR_NOT_FOUND)
    return vendor


@app.put("/vendors/{vendor_id}")
def update_vendor_route(
    vendor_id: str,
    admin: str = Depends(require_admin),
    form=Depends(vendor_form),
    conn=Depends(get_db),
    upload_dir: Path = Depends(get_upload_dir),
):
    """Full update (every field is sent, like the create form).

    Files are optional: a document not sent stays as it is. A new PAN or
    GST number needs its new document in the same request.
    """
    vid = parse_id(vendor_id)
    if vid is None:
        return JSONResponse(status_code=404, content=VENDOR_NOT_FOUND)
    data, files = form
    try:
        vendor, errors = update_vendor(conn, vid, data, files, upload_dir, changed_by=admin)
    except VendorNotFound:
        return JSONResponse(status_code=404, content=VENDOR_NOT_FOUND)
    if errors:
        return JSONResponse(status_code=422, content={"errors": errors})
    if vendor is None:
        # Never "200 with body null": no vendor to show means not found.
        return JSONResponse(status_code=404, content=VENDOR_NOT_FOUND)
    return vendor


@app.delete("/vendors/{vendor_id}", status_code=204)
def delete_vendor_route(
    vendor_id: str, admin: str = Depends(require_admin), conn=Depends(get_db)
):
    """Soft delete: 204 with no body. Files and documents rows are kept.

    Deleting a vendor that is already deleted is 404, not 204: from the
    API's side it no longer exists, like after any other delete.
    """
    vid = parse_id(vendor_id)
    if vid is None or not soft_delete_vendor(conn, vid, changed_by=admin):
        return JSONResponse(status_code=404, content=VENDOR_NOT_FOUND)
    return Response(status_code=204)


@app.get("/audit-log")
def audit_log_route(
    admin: str = Depends(require_admin), page: str | None = None, conn=Depends(get_db)
):
    """One page of the audit log (20 per page, newest first).

    The page is checked by the vendor list's own check, so a bad page
    gets the same 422 message as GET /vendors.
    """
    clean, errors = validate_list_params({"page": page})
    if errors:
        return JSONResponse(status_code=422, content={"errors": errors})
    return list_audit_log(conn, clean["page"])


# Values of ?download= that mean "save it" rather than "show it".
_DOWNLOAD_FLAGS = {"1", "true"}


@app.get("/documents/{document_id}")
def get_document_route(
    document_id: str,
    admin: str = Depends(require_admin),
    download: str | None = None,
    conn=Depends(get_db),
    upload_dir: Path = Depends(get_upload_dir),
):
    """Serve one document's file, by document id (never by path).

    inline (default): the browser shows the PDF/image in the tab.
    ?download=1 or ?download=true: the browser saves it instead.

    X-Content-Type-Options: nosniff tells the browser to trust our
    Content-Type and not guess from the bytes, so a file that is not
    really a PDF/image can never be run as a page or a script.

    The bytes are read HERE, not streamed later (FileResponse opens the
    file only after the route has returned). An edit may delete the file
    in between (a replaced document); reading now turns that race into
    the normal 404 instead of a broken 500. Files are at most 2 MB, so
    holding one in memory is fine.
    """
    did = parse_id(document_id)
    found = find_document_file(conn, upload_dir, did) if did is not None else None
    if found is None:
        return JSONResponse(status_code=404, content=DOCUMENT_NOT_FOUND)
    path, media_type, filename = found
    try:
        content = path.read_bytes()
    except OSError:
        return JSONResponse(status_code=404, content=DOCUMENT_NOT_FOUND)
    disposition = "attachment" if (download or "").lower() in _DOWNLOAD_FLAGS else "inline"
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": _content_disposition(disposition, filename),
            "X-Content-Type-Options": "nosniff",
        },
    )


def _content_disposition(disposition: str, filename: str) -> str:
    """'inline; filename="12_PAN_CARD_20261222103015.pdf"'.

    Same rule FileResponse used: our own names (files.make_filename) are
    plain ASCII and go in quotes as they are. Anything else (a row not
    written by us) is percent-encoded in the filename* form, so a quote
    or a non-ASCII letter can never break the header.
    """
    quoted = quote(filename)
    if quoted != filename:
        return f"{disposition}; filename*=utf-8''{quoted}"
    return f'{disposition}; filename="{filename}"'


# ---------------------------------------------------------------------------
# Login
# ---------------------------------------------------------------------------

class LoginBody(BaseModel):
    # Optional so a missing field reaches OUR check below and gets our
    # message, like the vendor form's fields.
    username: str | None = None
    password: str | None = None


def _set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    """The login cookie.

    HttpOnly:      page scripts cannot read it, so an injected script
                   cannot steal the session.
    SameSite=Lax:  other websites cannot make the browser send it with
                   their forms (a forged POST arrives signed out).
    Max-Age:       the browser drops it when the session expires anyway.
    Secure:        https only, when COOKIE_SECURE is true.
    """
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_HOURS * 60 * 60,
        path="/",
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
    )


@app.post("/login")
def login_route(
    body: LoginBody | None = None,
    conn=Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    """Sign in with {"username", "password"} (JSON).

    200 {"username": <as stored>} plus the session cookie.
    401 {"error": "Wrong username or password."}, the same text whether
        the name or the password was wrong.
    422 {"errors": {...}} if a field is missing or blank, or the username
        has a character other than letters, digits, dot, underscore, dash.
    """
    username = body.username if body else None
    password = body.password if body else None
    errors = {}
    if not (username or "").strip():
        errors["username"] = "Enter your username."
    elif not username_characters_ok(username):
        # Checked before any query: see username_characters_ok.
        errors["username"] = LOGIN_USERNAME_CHARACTERS
    if not (password or "").strip():
        errors["password"] = "Enter your password."
    if errors:
        return JSONResponse(status_code=422, content={"errors": errors})

    # A password that cannot become UTF-8 cannot match any stored hash,
    # and scrypt would crash on it (500). Answer like any wrong password.
    if not is_utf8_text(password):
        return JSONResponse(status_code=401, content={"error": LOGIN_FAILED})
    token = start_session(conn, username, password, datetime.now())
    if token is None:
        return JSONResponse(status_code=401, content={"error": LOGIN_FAILED})
    # Read the name back as stored ("Angad"), not as typed ("angad").
    response = JSONResponse(content={"username": session_admin(conn, token)})
    _set_session_cookie(response, token, settings)
    return response


@app.post("/logout", status_code=204)
def logout_route(
    request: Request,
    conn=Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    """Sign out: end the session on the server and clear the cookie.

    Always 204, even when already signed out: the result is the same.
    """
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        end_session(conn, token)
    response = Response(status_code=204)
    response.delete_cookie(
        SESSION_COOKIE, path="/", httponly=True, samesite="lax",
        secure=settings.cookie_secure,
    )
    return response


@app.get("/me")
def me_route(admin: str = Depends(require_admin)):
    """Who is signed in: 200 {"username"}, or the usual 401.

    The React app calls this on start to know whether to show the
    login page (it cannot read the HttpOnly cookie itself).
    """
    return {"username": admin}
