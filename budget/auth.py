"""One-owner sign-in for when the app is on the internet. Turned on by BUDGET_PASSWORD."""
import hashlib
import hmac
import os
import secrets
import time

from . import db

COOKIE = "budget_session"
LIFETIME = 12 * 3600
MAX_FAILURES, WINDOW = 10, 15 * 60
_failures = []


class TooManyAttempts(Exception):
    pass


def password():
    return os.environ.get("BUDGET_PASSWORD", "")


def _key():
    """Random per installation, mixed with the password so that changing it signs everyone out."""
    path = os.path.join(db.data_dir(), "session.key")
    if not os.path.exists(path):
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
            f.write(secrets.token_bytes(32))
    with open(path, "rb") as f:
        return hmac.new(f.read(), password().encode(), hashlib.sha256).digest()


def _sign(expires):
    return hmac.new(_key(), expires.encode(), hashlib.sha256).hexdigest()


def login(attempt):
    """Returns a session token, or None for a wrong password."""
    now = time.time()
    _failures[:] = [t for t in _failures if now - t < WINDOW]
    if len(_failures) >= MAX_FAILURES:
        raise TooManyAttempts("Too many wrong passwords. Try again in 15 minutes.")
    if not password() or not hmac.compare_digest(str(attempt).encode(), password().encode()):
        _failures.append(now)
        return None
    expires = str(int(now) + LIFETIME)
    return expires + "." + _sign(expires)


def valid(token):
    expires, _, signature = (token or "").partition(".")
    if not expires.isdigit() or int(expires) < time.time():
        return False
    return hmac.compare_digest(signature.encode(), _sign(expires).encode())
