import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

import api
from budget import actions, auth, db, finance, plaid_sync


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["BUDGET_DATA"] = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()


class Money(Base):
    def test_cents_are_exact(self):
        self.assertEqual([db.cents(x) for x in ("$1,234.50", "(4.50)", 0.1, "2.675", "")], [123450, -450, 10, 268, 0])
        for bad in ("abc", "nan", "inf"):
            with self.assertRaises(ValueError):
                db.cents(bad)

    def test_import_summary_and_rules(self):
        csv = "Date,Description,Amount\n12/01/2026,Coffee shop,-4.50\n12/01/2026,Coffee shop,-4.50\n12/02/2026,Paycheck,1000\n"
        with db.connect() as con:
            self.assertEqual(actions.import_file(con, {"text": csv})["added"], 3)
            self.assertEqual(actions.import_file(con, {"text": csv})["added"], 0)
            s = finance.month_summary(con, "2026-12")
            self.assertEqual((s["income_cents"], s["spent_cents"], s["left_cents"]), (100000, 900, 99100))
            first = db.rows(con, "SELECT id FROM transactions WHERE name='Coffee shop'")[0]["id"]
            actions.categorize(con, {"id": first, "category": "Entertainment", "remember": True})
            self.assertEqual({r["category"] for r in db.rows(con, "SELECT category FROM transactions WHERE name='Coffee shop'")},
                             {"Entertainment"})

    def test_payoff(self):
        loan = {"balance_cents": 120000, "apr": 0, "payment_cents": 10000}
        self.assertEqual(finance.payoff([loan]), {"months": 12, "interest_cents": 0})
        self.assertEqual(finance.payoff([loan], 10000)["months"], 6)
        self.assertIsNone(finance.payoff([{"balance_cents": 100000, "apr": 24, "payment_cents": 100}]))
        two = [{"balance_cents": 500000, "apr": 3, "payment_cents": 5000},
               {"balance_cents": 900000, "apr": 9, "payment_cents": 10000}]
        self.assertLess(finance.payoff(two, 10000, "avalanche")["interest_cents"],
                        finance.payoff(two, 10000, "snowball")["interest_cents"])

    def test_car_and_net_worth(self):
        with db.connect() as con:
            loan = actions.save_account(con, {"name": "Auto", "type": "auto", "balance": "17000"})["id"]
            actions.save_car(con, {"name": "Car", "value": "18500", "account_id": loan})
            self.assertEqual(finance.cars(con)[0]["equity_cents"], 150000)
            self.assertEqual(finance.net_worth(con)["net_cents"], 150000)


class Plaid(Base):
    """Against stand-in responses. Not yet run against real Plaid, which needs keys."""
    def test_link_and_sync(self):
        def txn(tid, pending, **extra):
            return dict({"transaction_id": tid, "account_id": "A", "date": "2026-12-01", "name": "Shop",
                         "amount": 30.1, "pending": pending}, **extra)
        pages = [[txn("p1", True)], [txn("t1", False, pending_transaction_id="p1")]]

        def fake(path, body):
            if path == "/link/token/get":
                return {"link_sessions": [{"results": {"item_add_results": [{"public_token": "x", "institution": {"name": "Bank"}}]}}]}
            if path == "/item/public_token/exchange":
                return {"item_id": "i", "access_token": "tok"}
            if path == "/accounts/get":
                return {"accounts": [{"account_id": "A", "name": "Chk", "type": "depository", "subtype": "checking", "balances": {"current": 50}},
                                     {"account_id": "L", "name": "Loan", "type": "loan", "subtype": "student", "balances": {"current": 900}}]}
            if path == "/transactions/sync":
                return {"added": pages.pop(0), "modified": [], "removed": [], "next_cursor": "c", "has_more": False}
            return {"liabilities": {"student": [{"account_id": "L", "interest_rate_percentage": 5, "minimum_payment_amount": 20,
                                                 "next_payment_due_date": "2027-01-05"}], "credit": None}}

        real, plaid_sync.call = plaid_sync.call, fake
        try:
            self.assertEqual(plaid_sync.finish_link("lt"), ["Bank"])
            self.assertEqual(plaid_sync.sync_all(), {"errors": []})
            with db.connect() as con:
                actions.categorize(con, {"id": "p1", "category": "Dining"})
            self.assertEqual(plaid_sync.sync_all(), {"errors": []})
            with db.connect() as con:
                posted = db.rows(con, "SELECT * FROM transactions WHERE id='t1'")[0]
                self.assertEqual((posted["category"], posted["amount_cents"]), ("Dining", 3010))
                self.assertEqual(finance.debt_plan(con)["loans"][0]["payment_cents"], 2000)
        finally:
            plaid_sync.call = real


class Hosted(Base):
    def setUp(self):
        super().setUp()
        self.env = dict(os.environ)
        os.environ.update(BUDGET_HOST="budget.example", BUDGET_PASSWORD="correct horse battery")
        auth._failures.clear()

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self.env)
        super().tearDown()

    def test_sign_in_is_required(self):
        server = api.serve(0)
        threading.Thread(target=server.serve_forever, daemon=True).start()

        def request(path, body=None, cookie=None, host="budget.example"):
            headers = {"Host": host, "X-Budget": "1"}
            if cookie:
                headers["Cookie"] = cookie
            req = urllib.request.Request("http://127.0.0.1:%d%s" % (server.server_address[1], path),
                                         None if body is None else json.dumps(body).encode(), headers)
            try:
                with urllib.request.urlopen(req) as r:
                    return r.status, r.headers.get("Set-Cookie")
            except urllib.error.HTTPError as e:
                with e:
                    return e.code, None

        try:
            self.assertEqual(request("/api/accounts")[0], 401)
            self.assertEqual(request("/api/sync", {})[0], 401)
            self.assertEqual(request("/healthz", host="anything")[0], 200)
            self.assertEqual(request("/../budget/db.py")[0], 404)
            self.assertEqual(request("/%2e%2e/budget/db.py")[0], 404)
            self.assertEqual(request("/api/login", {"password": "nope"})[0], 401)
            status, cookie = request("/api/login", {"password": "correct horse battery"})
            self.assertEqual(status, 200)
            for flag in ("HttpOnly", "Secure", "SameSite=Strict"):
                self.assertIn(flag, cookie)
            session = cookie.split(";")[0]
            self.assertEqual(request("/api/accounts", cookie=session)[0], 200)
            self.assertEqual(request("/api/accounts", cookie=session, host="evil.example")[0], 403)
            self.assertEqual(request("/api/accounts", cookie=session[:-2] + "00")[0], 401)
            os.environ["BUDGET_PASSWORD"] = "a different password"
            self.assertEqual(request("/api/accounts", cookie=session)[0], 401)
            for _ in range(auth.MAX_FAILURES):
                request("/api/login", {"password": "nope"})
            self.assertEqual(request("/api/login", {"password": "a different password"})[0], 429)
        finally:
            server.shutdown()
            server.server_close()

    def test_will_not_start_without_a_password(self):
        os.environ["BUDGET_PASSWORD"] = "short"
        with self.assertRaises(SystemExit):
            api.serve(0)


class Api(Base):
    def test_http(self):
        server = api.serve(0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:%d" % server.server_address[1]

        def request(path, body=None, headers=None):
            req = urllib.request.Request(base + path, None if body is None else json.dumps(body).encode(), headers or {})
            try:
                with urllib.request.urlopen(req) as r:
                    return r.status, json.load(r)
            except urllib.error.HTTPError as e:
                with e:
                    return e.code, json.load(e)

        try:
            ok = {"X-Budget": "1"}
            goal = {"name": "Trip", "target": "1200", "target_date": "2030-01-01"}
            self.assertEqual(request("/api/goal", goal)[0], 403)
            self.assertEqual(request("/api/goal", goal, ok)[0], 200)
            self.assertEqual(request("/api/goals")[1][0]["target_cents"], 120000)
            self.assertEqual(request("/api/goals", headers={"Host": "evil.example"})[0], 403)
            self.assertEqual(request("/api/nope")[0], 404)
            self.assertEqual(request("/api/goal", {"name": "x"}, ok)[0], 400)
            for path in ("summary", "networth", "accounts", "transactions", "cars", "debts?extra=50", "bills", "categories"):
                self.assertEqual(request("/api/" + path)[0], 200, path)
        finally:
            server.shutdown()
            server.server_close()
