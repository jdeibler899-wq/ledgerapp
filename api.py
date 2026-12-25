#!/usr/bin/env python3
"""JSON API for a user interface to call, and a server for that interface's files in web/.

On your own computer it listens only locally. On a host, set BUDGET_HOST (or RENDER_EXTERNAL_HOSTNAME)
and BUDGET_PASSWORD. See README.md.
"""
import datetime as dt
import json
import mimetypes
import os
import sqlite3
import sys
import threading
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

from budget import actions, auth, categories, db, finance, plaid_sync

PORT = int(os.environ.get("PORT") or os.environ.get("BUDGET_PORT") or "8765")
WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
MIN_PASSWORD = 12
LOCK = threading.Lock()


def read(path, q):
    with db.connect() as con:
        if path == "/api/summary":
            return finance.month_summary(con, q.get("month") or dt.date.today().strftime("%Y-%m"))
        if path == "/api/networth":
            return finance.net_worth(con)
        if path == "/api/accounts":
            return db.rows(con, "SELECT * FROM accounts ORDER BY type, name")
        if path == "/api/transactions":
            return db.rows(con, "SELECT * FROM transactions WHERE date LIKE ? ORDER BY date DESC, id",
                           q.get("month", "") + "%")
        if path == "/api/cars":
            return finance.cars(con)
        if path == "/api/debts":
            return finance.debt_plan(con, q.get("type", "student"), db.cents(q.get("extra")),
                                     q.get("method", "avalanche"), q.get("account"))
        if path == "/api/goals":
            return finance.goals(con)
        if path == "/api/bills":
            return finance.upcoming_bills(con)
        if path == "/api/categories":
            return categories.CATEGORIES
    return None


def write(name, body):
    if name == "link/start":
        return plaid_sync.start_link(body.get("kind", "bank"))
    if name == "link/finish":
        linked = plaid_sync.finish_link(body["link_token"])
        return dict(plaid_sync.sync_all(), linked=linked)
    if name == "sync":
        return plaid_sync.sync_all()
    with db.connect() as con:
        return actions.ACTIONS[name](con, body) or {}


def public_host():
    """The website's host name when hosted, or an empty string on your own computer."""
    return (os.environ.get("BUDGET_HOST") or os.environ.get("RENDER_EXTERNAL_HOSTNAME") or "").lower()


def web_file(url_path):
    root = os.path.realpath(WEB)
    path = os.path.realpath(os.path.join(root, unquote(url_path).lstrip("/") or "index.html"))
    if path.startswith(root + os.sep) and os.path.isfile(path):
        return path
    return None


class Handler(BaseHTTPRequestHandler):
    timeout = 30  # drop clients that stall

    def log_message(self, *args):
        pass

    def send(self, code, body, ctype="application/json", cookie=None):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        if public_host():
            self.send_header("Strict-Transport-Security", "max-age=31536000")
        if cookie is not None:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(data)

    def right_host(self):
        # Refuse other host names so a web page cannot reach this server by DNS rebinding.
        port = self.server.server_address[1]
        allowed = [public_host()] if public_host() else ["127.0.0.1:%d" % port, "localhost:%d" % port]
        return (self.headers.get("Host") or "").lower() in allowed

    def signed_in(self):
        if not auth.password():
            return not public_host()  # never open on the internet
        try:
            morsel = SimpleCookie(self.headers.get("Cookie", "")).get(auth.COOKIE)
        except CookieError:
            return False
        return bool(morsel) and auth.valid(morsel.value)

    def session_cookie(self, token, age):
        secure = "; Secure" if public_host() else ""
        return "%s=%s; Path=/; HttpOnly; SameSite=Strict; Max-Age=%d%s" % (auth.COOKIE, token, age, secure)

    def handle_request(self, fn):
        try:
            result = fn()
            self.send(404 if result is None else 200, {"error": "not found"} if result is None else result)
        except (ValueError, KeyError, TypeError, AttributeError, sqlite3.Error) as e:
            self.send(400, {"error": str(e)})

    def do_GET(self):
        url = urlparse(self.path)
        if url.path == "/healthz":
            return self.send(200, {"ok": True})
        if not self.right_host():
            return self.send(403, {"error": "forbidden"})
        if not url.path.startswith("/api/"):
            path = web_file(url.path)
            if not path:
                return self.send(404, {"error": "not found"})
            with open(path, "rb") as f:
                return self.send(200, f.read(), mimetypes.guess_type(path)[0] or "application/octet-stream")
        if not self.signed_in():
            return self.send(401, {"error": "sign in first"})
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        with LOCK:
            self.handle_request(lambda: read(url.path, q))

    def do_POST(self):
        # The custom header forces a CORS preflight, which this server never grants.
        if not self.right_host() or self.headers.get("X-Budget") != "1":
            return self.send(403, {"error": "forbidden"})
        if self.path == "/api/logout":
            return self.send(200, {}, cookie=self.session_cookie("", 0))
        logging_in = self.path == "/api/login"
        if not logging_in and not self.signed_in():
            return self.send(401, {"error": "sign in first"})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 <= length <= (10_000 if logging_in else 10_000_000):
                raise ValueError("Request too large")
            body = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(body, dict):
                raise ValueError("Expected a JSON object")
            if logging_in:
                with LOCK:
                    token = auth.login(body.get("password", ""))
                if not token:
                    return self.send(401, {"error": "wrong password"})
                return self.send(200, {}, cookie=self.session_cookie(token, auth.LIFETIME))
        except auth.TooManyAttempts as e:
            return self.send(429, {"error": str(e)})
        except ValueError as e:
            return self.send(400, {"error": str(e)})
        with LOCK:
            self.handle_request(lambda: write(self.path[len("/api/"):], body))


def serve(port=PORT):
    hosted = bool(public_host())
    if hosted and len(auth.password()) < MIN_PASSWORD:
        raise SystemExit("Refusing to start on the internet: set BUDGET_PASSWORD to at least %d characters." % MIN_PASSWORD)
    return ThreadingHTTPServer(("0.0.0.0" if hosted else "127.0.0.1", port), Handler)


if __name__ == "__main__":
    server = serve()
    print("Budget app on %s  (Control-C to stop)" % (public_host() or "http://127.0.0.1:%d" % PORT))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)
