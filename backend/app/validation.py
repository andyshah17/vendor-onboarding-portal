"""
Vendor input sanitization and validation.

Plain Python on purpose: no FastAPI, no Pydantic, no database. That way
the same rules can be used by the API, by a future CSV bulk import, and
by the tests, and they do not change if the web framework changes.

How it is meant to be used (e.g. inside a FastAPI route later):

    clean, errors = validate_vendor(request_data)
    if errors:
        return 422 with errors   # {"email": "Enter a valid email address.", ...}
    else:
        save `clean` to the database

Two steps, always in this order:
    1. SANITIZE  - clean the raw text (strip HTML tags, trim spaces,
                   uppercase PAN/GST, normalise the phone number).
    2. VALIDATE  - check the cleaned value against the rules.
Validating AFTER cleaning means "  abcde1234f " is accepted as
"ABCDE1234F" instead of being rejected for a fixable typo.

Field names match the columns in backend/schema.sql exactly, so `clean`
can be passed straight to an INSERT/UPDATE.

NOT done here (other layers own these):
    * Uniqueness of email/PAN/GST    -> needs the database.
    * File type / size / "GST number entered => GST certificate
      required"                      -> upload layer (needs the files).
"""

from __future__ import annotations

import re
from typing import Any

# ---------------------------------------------------------------------------
# Allowed values and limits (kept in one place so they are easy to change,
# and kept identical to backend/schema.sql).
# ---------------------------------------------------------------------------

CATEGORIES = ("IT", "Logistics", "Manufacturing", "Services")
STATUSES = ("Active", "Inactive")
DEFAULT_STATUS = "Active"

NAME_MIN, NAME_MAX = 3, 100   # schema: VARCHAR(100) + CHECK length 3..100
EMAIL_MAX = 254               # schema: VARCHAR(254)
ADDRESS_MAX = 255             # schema: VARCHAR(255)
CITY_MAX = 100                # schema: VARCHAR(100)

# ---------------------------------------------------------------------------
# Regular expressions
#
# Two Python traps these patterns avoid:
#   * `\d` in Python matches ANY Unicode digit, e.g. Devanagari '९'.
#     So we write [0-9] to mean only ASCII 0-9 (the DB check does the same).
#   * `re.match(r"...$")` lets a trailing "\n" through, because `$` also
#     matches just before a final newline. We use .fullmatch() instead,
#     which must match the whole string, nothing left over.
# ---------------------------------------------------------------------------

# 10 digits, first one 6, 7, 8 or 9 (Indian mobile numbers).
PHONE_RE = re.compile(r"[6-9][0-9]{9}")

# PAN: 5 letters, 4 digits, 1 letter. Example: ABCDE1234F.
PAN_RE = re.compile(r"[A-Z]{5}[0-9]{4}[A-Z]")

# GSTIN (15 chars): 2-digit state code + 10-char PAN + entity number
# (1-9 or A-Z) + the letter Z + 1 check character. Format only, the
# checksum is not verified (same as the DB CHECK).
GST_RE = re.compile(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]")

# 6 digits, first one 1-9 (no Indian PIN code starts with 0).
PINCODE_RE = re.compile(r"[1-9][0-9]{5}")

# A practical email check, not the full RFC 5322 grammar (that grammar
# allows things like quoted spaces that no real admin will type):
#   local part : letters, digits and . _ % + -   (no spaces, no @)
#   domain     : labels of letters/digits/hyphens separated by dots,
#                ending in a letters-only top-level domain of 2+ chars.
# The extra checks in _check_email() reject ".." and leading/trailing dots.
EMAIL_RE = re.compile(
    r"[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}"
)

# HTML handling.
# 1) <script>...</script> and <style>...</style>: drop the tag AND what is
#    inside, because the inside is code, not text the admin meant to type.
# 2) Any other tag like <b>, </b>, <img src=x onerror=...>: drop the tag,
#    keep the text around it.  "<b>Acme</b>" -> "Acme".
# A lone "<" that never closes (e.g. "A < B") is left alone, it is not a tag.
_SCRIPT_STYLE_RE = re.compile(
    r"<(script|style)\b[^>]*>.*?</\1\s*>", re.IGNORECASE | re.DOTALL
)
_TAG_RE = re.compile(r"<[^<>]*>")

# Every whitespace character (space, tab, newline, ...). Used for phone only.
_WHITESPACE_RE = re.compile(r"\s+")


# ---------------------------------------------------------------------------
# Sanitizing helpers
# ---------------------------------------------------------------------------

def strip_html(text: str) -> str:
    """Remove HTML tags from text.

    Runs in a loop because removing one tag can create a new one:
    "<scr<b>ipt>" -> "<script>" after one pass, so we repeat until
    nothing changes.
    """
    previous = None
    while previous != text:
        previous = text
        text = _SCRIPT_STYLE_RE.sub("", text)
        text = _TAG_RE.sub("", text)
    return text


def clean_text(value: str) -> str:
    """Common cleaning for every text field: strip HTML, then trim.

    HTML is stripped BEFORE trimming so that " <b> Acme </b> " ends up as
    "Acme" and not " Acme " (trimming first would leave inner spaces at
    the edges once the tags are gone).
    """
    return strip_html(value).strip()


def normalize_phone(value: str) -> str:
    """'+91 98765 43210' -> '9876543210'.

    Step 1: remove ALL whitespace (so '+91 98765 43210' -> '+919876543210').
    Step 2: if it starts with '+91', remove that prefix once.
    Anything else (dashes, a leading 0, '91' without '+') is NOT changed,
    so the 10-digit check afterwards rejects it with a clear message.
    """
    value = _WHITESPACE_RE.sub("", value)
    if value.startswith("+91"):
        value = value[3:]
    return value


def _pick_choice(value: str, choices: tuple[str, ...]) -> str | None:
    """Match a dropdown value ignoring case and return the official spelling.

    'it' -> 'IT', 'logistics' -> 'Logistics'. Returns None if no match.
    """
    for choice in choices:
        if value.casefold() == choice.casefold():
            return choice
    return None


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------

def validate_vendor(data: dict[str, Any]) -> tuple[dict[str, Any], dict[str, str]]:
    """Sanitize and validate one vendor.

    Args:
        data: raw input, e.g. the JSON body or form fields. Keys are the
              schema column names. Unknown keys are ignored (so a client
              cannot sneak in 'id', 'is_deleted', 'created_at', ...).

    Returns:
        (clean, errors)
        clean  - the sanitized values for every field that passed.
        errors - {field_name: message} for every field that failed.
                 Empty dict means the vendor is valid.
                 One message per field: the first problem found.
    """
    clean: dict[str, Any] = {}
    errors: dict[str, str] = {}

    def text(field: str) -> str | None:
        """Fetch a field as cleaned text.

        Returns "" if missing/None/blank (callers decide if that is OK).
        Returns None and records an error if the value is not a string
        (e.g. a JSON number 9876543210 or a list): we do not guess.
        """
        raw = data.get(field)
        if raw is None:
            return ""
        if not isinstance(raw, str):
            errors[field] = "Must be text."
            return None
        return clean_text(raw)

    # ---- name: required, 3-100 characters --------------------------------
    name = text("name")
    if name is not None:
        if name == "":
            errors["name"] = "Vendor name is required."
        elif len(name) < NAME_MIN:
            errors["name"] = f"Vendor name must be at least {NAME_MIN} characters."
        elif len(name) > NAME_MAX:
            errors["name"] = f"Vendor name must be at most {NAME_MAX} characters."
        else:
            clean["name"] = name

    # ---- email: required, valid format -------------------------------------
    email = text("email")
    if email is not None:
        if email == "":
            errors["email"] = "Email is required."
        elif len(email) > EMAIL_MAX or not _check_email(email):
            errors["email"] = "Enter a valid email address."
        else:
            clean["email"] = email

    # ---- phone: strip spaces and leading +91, then 10 digits starting 6-9 --
    phone = text("phone")
    if phone is not None:
        phone = normalize_phone(phone)
        if phone == "":
            errors["phone"] = "Phone number is required."
        elif not PHONE_RE.fullmatch(phone):
            errors["phone"] = (
                "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9."
            )
        else:
            clean["phone"] = phone

    # ---- pan_number: required, ABCDE1234F, uppercased ----------------------
    pan = text("pan_number")
    if pan is not None:
        pan = pan.upper()
        if pan == "":
            errors["pan_number"] = "PAN number is required."
        elif not PAN_RE.fullmatch(pan):
            errors["pan_number"] = "PAN must look like ABCDE1234F (5 letters, 4 digits, 1 letter)."
        else:
            clean["pan_number"] = pan

    # ---- gst_number: optional, 15-char GSTIN, uppercased; blank -> None ----
    gst = text("gst_number")
    if gst is not None:
        gst = gst.upper()
        if gst == "":
            # Schema: NULL means "no GST number". '' would fail the DB CHECK.
            clean["gst_number"] = None
        elif not GST_RE.fullmatch(gst):
            errors["gst_number"] = "Enter a valid 15-character GSTIN, e.g. 27ABCDE1234F1Z5."
        else:
            clean["gst_number"] = gst

    # ---- category: required, one of the four ------------------------------
    category = text("category")
    if category is not None:
        if category == "":
            errors["category"] = "Category is required."
        else:
            picked = _pick_choice(category, CATEGORIES)
            if picked is None:
                errors["category"] = "Category must be one of: " + ", ".join(CATEGORIES) + "."
            else:
                clean["category"] = picked

    # ---- address, city: required, length limits from the schema -----------
    for field, label, max_len in (
        ("address", "Address", ADDRESS_MAX),
        ("city", "City", CITY_MAX),
    ):
        value = text(field)
        if value is None:
            continue
        if value == "":
            errors[field] = f"{label} is required."
        elif len(value) > max_len:
            errors[field] = f"{label} must be at most {max_len} characters."
        else:
            clean[field] = value

    # ---- pincode: 6 digits, not starting with 0 ----------------------------
    pincode = text("pincode")
    if pincode is not None:
        if pincode == "":
            errors["pincode"] = "Pincode is required."
        elif not PINCODE_RE.fullmatch(pincode):
            errors["pincode"] = "Pincode must be 6 digits and cannot start with 0."
        else:
            clean["pincode"] = pincode

    # ---- status: Active / Inactive, missing or blank -> Active -------------
    status = text("status")
    if status is not None:
        if status == "":
            clean["status"] = DEFAULT_STATUS
        else:
            picked = _pick_choice(status, STATUSES)
            if picked is None:
                errors["status"] = "Status must be Active or Inactive."
            else:
                clean["status"] = picked

    return clean, errors


def _check_email(email: str) -> bool:
    """Format check for an email address (see EMAIL_RE above)."""
    if not EMAIL_RE.fullmatch(email):
        return False
    local = email.split("@", 1)[0]
    # The regex allows dots in the local part; these rules tighten it.
    if local.startswith(".") or local.endswith(".") or ".." in local:
        return False
    if len(local) > 64:  # RFC 5321 limit for the part before '@'
        return False
    return True
