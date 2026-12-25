"""Every change the app can make, with input checks. The API and command line both go through here."""
import datetime as dt
import os

from . import categories, db
from .importer import import_csv, parse_date


def _category(value):
    if value not in categories.CATEGORIES:
        raise ValueError("Unknown category: %r" % value)
    return value


def add_transaction(con, b):
    """For cash and anything else no bank reports."""
    con.execute("INSERT INTO transactions(id,account_id,date,name,amount_cents,category,locked) VALUES(?,?,?,?,?,?,1)",
                ("m" + os.urandom(8).hex(), b.get("account_id") or "cash", parse_date(b["date"]),
                 b["name"].strip(), db.cents(b["amount"]), _category(b["category"])))


def categorize(con, b):
    category = _category(b["category"])
    t = con.execute("SELECT name FROM transactions WHERE id=?", (b["id"],)).fetchone()
    if not t:
        raise ValueError("No such transaction")
    con.execute("UPDATE transactions SET category=?, locked=1 WHERE id=?", (category, b["id"]))
    if b.get("remember"):
        match = t["name"].lower()
        con.execute("INSERT OR REPLACE INTO rules VALUES(?,?)", (match, category))
        con.execute("UPDATE transactions SET category=? WHERE lower(name)=? AND locked=0", (category, match))


def set_budget(con, b):
    amount = db.cents(b.get("amount"))
    if amount > 0:
        con.execute("INSERT OR REPLACE INTO budgets VALUES(?,?)", (_category(b["category"]), amount))
    else:
        con.execute("DELETE FROM budgets WHERE category=?", (b["category"],))


def save_goal(con, b):
    values = (b["name"].strip(), db.cents(b["target"]), db.cents(b.get("saved")), parse_date(b["target_date"]))
    if b.get("id"):
        con.execute("UPDATE goals SET name=?,target_cents=?,saved_cents=?,target_date=? WHERE id=?",
                    values + (b["id"],))
    else:
        con.execute("INSERT INTO goals(name,target_cents,saved_cents,target_date) VALUES(?,?,?,?)", values)


def save_account(con, b):
    if b["type"] not in db.ACCOUNT_TYPES:
        raise ValueError("Unknown account type: %r" % b["type"])
    apr, payment = b.get("apr"), b.get("payment")
    account_id = b.get("id") or "a" + os.urandom(6).hex()
    con.execute(
        "INSERT INTO accounts(id,name,institution,type,balance_cents,apr,payment_cents,due_date) VALUES(?,?,?,?,?,?,?,?) "
        "ON CONFLICT(id) DO UPDATE SET name=excluded.name, institution=excluded.institution, type=excluded.type, "
        "balance_cents=excluded.balance_cents, apr=excluded.apr, payment_cents=excluded.payment_cents, "
        "due_date=excluded.due_date",
        (account_id, b["name"].strip(), (b.get("institution") or "").strip(), b["type"], db.cents(b["balance"]),
         None if apr in (None, "") else float(apr), None if payment in (None, "") else db.cents(payment),
         parse_date(b["due_date"]) if b.get("due_date") else None))
    return {"id": account_id}


def save_car(con, b):
    """Include 'value' to record what the car is worth today."""
    values = (b["name"].strip(), b.get("vin") or "", b.get("account_id") or None)
    car_id = b.get("id")
    if car_id:
        con.execute("UPDATE cars SET name=?, vin=?, account_id=? WHERE id=?", values + (car_id,))
    else:
        car_id = con.execute("INSERT INTO cars(name,vin,account_id) VALUES(?,?,?)", values).lastrowid
    if b.get("value"):
        con.execute("INSERT OR REPLACE INTO car_values VALUES(?,?,?)",
                    (car_id, str(dt.date.today()), db.cents(b["value"])))
    return {"id": car_id}


def delete(con, b):
    table = {"transaction": "transactions", "goal": "goals", "account": "accounts", "car": "cars"}[b["kind"]]
    con.execute("DELETE FROM %s WHERE id=?" % table, (b["id"],))
    if table == "cars":
        con.execute("DELETE FROM car_values WHERE car_id=?", (b["id"],))


def import_file(con, b):
    return {"added": import_csv(con, b.get("account_id") or "cash", b["text"], bool(b.get("positive_is_spending")))}


ACTIONS = {"transaction": add_transaction, "categorize": categorize, "budget": set_budget, "goal": save_goal,
           "account": save_account, "car": save_car, "delete": delete, "import": import_file}
