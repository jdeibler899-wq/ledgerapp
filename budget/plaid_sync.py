"""Bank, card and loan linking through Plaid. Uses Plaid's hosted page, so no screens are needed here."""
import json
import urllib.error
import urllib.request

from . import categories, db

HOSTS = {"sandbox": "https://sandbox.plaid.com", "production": "https://production.plaid.com"}
UNAVAILABLE = ("PRODUCTS_NOT_SUPPORTED", "NO_ACCOUNTS", "NO_LIABILITY_ACCOUNTS", "PRODUCT_NOT_READY",
               "ADDITIONAL_CONSENT_REQUIRED")


class PlaidError(ValueError):
    def __init__(self, code, message):
        super().__init__("%s (%s)" % (message, code))
        self.code = code


def call(path, body):
    s = db.load_settings()
    if not s.get("client_id") or not s.get("secret"):
        raise ValueError("Plaid keys are not set. Set PLAID_CLIENT_ID and PLAID_SECRET on your host, or run: python3 cli.py keys")
    payload = dict(body, client_id=s["client_id"], secret=s["secret"])
    req = urllib.request.Request(HOSTS[s.get("env", "sandbox")] + path, data=json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            err = json.load(e)
        except ValueError:
            err = {}
        raise PlaidError(err.get("error_code", str(e.code)), err.get("error_message", "Plaid request failed"))
    except urllib.error.URLError as e:
        raise ValueError("Could not reach Plaid: %s" % e.reason)


def start_link(kind="bank"):
    """Returns {link_token, url}. Open the url, sign in to the bank, then call finish_link."""
    body = {"client_name": "My Budget", "language": "en", "country_codes": ["US"],
            "user": {"client_user_id": "owner"}, "hosted_link": {}}
    if kind == "loan":
        body["products"] = ["liabilities"]
    else:
        body["products"] = ["transactions"]
        body["required_if_supported_products"] = ["liabilities"]
        body["transactions"] = {"days_requested": 730}
    r = call("/link/token/create", body)
    return {"link_token": r["link_token"], "url": r["hosted_link_url"]}


def finish_link(link_token):
    """Saves whatever was linked in that session. Returns the institution names (empty if not finished)."""
    info = call("/link/token/get", {"link_token": link_token})
    linked = []
    for session in info.get("link_sessions") or []:
        for result in (session.get("results") or {}).get("item_add_results") or []:
            r = call("/item/public_token/exchange", {"public_token": result["public_token"]})
            name = (result.get("institution") or {}).get("name") or "Bank"
            with db.connect() as con:
                con.execute("INSERT OR REPLACE INTO items(item_id,access_token,institution,cursor) VALUES(?,?,?,'')",
                            (r["item_id"], r["access_token"], name))
            linked.append(name)
    return linked


def _account_type(a):
    t, sub = a.get("type"), a.get("subtype") or ""
    if t == "credit":
        return "credit"
    if t == "loan":
        return {"student": "student", "auto": "auto"}.get(sub, "loan")
    if t == "depository":
        return "checking" if sub == "checking" else "savings"
    return "investment"


def _sync_accounts(con, item):
    for a in call("/accounts/get", {"access_token": item["access_token"]})["accounts"]:
        con.execute(
            "INSERT INTO accounts(id,name,institution,type,balance_cents,item_id) VALUES(?,?,?,?,?,?) "
            "ON CONFLICT(id) DO UPDATE SET balance_cents=excluded.balance_cents",
            (a["account_id"], a["name"], item["institution"], _account_type(a),
             db.cents(a["balances"].get("current")), item["item_id"]))


def _save_transaction(con, t):
    name = t.get("merchant_name") or t.get("name") or "Unknown"
    category = categories.apply_rules(con, name, categories.from_plaid(t.get("personal_finance_category")))
    locked = 0
    # When a pending charge posts it gets a new id. Keep any category you chose while it was pending.
    old = con.execute("SELECT category FROM transactions WHERE id=? AND locked=1",
                      (t.get("pending_transaction_id"),)).fetchone()
    if old:
        category, locked = old["category"], 1
    con.execute(
        "INSERT INTO transactions(id,account_id,date,name,amount_cents,category,pending,locked) VALUES(?,?,?,?,?,?,?,?) "
        "ON CONFLICT(id) DO UPDATE SET date=excluded.date, name=excluded.name, amount_cents=excluded.amount_cents, "
        "pending=excluded.pending, category=CASE WHEN locked=1 THEN category ELSE excluded.category END",
        (t["transaction_id"], t["account_id"], t["date"], name, db.cents(t["amount"]), category,
         int(t["pending"]), locked))


def _sync_transactions(con, item):
    cursor, more = item["cursor"] or "", True
    while more:
        body = {"access_token": item["access_token"], "count": 500}
        if cursor:
            body["cursor"] = cursor
        try:
            page = call("/transactions/sync", body)
        except PlaidError as e:
            if e.code in UNAVAILABLE:
                return
            raise
        for t in page["added"] + page["modified"]:
            _save_transaction(con, t)
        for t in page["removed"]:
            con.execute("DELETE FROM transactions WHERE id=?", (t["transaction_id"],))
        cursor, more = page["next_cursor"], page["has_more"]
    con.execute("UPDATE items SET cursor=? WHERE item_id=?", (cursor, item["item_id"]))


def _sync_liabilities(con, item):
    try:
        debts = call("/liabilities/get", {"access_token": item["access_token"]})["liabilities"]
    except PlaidError as e:
        if e.code in UNAVAILABLE:
            return
        raise
    for kind in ("student", "credit"):
        for d in debts.get(kind) or []:
            apr = d.get("interest_rate_percentage")
            if kind == "credit" and d.get("aprs"):
                apr = next((x["apr_percentage"] for x in d["aprs"] if x["apr_type"] == "purchase_apr"),
                           d["aprs"][0]["apr_percentage"])
            payment = d.get("minimum_payment_amount")
            con.execute("UPDATE accounts SET apr=?, payment_cents=?, due_date=? WHERE id=?",
                        (apr, None if payment is None else db.cents(payment),
                         d.get("next_payment_due_date"), d.get("account_id")))


def sync_all():
    """Refresh every linked bank. One failing bank does not stop the others."""
    errors = []
    with db.connect() as con:
        for item in db.rows(con, "SELECT * FROM items"):
            try:
                _sync_accounts(con, item)
                _sync_transactions(con, item)
                _sync_liabilities(con, item)
                con.commit()
            except ValueError as e:
                con.rollback()
                errors.append("%s: %s" % (item["institution"], e))
    return {"errors": errors}
