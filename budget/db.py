"""Storage. All money is stored as integer cents so totals are exact to the penny.

Sign convention: a transaction amount is positive for money out, negative for money in.
An account balance is what you have (bank) or what you owe (card and loans).
"""
import json
import os
import sqlite3
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

DEBT_TYPES = ("credit", "auto", "student", "loan")
ACCOUNT_TYPES = ("checking", "savings", "cash", "investment") + DEBT_TYPES

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, name TEXT NOT NULL, institution TEXT DEFAULT '',
  type TEXT NOT NULL, balance_cents INTEGER NOT NULL DEFAULT 0, apr REAL, payment_cents INTEGER,
  due_date TEXT, item_id TEXT);
CREATE TABLE IF NOT EXISTS transactions(id TEXT PRIMARY KEY, account_id TEXT NOT NULL, date TEXT NOT NULL,
  name TEXT NOT NULL, amount_cents INTEGER NOT NULL, category TEXT NOT NULL,
  pending INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS transactions_date ON transactions(date);
CREATE TABLE IF NOT EXISTS rules(match TEXT PRIMARY KEY, category TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS budgets(category TEXT PRIMARY KEY, amount_cents INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS goals(id INTEGER PRIMARY KEY, name TEXT NOT NULL, target_cents INTEGER NOT NULL,
  saved_cents INTEGER NOT NULL DEFAULT 0, target_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cars(id INTEGER PRIMARY KEY, name TEXT NOT NULL, vin TEXT DEFAULT '', account_id TEXT);
CREATE TABLE IF NOT EXISTS car_values(car_id INTEGER NOT NULL, date TEXT NOT NULL, value_cents INTEGER NOT NULL,
  PRIMARY KEY(car_id, date));
CREATE TABLE IF NOT EXISTS items(item_id TEXT PRIMARY KEY, access_token TEXT NOT NULL, institution TEXT,
  cursor TEXT DEFAULT '');
"""


def data_dir():
    path = os.environ.get("BUDGET_DATA") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
    os.makedirs(path, mode=0o700, exist_ok=True)
    return path


class Connection(sqlite3.Connection):
    """Commits or rolls back like sqlite3, and also closes at the end of a `with` block."""
    def __exit__(self, *exc):
        try:
            return super().__exit__(*exc)
        finally:
            self.close()


def connect():
    path = os.path.join(data_dir(), "budget.db")
    con = sqlite3.connect(path, factory=Connection)
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    os.chmod(path, 0o600)
    return con


def rows(con, sql, *args):
    return [dict(r) for r in con.execute(sql, args)]


def cents(value):
    """'$1,234.50', '(4.50)' or 12.3 -> integer cents."""
    text = str(value if value is not None else "").strip().replace("$", "").replace(",", "")
    if text.startswith("(") and text.endswith(")"):
        text = "-" + text[1:-1]
    try:
        d = Decimal(text or "0")
        if not d.is_finite() or abs(d) > Decimal("1e10"):
            raise ValueError("Number out of range: %r" % value)
        return int((d * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    except InvalidOperation:
        raise ValueError("Not a number: %r" % value)


def load_settings():
    """Saved settings, with PLAID_CLIENT_ID, PLAID_SECRET and PLAID_ENV from the host taking priority."""
    try:
        with open(os.path.join(data_dir(), "settings.json")) as f:
            settings = json.load(f)
    except (OSError, ValueError):
        settings = {}
    for key, name in (("client_id", "PLAID_CLIENT_ID"), ("secret", "PLAID_SECRET"), ("env", "PLAID_ENV")):
        if os.environ.get(name):
            settings[key] = os.environ[name]
    return settings


def save_settings(settings):
    path = os.path.join(data_dir(), "settings.json")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(settings, f)
