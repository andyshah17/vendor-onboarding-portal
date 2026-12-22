"""QA round 2 for T5: the lock-error retry (_retry_on_lock_error), the
plain documents read in update_vendor, the read-back before commit, and
concurrency shapes not covered in round 1.

Test database and a temporary uploads folder only (conftest.py fixtures).
"""

from __future__ import annotations

import re
import threading
from datetime import timedelta

import pymysql
import pytest

import app.vendors as vendors
from app.vendors import create_vendor, get_vendor, update_vendor
from tests.test_api_vendors import client, pdf, post  # noqa: F401  (client is a fixture)
from tests.test_vendors import JPG, NOW, PDF, PNG, files_on_disk, insert_vendor_row, valid_data
from tests.test_vendors_edit import LATER, doc_rows, make_vendor, snapshot, vendor_row

GST = "27ABCDE1234F1Z5"
DEADLOCK = 1213
LOCK_WAIT_TIMEOUT = 1205
LOST_CONNECTION = 2013
DUP_EMAIL = "This email is already registered."
DUP_PAN = "This PAN number is already registered."
DUP_GST = "This GST number is already registered."


# ---------------------------------------------------------------------------
# Helpers: a connection that raises a chosen MySQL error at a chosen point
# ---------------------------------------------------------------------------

class _Cursor:
    def __init__(self, owner, inner):
        self._owner = owner
        self._inner = inner

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self._inner.close()
        return False

    def execute(self, sql, args=None):
        self._owner.on_execute(sql)
        return self._inner.execute(sql, args)

    def __getattr__(self, name):
        return getattr(self._inner, name)


class InjectingConn:
    """Wraps a real connection.

    point: a regex matched against each SQL statement, or "commit".
    The first `times` hits raise OperationalError(code). Records the
    files on disk at each injected error and at the real commit, counts
    attempts (statements matching `attempt_re`), and notes whether the
    real commit has happened.
    """

    def __init__(self, conn, upload_dir, point, code, times, attempt_re):
        self._conn = conn
        self._dir = upload_dir
        self.point = point
        self.code = code
        self.left = times
        self.attempt_re = attempt_re
        self.attempts = 0
        self.files_at_error: list[list[str]] = []
        self.files_at_commit: list[str] | None = None
        self.committed = False

    def _maybe_fail(self):
        if self.left > 0:
            self.left -= 1
            self.files_at_error.append(files_on_disk(self._dir))
            raise pymysql.err.OperationalError(self.code, "simulated")

    def on_execute(self, sql):
        if re.search(self.attempt_re, sql):
            self.attempts += 1
        if self.point != "commit" and re.search(self.point, sql):
            self._maybe_fail()

    def cursor(self, *a, **kw):
        return _Cursor(self, self._conn.cursor(*a, **kw))

    def commit(self):
        if self.point == "commit":
            self._maybe_fail()
        self.files_at_commit = files_on_disk(self._dir)
        self._conn.commit()
        self.committed = True

    def __getattr__(self, name):
        return getattr(self._conn, name)


EDIT_ATTEMPT = r"FOR UPDATE"
CREATE_ATTEMPT = r"^SELECT 1 FROM vendors WHERE email"


@pytest.fixture
def unique_names(monkeypatch):
    """Every make_filename call gets a new second, so the files of the
    first and the second attempt have different names and a leftover
    from the first attempt is visible."""
    real = vendors.make_filename
    n = {"i": 0}

    def make(vendor_id, doc_type, ext, now):
        n["i"] += 1
        return real(vendor_id, doc_type, ext, now + timedelta(seconds=n["i"]))

    monkeypatch.setattr(vendors, "make_filename", make)


@pytest.fixture
def delete_log(monkeypatch):
    """Records every delete_file call as (name, committed_yet)."""
    log: list[tuple[str, bool]] = []
    real = vendors.delete_file
    state = {"conn": None}

    def logged(directory, name):
        conn = state["conn"]
        log.append((name, bool(conn and conn.committed)))
        return real(directory, name)

    monkeypatch.setattr(vendors, "delete_file", logged)
    return log, state


def fresh_vendor(make_conn, vendor_id):
    conn = make_conn()
    try:
        return get_vendor(conn, vendor_id)
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Edit: lock error on the first attempt at each point -> retried, correct
# ---------------------------------------------------------------------------

# Vendor starts with PAN card + GST certificate. The edit replaces the PAN
# card (UPDATE documents), adds a cheque (INSERT documents) and clears the
# GST number (DELETE documents), so every write statement runs.
EDIT_POINTS = [
    r"FOR UPDATE",                    # waiting for the vendor row lock
    r"^SELECT doc_type, file_path",   # the plain documents read
    r"^SELECT 1 FROM vendors",        # duplicate check
    r"^UPDATE vendors",
    r"^UPDATE documents",
    r"^INSERT INTO documents",
    r"^DELETE FROM documents",
    r"^SELECT id, name",              # read-back before commit
    "commit",
]


def _clear_gst_setup(make_conn, upload_dir, db):
    v = make_vendor(make_conn, upload_dir, {"pan_card": PDF, "gst_certificate": PDF},
                    gst_number=GST)
    rows = doc_rows(db, v["id"])
    return v, rows["PAN_CARD"], rows["GST_CERTIFICATE"]


def _clear_gst_edit(conn, vid, upload_dir):
    return update_vendor(conn, vid, valid_data(name="Changed", gst_number=""),
                         {"pan_card": PNG, "cancelled_cheque": JPG}, upload_dir, now=LATER)


@pytest.mark.parametrize("code", [DEADLOCK, LOCK_WAIT_TIMEOUT])
@pytest.mark.parametrize("point", EDIT_POINTS)
def test_edit_lock_error_first_attempt_then_success(
        db, make_conn, upload_dir, unique_names, delete_log, point, code):
    v, old_pan, old_gst = _clear_gst_setup(make_conn, upload_dir, db)
    log, state = delete_log
    conn = InjectingConn(make_conn(), upload_dir, point, code, 1, EDIT_ATTEMPT)
    state["conn"] = conn

    vendor, errors = _clear_gst_edit(conn, v["id"], upload_dir)

    assert errors == {}
    assert conn.attempts == 2
    assert conn.left == 0
    # Old files were still there at the error and at the real commit.
    for seen in conn.files_at_error + [conn.files_at_commit]:
        assert old_pan in seen and old_gst in seen
    rows = doc_rows(db, v["id"])
    assert set(rows) == {"PAN_CARD", "CANCELLED_CHEQUE"}
    assert (upload_dir / rows["PAN_CARD"]).read_bytes() == PNG
    assert (upload_dir / rows["CANCELLED_CHEQUE"]).read_bytes() == JPG
    # Only the second attempt's files remain; old ones gone.
    assert files_on_disk(upload_dir) == sorted(rows.values())
    row = vendor_row(db, v["id"])
    assert row["name"] == "Changed" and row["gst_number"] is None
    # Old files deleted exactly once each, and only after the commit.
    old_deletes = [(n, c) for n, c in log if n in (old_pan, old_gst)]
    assert sorted(old_deletes) == sorted([(old_pan, True), (old_gst, True)])
    # Returned vendor is exactly what was committed.
    assert vendor == fresh_vendor(make_conn, v["id"])


@pytest.mark.parametrize("code", [DEADLOCK, LOCK_WAIT_TIMEOUT])
@pytest.mark.parametrize("point", EDIT_POINTS)
def test_edit_lock_error_both_attempts_reraised_nothing_changed(
        db, make_conn, upload_dir, unique_names, delete_log, point, code):
    v, old_pan, old_gst = _clear_gst_setup(make_conn, upload_dir, db)
    before = snapshot(db, upload_dir)
    log, state = delete_log
    conn = InjectingConn(make_conn(), upload_dir, point, code, 5, EDIT_ATTEMPT)
    state["conn"] = conn

    with pytest.raises(pymysql.err.OperationalError) as info:
        _clear_gst_edit(conn, v["id"], upload_dir)

    assert info.value.args[0] == code
    assert conn.attempts == 2
    assert conn.left == 3  # exactly two tries
    assert not conn.committed
    assert snapshot(db, upload_dir) == before
    assert not [n for n, _ in log if n in (old_pan, old_gst)]


@pytest.mark.parametrize("point", EDIT_POINTS)
def test_edit_non_lock_error_not_retried(db, make_conn, upload_dir, unique_names, point):
    v, _, _ = _clear_gst_setup(make_conn, upload_dir, db)
    before = snapshot(db, upload_dir)
    conn = InjectingConn(make_conn(), upload_dir, point, LOST_CONNECTION, 1, EDIT_ATTEMPT)
    with pytest.raises(pymysql.err.OperationalError) as info:
        _clear_gst_edit(conn, v["id"], upload_dir)
    assert info.value.args[0] == LOST_CONNECTION
    assert conn.attempts == 1
    assert snapshot(db, upload_dir) == before


def test_edit_integrity_error_non_duplicate_not_retried(db, make_conn, upload_dir, unique_names):
    v, _, _ = _clear_gst_setup(make_conn, upload_dir, db)
    before = snapshot(db, upload_dir)
    conn = InjectingConn(make_conn(), upload_dir, r"^INSERT INTO documents", 0, 0, EDIT_ATTEMPT)

    def fk_error(sql):
        InjectingConn.on_execute(conn, sql)
        if sql.startswith("INSERT INTO documents"):
            raise pymysql.err.IntegrityError(1452, "foreign key (simulated)")

    conn.on_execute = fk_error
    with pytest.raises(pymysql.err.IntegrityError):
        _clear_gst_edit(conn, v["id"], upload_dir)
    assert conn.attempts == 1
    assert snapshot(db, upload_dir) == before


def test_edit_add_gst_lock_error_on_insert_then_success(db, make_conn, upload_dir, unique_names):
    """No GST before; the edit adds GST + certificate and replaces the PAN card."""
    v = make_vendor(make_conn, upload_dir)
    old_pan = doc_rows(db, v["id"])["PAN_CARD"]
    conn = InjectingConn(make_conn(), upload_dir, r"^INSERT INTO documents", DEADLOCK, 1,
                         EDIT_ATTEMPT)
    vendor, errors = update_vendor(conn, v["id"], valid_data(gst_number=GST),
                                   {"pan_card": PNG, "gst_certificate": JPG}, upload_dir,
                                   now=LATER)
    assert errors == {}
    assert conn.attempts == 2
    assert old_pan in conn.files_at_error[0]
    rows = doc_rows(db, v["id"])
    assert set(rows) == {"PAN_CARD", "GST_CERTIFICATE"}
    assert files_on_disk(upload_dir) == sorted(rows.values())
    assert vendor == fresh_vendor(make_conn, v["id"])


def test_edit_retry_finds_gst_taken_meanwhile(db, make_conn, upload_dir, unique_names,
                                              monkeypatch):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    conn = InjectingConn(make_conn(), upload_dir, r"^INSERT INTO documents", DEADLOCK, 1,
                         EDIT_ATTEMPT)
    real_find = vendors.find_duplicates
    calls = []

    def taken_before_retry(c, clean, exclude_id=None):
        calls.append(1)
        if len(calls) == 2:
            insert_vendor_row(db, email="other@x.example", pan="OTHER1234O", gst=GST)
        return real_find(c, clean, exclude_id=exclude_id)

    monkeypatch.setattr(vendors, "find_duplicates", taken_before_retry)
    vendor, errors = update_vendor(conn, v["id"], valid_data(gst_number=GST),
                                   {"gst_certificate": JPG, "pan_card": PNG}, upload_dir,
                                   now=LATER)
    assert vendor is None
    assert errors == {"gst_number": DUP_GST}
    after_v, after_d, after_f = snapshot(db, upload_dir)
    assert after_d == before[1]
    assert after_f == before[2]
    assert [r for r in after_v if r["id"] == v["id"]] == [r for r in before[0]
                                                         if r["id"] == v["id"]]


def test_edit_retry_duplicate_caught_only_by_index(db, make_conn, upload_dir, unique_names,
                                                  monkeypatch):
    """Second attempt: the friendly check misses (someone takes the email
    right after it), the UNIQUE index stops the UPDATE -> field error."""
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    conn = InjectingConn(make_conn(), upload_dir, r"^UPDATE documents", DEADLOCK, 1,
                         EDIT_ATTEMPT)
    real_find = vendors.find_duplicates
    calls = []

    def race(c, clean, exclude_id=None):
        calls.append(1)
        result = real_find(c, clean, exclude_id=exclude_id)
        if len(calls) == 2:
            insert_vendor_row(db, email="new@x.example", pan="OTHER1234O")
        return result

    monkeypatch.setattr(vendors, "find_duplicates", race)
    vendor, errors = update_vendor(conn, v["id"], valid_data(email="new@x.example"),
                                   {"pan_card": PNG}, upload_dir, now=LATER)
    assert (vendor, errors) == (None, {"email": DUP_EMAIL})
    _, after_d, after_f = snapshot(db, upload_dir)
    assert after_d == before[1] and after_f == before[2]


# ---------------------------------------------------------------------------
# Create: lock error on the first attempt
# ---------------------------------------------------------------------------

CREATE_POINTS = [
    r"^SELECT 1 FROM vendors",
    r"^INSERT INTO vendors",
    r"^INSERT INTO documents",
    r"^SELECT id, name",
    "commit",
]
CREATE_FILES = {"pan_card": PDF, "gst_certificate": PNG, "cancelled_cheque": JPG}


@pytest.mark.parametrize("code", [DEADLOCK, LOCK_WAIT_TIMEOUT])
@pytest.mark.parametrize("point", CREATE_POINTS)
def test_create_lock_error_first_attempt_then_success(db, make_conn, upload_dir, unique_names,
                                                      point, code):
    conn = InjectingConn(make_conn(), upload_dir, point, code, 1, CREATE_ATTEMPT)
    vendor, errors = create_vendor(conn, valid_data(gst_number=GST), CREATE_FILES, upload_dir,
                                   now=NOW)
    assert errors == {}
    assert conn.attempts == 2
    with db.cursor() as cur:
        cur.execute("SELECT id FROM vendors")
        ids = [r["id"] for r in cur.fetchall()]
    assert ids == [vendor["id"]]
    rows = doc_rows(db, vendor["id"])
    assert set(rows) == {"PAN_CARD", "GST_CERTIFICATE", "CANCELLED_CHEQUE"}
    # Only the second attempt's files: all named after the saved id.
    assert files_on_disk(upload_dir) == sorted(rows.values())
    assert all(name.startswith(f"{vendor['id']}_") for name in files_on_disk(upload_dir))
    assert vendor == fresh_vendor(make_conn, vendor["id"])


@pytest.mark.parametrize("point", CREATE_POINTS)
def test_create_lock_error_both_attempts_leaves_nothing(db, make_conn, upload_dir,
                                                       unique_names, point):
    conn = InjectingConn(make_conn(), upload_dir, point, DEADLOCK, 5, CREATE_ATTEMPT)
    with pytest.raises(pymysql.err.OperationalError) as info:
        create_vendor(conn, valid_data(gst_number=GST), CREATE_FILES, upload_dir, now=NOW)
    assert info.value.args[0] == DEADLOCK
    assert conn.attempts == 2
    assert tuple(map(list, snapshot(db, upload_dir))) == ([], [], [])


@pytest.mark.parametrize("point", CREATE_POINTS)
def test_create_non_lock_error_not_retried(db, make_conn, upload_dir, unique_names, point):
    conn = InjectingConn(make_conn(), upload_dir, point, LOST_CONNECTION, 1, CREATE_ATTEMPT)
    with pytest.raises(pymysql.err.OperationalError):
        create_vendor(conn, valid_data(gst_number=GST), CREATE_FILES, upload_dir, now=NOW)
    assert conn.attempts == 1
    assert tuple(map(list, snapshot(db, upload_dir))) == ([], [], [])


def test_create_retry_finds_pan_taken_meanwhile(db, make_conn, upload_dir, unique_names,
                                                monkeypatch):
    conn = InjectingConn(make_conn(), upload_dir, r"^INSERT INTO documents", DEADLOCK, 1,
                         CREATE_ATTEMPT)
    real_find = vendors.find_duplicates
    calls = []

    def taken(c, clean, exclude_id=None):
        calls.append(1)
        if len(calls) == 2:
            insert_vendor_row(db, email="other@x.example", pan="ABCDE1234F")
        return real_find(c, clean, exclude_id=exclude_id)

    monkeypatch.setattr(vendors, "find_duplicates", taken)
    vendor, errors = create_vendor(conn, valid_data(), CREATE_FILES | {"gst_certificate": None},
                                   upload_dir, now=NOW)
    assert (vendor, errors) == (None, {"pan_number": DUP_PAN})
    with db.cursor() as cur:
        cur.execute("SELECT email FROM vendors")
        assert [r["email"] for r in cur.fetchall()] == ["other@x.example"]
        cur.execute("SELECT COUNT(*) AS n FROM documents")
        assert cur.fetchone()["n"] == 0
    assert files_on_disk(upload_dir) == []


def test_create_retry_duplicate_caught_only_by_index(db, make_conn, upload_dir, unique_names,
                                                     monkeypatch):
    conn = InjectingConn(make_conn(), upload_dir, r"^INSERT INTO documents", DEADLOCK, 1,
                         CREATE_ATTEMPT)
    real_find = vendors.find_duplicates
    calls = []

    def race(c, clean, exclude_id=None):
        calls.append(1)
        result = real_find(c, clean, exclude_id=exclude_id)
        if len(calls) == 2:
            insert_vendor_row(db, email="ACCOUNTS@acme.example", pan="OTHER1234O")
        return result

    monkeypatch.setattr(vendors, "find_duplicates", race)
    vendor, errors = create_vendor(conn, valid_data(), {"pan_card": PDF}, upload_dir, now=NOW)
    assert (vendor, errors) == (None, {"email": DUP_EMAIL})
    assert files_on_disk(upload_dir) == []


# ---------------------------------------------------------------------------
# Real lock wait timeouts (MySQL, not simulated)
# ---------------------------------------------------------------------------

def _short_timeout_conn(make_conn, seconds=1):
    conn = make_conn()
    with conn.cursor() as cur:
        cur.execute("SET SESSION innodb_lock_wait_timeout = %s", (seconds,))
    return conn


def test_real_lock_wait_timeout_twice_raises_nothing_changed(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    before = snapshot(db, upload_dir)
    holder = make_conn()
    with holder.cursor() as cur:
        cur.execute("SELECT id FROM vendors WHERE id = %s FOR UPDATE", (v["id"],))
    try:
        with pytest.raises(pymysql.err.OperationalError) as info:
            update_vendor(_short_timeout_conn(make_conn), v["id"], valid_data(name="X Name"),
                          {"pan_card": PNG}, upload_dir, now=LATER)
        assert info.value.args[0] == LOCK_WAIT_TIMEOUT
    finally:
        holder.rollback()
    assert snapshot(db, upload_dir) == before


def test_real_lock_wait_timeout_then_lock_released_retry_succeeds(db, make_conn, upload_dir):
    v = make_vendor(make_conn, upload_dir)
    old = doc_rows(db, v["id"])["PAN_CARD"]
    holder = make_conn()
    with holder.cursor() as cur:
        cur.execute("SELECT id FROM vendors WHERE id = %s FOR UPDATE", (v["id"],))
    # Release after the first 1 s timeout, before the second one ends.
    timer = threading.Timer(1.4, holder.rollback)
    timer.start()
    try:
        vendor, errors = update_vendor(_short_timeout_conn(make_conn), v["id"],
                                       valid_data(name="Waited Name"), {"pan_card": PNG},
                                       upload_dir, now=LATER)
    finally:
        timer.join()
    assert errors == {}
    assert vendor["name"] == "Waited Name"
    rows = doc_rows(db, v["id"])
    assert files_on_disk(upload_dir) == [rows["PAN_CARD"]]
    assert old not in files_on_disk(upload_dir)


# ---------------------------------------------------------------------------
# Concurrency (real threads and connections)
# ---------------------------------------------------------------------------

def _run(target, *args):
    box = {}

    def wrapper():
        try:
            box["result"] = target(*args)
        except BaseException as exc:  # noqa: BLE001
            box["error"] = exc

    t = threading.Thread(target=wrapper, daemon=True)
    t.start()
    return t, box


def _sync_first_dup_check(monkeypatch, parties, bypass=False):
    """Each connection's FIRST duplicate check returns its result only when
    all `parties` have done theirs, so all writes start together. With
    bypass=True that first check finds nothing (forces the DB index to
    decide, the race the friendly check cannot cover)."""
    barrier = threading.Barrier(parties, timeout=10)
    seen: set[int] = set()
    lock = threading.Lock()
    real = vendors.find_duplicates

    def patched(conn, clean, exclude_id=None):
        with lock:
            first = id(conn) not in seen
            seen.add(id(conn))
        if not first:
            return real(conn, clean, exclude_id=exclude_id)
        result = {} if bypass else real(conn, clean, exclude_id=exclude_id)
        try:
            barrier.wait()
        except threading.BrokenBarrierError:
            pass
        return result

    monkeypatch.setattr(vendors, "find_duplicates", patched)


def _pan(i, letter):
    return f"{letter * 5}{1000 + i}{letter}"


def _consistent(db, upload_dir):
    with db.cursor() as cur:
        cur.execute("SELECT file_path FROM documents")
        paths = sorted(r["file_path"] for r in cur.fetchall())
    assert files_on_disk(upload_dir) == paths, "DB paths and disk differ (missing or stray)"


def _join(*threads):
    for t in threads:
        t.join(60)
        assert not t.is_alive(), "thread hung"


@pytest.mark.parametrize("i", range(4))
def test_swap_emails_at_once_never_raises(db, make_conn, upload_dir, monkeypatch, i):
    a = make_vendor(make_conn, upload_dir, email=f"a{i}@x.example", pan_number=_pan(i, "A"))
    b = make_vendor(make_conn, upload_dir, email=f"b{i}@x.example", pan_number=_pan(i, "B"))
    _sync_first_dup_check(monkeypatch, 2, bypass=True)
    t1, r1 = _run(update_vendor, make_conn(), a["id"],
                  valid_data(email=f"b{i}@x.example", pan_number=_pan(i, "A")),
                  {"cancelled_cheque": JPG}, upload_dir, LATER)
    t2, r2 = _run(update_vendor, make_conn(), b["id"],
                  valid_data(email=f"a{i}@x.example", pan_number=_pan(i, "B")),
                  {"cancelled_cheque": PNG}, upload_dir, LATER)
    _join(t1, t2)
    assert "error" not in r1 and "error" not in r2, (r1, r2)
    # Neither can win: each other's email is still held by the other.
    assert r1["result"] == (None, {"email": DUP_EMAIL})
    assert r2["result"] == (None, {"email": DUP_EMAIL})
    assert vendor_row(db, a["id"])["email"] == f"a{i}@x.example"
    assert vendor_row(db, b["id"])["email"] == f"b{i}@x.example"
    _consistent(db, upload_dir)


@pytest.mark.parametrize("i", range(4))
def test_two_vendors_add_gst_certificate_at_once(db, make_conn, upload_dir, monkeypatch, i):
    a = make_vendor(make_conn, upload_dir, email=f"a{i}@x.example", pan_number=_pan(i, "A"))
    b = make_vendor(make_conn, upload_dir, email=f"b{i}@x.example", pan_number=_pan(i, "B"))
    gst_a, gst_b = f"1{i}AAAAA1234A1Z5", f"2{i}BBBBB1234B1Z5"
    _sync_first_dup_check(monkeypatch, 3)
    t1, r1 = _run(update_vendor, make_conn(), a["id"],
                  valid_data(email=f"a{i}@x.example", pan_number=_pan(i, "A"), gst_number=gst_a),
                  {"gst_certificate": PNG, "cancelled_cheque": JPG}, upload_dir, LATER)
    t2, r2 = _run(update_vendor, make_conn(), b["id"],
                  valid_data(email=f"b{i}@x.example", pan_number=_pan(i, "B"), gst_number=gst_b),
                  {"gst_certificate": JPG, "pan_card": PNG}, upload_dir, LATER)
    # A create at the same moment also inserts documents rows.
    t3, r3 = _run(create_vendor, make_conn(),
                  valid_data(email=f"c{i}@x.example", pan_number=_pan(i, "C"),
                             gst_number=f"3{i}CCCCC1234C1Z5"),
                  {"pan_card": PDF, "gst_certificate": PDF}, upload_dir, LATER)
    _join(t1, t2, t3)
    for r in (r1, r2, r3):
        assert "error" not in r, r
        assert r["result"][1] == {}, r
    assert set(doc_rows(db, a["id"])) == {"PAN_CARD", "GST_CERTIFICATE", "CANCELLED_CHEQUE"}
    assert set(doc_rows(db, b["id"])) == {"PAN_CARD", "GST_CERTIFICATE"}
    _consistent(db, upload_dir)


@pytest.mark.parametrize("i", range(3))
def test_two_vendors_add_same_gst_at_once(db, make_conn, upload_dir, monkeypatch, i):
    a = make_vendor(make_conn, upload_dir, email=f"a{i}@x.example", pan_number=_pan(i, "A"))
    b = make_vendor(make_conn, upload_dir, email=f"b{i}@x.example", pan_number=_pan(i, "B"))
    _sync_first_dup_check(monkeypatch, 2)
    t1, r1 = _run(update_vendor, make_conn(), a["id"],
                  valid_data(email=f"a{i}@x.example", pan_number=_pan(i, "A"), gst_number=GST),
                  {"gst_certificate": PNG}, upload_dir, LATER)
    t2, r2 = _run(update_vendor, make_conn(), b["id"],
                  valid_data(email=f"b{i}@x.example", pan_number=_pan(i, "B"), gst_number=GST),
                  {"gst_certificate": JPG}, upload_dir, LATER)
    _join(t1, t2)
    assert "error" not in r1 and "error" not in r2, (r1, r2)
    outcomes = sorted([r1["result"][1], r2["result"][1]], key=len)
    assert outcomes == [{}, {"gst_number": DUP_GST}]
    with db.cursor() as cur:
        cur.execute("SELECT COUNT(*) AS n FROM documents WHERE doc_type = 'GST_CERTIFICATE'")
        assert cur.fetchone()["n"] == 1
    _consistent(db, upload_dir)


@pytest.mark.parametrize("i", range(4))
def test_edit_and_create_take_same_new_email_at_once(db, make_conn, upload_dir, monkeypatch, i):
    a = make_vendor(make_conn, upload_dir, email=f"a{i}@x.example", pan_number=_pan(i, "A"))
    _sync_first_dup_check(monkeypatch, 2)
    t1, r1 = _run(update_vendor, make_conn(), a["id"],
                  valid_data(email=f"new{i}@x.example", pan_number=_pan(i, "A")),
                  {"pan_card": PNG}, upload_dir, LATER)
    t2, r2 = _run(create_vendor, make_conn(),
                  valid_data(email=f"NEW{i}@x.example", pan_number=_pan(i, "C")),
                  {"pan_card": JPG, "cancelled_cheque": PDF}, upload_dir, LATER)
    _join(t1, t2)
    assert "error" not in r1 and "error" not in r2, (r1, r2)
    outcomes = sorted([r1["result"][1], r2["result"][1]], key=len)
    assert outcomes == [{}, {"email": DUP_EMAIL}]
    with db.cursor() as cur:
        cur.execute("SELECT COUNT(*) AS n FROM vendors WHERE email = %s", (f"new{i}@x.example",))
        assert cur.fetchone()["n"] == 1
        cur.execute("SELECT COUNT(*) AS n FROM vendors")
        expected = 1 if r2["result"][1] else 2
        assert cur.fetchone()["n"] == expected
    _consistent(db, upload_dir)


# ---------------------------------------------------------------------------
# PUT / POST over HTTP: response == committed row
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("data_changes,files", [
    ({"name": "Text Only"}, {}),
    ({}, {"pan_card": ("p.png", PNG, "image/png")}),
    ({"gst_number": GST}, {"gst_certificate": ("g.jpg", JPG, "image/jpeg")}),
    ({"status": "inactive", "category": "LOGISTICS"},
     {"cancelled_cheque": ("c.pdf", PDF, "application/pdf")}),
])
def test_put_response_equals_committed_row(client, db, make_conn, data_changes, files):  # noqa: F811
    resp = post(client, valid_data(), pan_card=pdf())
    assert resp.status_code == 201
    vid = resp.json()["id"]
    put = client.put(f"/vendors/{vid}", data=valid_data(**data_changes), files=files)
    assert put.status_code == 200, put.text
    assert put.json() == client.get(f"/vendors/{vid}").json()
    assert put.json() == fresh_vendor(make_conn, vid)


def test_put_clear_gst_response_equals_committed_row(client, db, make_conn, upload_dir):  # noqa: F811
    resp = post(client, valid_data(gst_number=GST), pan_card=pdf(),
                gst_certificate=("g.pdf", PDF, "application/pdf"))
    vid = resp.json()["id"]
    put = client.put(f"/vendors/{vid}", data=valid_data(gst_number=""))
    assert put.status_code == 200
    body = put.json()
    assert body == client.get(f"/vendors/{vid}").json()
    assert [d["doc_type"] for d in body["documents"]] == ["PAN_CARD"]
    _consistent(db, upload_dir)


def _lock_error_on_first_dup_check(monkeypatch):
    real = vendors.find_duplicates
    calls = []

    def flaky(conn, clean, exclude_id=None):
        calls.append(1)
        if len(calls) == 1:
            raise pymysql.err.OperationalError(DEADLOCK, "simulated")
        return real(conn, clean, exclude_id=exclude_id)

    monkeypatch.setattr(vendors, "find_duplicates", flaky)
    return calls


def test_put_retried_after_deadlock_returns_200_committed_row(
        client, db, make_conn, upload_dir, monkeypatch):  # noqa: F811
    vid = post(client, valid_data(), pan_card=pdf()).json()["id"]
    calls = _lock_error_on_first_dup_check(monkeypatch)
    put = client.put(f"/vendors/{vid}", data=valid_data(name="After Retry"),
                     files={"pan_card": ("p.png", PNG, "image/png")})
    assert put.status_code == 200, put.text
    assert len(calls) == 2
    assert put.json()["name"] == "After Retry"
    assert put.json() == client.get(f"/vendors/{vid}").json()
    _consistent(db, upload_dir)


def test_post_retried_after_deadlock_returns_201_committed_row(
        client, db, upload_dir, monkeypatch):  # noqa: F811
    calls = _lock_error_on_first_dup_check(monkeypatch)
    resp = post(client, valid_data(), pan_card=pdf())
    assert resp.status_code == 201, resp.text
    assert len(calls) == 2
    assert resp.json() == client.get(f"/vendors/{resp.json()['id']}").json()
    with db.cursor() as cur:
        cur.execute("SELECT COUNT(*) AS n FROM vendors")
        assert cur.fetchone()["n"] == 1
    _consistent(db, upload_dir)
