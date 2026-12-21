"""
Tests for app/validation.py.

Run from the backend/ folder:
    python -m pytest -v

Each test builds a valid vendor, changes ONE field, and checks the result.
That way a failure points at exactly one rule.
"""

import pytest

from app.validation import clean_text, normalize_phone, strip_html, validate_vendor


def valid_vendor(**overrides):
    """A vendor that passes every rule. Override fields per test."""
    data = {
        "name": "Acme Traders",
        "email": "contact@acme.co.in",
        "phone": "9876543210",
        "pan_number": "ABCDE1234F",
        "gst_number": "27ABCDE1234F1Z5",
        "category": "IT",
        "address": "12 MG Road",
        "city": "Pune",
        "pincode": "411001",
        "status": "Active",
    }
    data.update(overrides)
    return data


def check(**overrides):
    """Shortcut: validate a valid vendor with some fields changed."""
    return validate_vendor(valid_vendor(**overrides))


# ---------------------------------------------------------------- happy path

def test_valid_vendor_has_no_errors():
    clean, errors = check()
    assert errors == {}
    assert clean == valid_vendor()


def test_unknown_fields_are_dropped():
    # A client must not be able to set id / is_deleted / created_at.
    clean, errors = check(id=99, is_deleted=True, created_at="2020-01-01")
    assert errors == {}
    assert "id" not in clean and "is_deleted" not in clean and "created_at" not in clean


def test_empty_input_reports_every_required_field():
    clean, errors = validate_vendor({})
    assert set(errors) == {
        "name", "email", "phone", "pan_number", "category",
        "address", "city", "pincode",
    }
    # Optional fields get their defaults.
    assert clean == {"gst_number": None, "status": "Active"}


# ---------------------------------------------------------------- sanitizing

def test_strip_html_keeps_text_between_tags():
    assert strip_html("<b>Acme</b> Traders") == "Acme Traders"


def test_strip_html_removes_script_contents():
    assert strip_html("<script>alert(1)</script>Acme") == "Acme"


def test_strip_html_handles_nested_trick():
    # Removing <b> once would leave "<script>"; the loop catches it.
    assert "<" not in strip_html("<scr<b>ipt>alert(1)</script>")


def test_strip_html_leaves_lone_less_than_sign():
    assert strip_html("A < B") == "A < B"


def test_clean_text_strips_html_then_trims():
    assert clean_text("  <b> Acme </b>  ") == "Acme"


@pytest.mark.parametrize("raw, expected", [
    ("+91 98765 43210", "9876543210"),
    ("+919876543210", "9876543210"),
    ("98765 43210", "9876543210"),
    ("  9876543210\t", "9876543210"),
    ("+ 91 9876543210", "9876543210"),  # space inside "+ 91" is removed first
])
def test_normalize_phone(raw, expected):
    assert normalize_phone(raw) == expected


# ---------------------------------------------------------------- name

def test_name_with_html_is_cleaned():
    clean, errors = check(name="<b>Acme</b> Traders")
    assert errors == {}
    assert clean["name"] == "Acme Traders"


def test_name_that_is_only_html_is_required_error():
    _, errors = check(name="<b></b>")
    assert errors["name"] == "Vendor name is required."


def test_name_whitespace_only():
    _, errors = check(name="    ")
    assert errors["name"] == "Vendor name is required."


@pytest.mark.parametrize("name, ok", [
    ("AB", False),
    ("ABC", True),
    ("  AB  ", False),       # trimmed to 2 chars
    ("A" * 100, True),
    ("A" * 101, False),
    ("कंपनी", True),          # Hindi: 5 characters, length counts characters
])
def test_name_length_limits(name, ok):
    _, errors = check(name=name)
    assert ("name" not in errors) is ok


# ---------------------------------------------------------------- email

@pytest.mark.parametrize("email", [
    "a@b.co",
    "first.last+tag@sub.example.com",
    "  contact@acme.in  ",
])
def test_email_valid(email):
    clean, errors = check(email=email)
    assert "email" not in errors
    assert clean["email"] == email.strip()


@pytest.mark.parametrize("email", [
    "plainaddress",
    "@acme.in",
    "a@",
    "a@acme",
    "a@acme.c",
    "a b@acme.in",
    "a..b@acme.in",
    ".a@acme.in",
    "a@-acme.in",
    "a@acme..in",
    "a@@acme.in",
    "x" * 65 + "@acme.in",
    "a@" + "b" * 250 + ".in",   # over 254 chars total
])
def test_email_invalid(email):
    _, errors = check(email=email)
    assert errors["email"] == "Enter a valid email address."


def test_email_whitespace_only():
    _, errors = check(email="   ")
    assert errors["email"] == "Email is required."


# ---------------------------------------------------------------- phone

@pytest.mark.parametrize("phone", [
    "+91 98765 43210",
    "+919876543210",
    "6000000000",
    "7123456789",
    "8123456789",
])
def test_phone_valid(phone):
    _, errors = check(phone=phone)
    assert "phone" not in errors


def test_phone_is_stored_as_10_digits():
    clean, _ = check(phone="+91 98765 43210")
    assert clean["phone"] == "9876543210"


@pytest.mark.parametrize("phone", [
    "5876543210",       # starts with 5
    "987654321",        # 9 digits
    "98765432100",      # 11 digits
    "09876543210",      # leading 0 is NOT stripped (not in the agreed rules)
    "919876543210",     # 91 without + is NOT stripped
    "98765-43210",      # dashes are NOT stripped
    "+1 9876543210",    # other country codes rejected
    "+91+919876543210", # +91 removed only once
    "98765४३२१०",       # Devanagari digits are not ASCII digits
    "abcdefghij",
])
def test_phone_invalid(phone):
    _, errors = check(phone=phone)
    assert "phone" in errors


def test_phone_whitespace_only():
    _, errors = check(phone="   ")
    assert errors["phone"] == "Phone number is required."


def test_phone_as_number_is_rejected_not_guessed():
    _, errors = check(phone=9876543210)
    assert errors["phone"] == "Must be text."


# ---------------------------------------------------------------- PAN

def test_pan_lowercase_is_uppercased():
    clean, errors = check(pan_number="  abcde1234f ")
    assert "pan_number" not in errors
    assert clean["pan_number"] == "ABCDE1234F"


@pytest.mark.parametrize("pan", [
    "ABCD1234F",     # 4 letters
    "ABCDE12345",    # ends in digit
    "ABCDE1234FG",   # 11 chars
    "ABCDE 1234F",   # inner space
    "12345ABCDF",
])
def test_pan_invalid(pan):
    _, errors = check(pan_number=pan)
    assert "pan_number" in errors


def test_pan_whitespace_only():
    _, errors = check(pan_number="  ")
    assert errors["pan_number"] == "PAN number is required."


# ---------------------------------------------------------------- GST

@pytest.mark.parametrize("gst", [None, "", "   "])
def test_gst_blank_becomes_none(gst):
    clean, errors = check(gst_number=gst)
    assert "gst_number" not in errors
    assert clean["gst_number"] is None


def test_gst_missing_key_becomes_none():
    data = valid_vendor()
    del data["gst_number"]
    clean, errors = validate_vendor(data)
    assert errors == {}
    assert clean["gst_number"] is None


def test_gst_lowercase_is_uppercased():
    clean, errors = check(gst_number="27abcde1234f1z5")
    assert "gst_number" not in errors
    assert clean["gst_number"] == "27ABCDE1234F1Z5"


def test_gst_does_not_have_to_match_pan():
    # Decision: no cross-check between GSTIN and PAN.
    _, errors = check(pan_number="ABCDE1234F", gst_number="27PQRST6789K1Z2")
    assert errors == {}


@pytest.mark.parametrize("gst", [
    "27ABCDE1234F1Z",     # 14 chars
    "27ABCDE1234F1Z55",   # 16 chars
    "27ABCDE1234F0Z5",    # entity number 0 not allowed
    "27ABCDE1234F1Y5",    # 14th char must be Z
    "AAABCDE1234F1Z5",    # state code must be digits
])
def test_gst_invalid(gst):
    _, errors = check(gst_number=gst)
    assert "gst_number" in errors


# ---------------------------------------------------------------- category / status

@pytest.mark.parametrize("raw, expected", [
    ("IT", "IT"), ("it", "IT"), (" logistics ", "Logistics"),
    ("MANUFACTURING", "Manufacturing"), ("Services", "Services"),
])
def test_category_valid_and_canonical(raw, expected):
    clean, errors = check(category=raw)
    assert "category" not in errors
    assert clean["category"] == expected


@pytest.mark.parametrize("raw, message_start", [
    ("", "Category is required."),
    ("  ", "Category is required."),
    ("Retail", "Category must be one of"),
])
def test_category_invalid(raw, message_start):
    _, errors = check(category=raw)
    assert errors["category"].startswith(message_start)


@pytest.mark.parametrize("raw, expected", [
    (None, "Active"), ("", "Active"), ("  ", "Active"),
    ("inactive", "Inactive"), ("Active", "Active"),
])
def test_status_default_and_canonical(raw, expected):
    clean, errors = check(status=raw)
    assert "status" not in errors
    assert clean["status"] == expected


def test_status_invalid():
    _, errors = check(status="Pending")
    assert errors["status"] == "Status must be Active or Inactive."


# ---------------------------------------------------------------- address / city

@pytest.mark.parametrize("field", ["address", "city"])
def test_address_city_whitespace_only(field):
    _, errors = check(**{field: "   "})
    assert errors[field].endswith("is required.")


def test_address_too_long():
    _, errors = check(address="A" * 256)
    assert "address" in errors


def test_city_too_long():
    _, errors = check(city="A" * 101)
    assert "city" in errors


# ---------------------------------------------------------------- pincode

@pytest.mark.parametrize("pincode, ok", [
    ("411001", True),
    (" 411001 ", True),
    ("011001", False),   # leading 0
    ("41100", False),
    ("4110011", False),
    ("411 001", False),  # inner space not stripped
    ("41100A", False),
    ("   ", False),
])
def test_pincode(pincode, ok):
    _, errors = check(pincode=pincode)
    assert ("pincode" not in errors) is ok


# ---------------------------------------------------------------- several errors at once

def test_multiple_errors_are_all_reported():
    _, errors = check(name="A", email="bad", pincode="011001")
    assert set(errors) == {"name", "email", "pincode"}
