"""The money math: monthly totals, net worth, car equity, loan payoff and goals. All values in cents."""
import datetime as dt
import math

from .categories import NOT_SPENDING
from .db import DEBT_TYPES, rows


def month_summary(con, month):
    """month is 'YYYY-MM'."""
    income, spent, by_category = 0, 0, {}
    for t in con.execute("SELECT amount_cents, category FROM transactions WHERE substr(date,1,7)=?", (month,)):
        amount, category = t["amount_cents"], t["category"]
        if category == "Income":
            income -= amount
        elif category not in NOT_SPENDING:
            spent += amount
            by_category[category] = by_category.get(category, 0) + amount
    budgets = {b["category"]: b["amount_cents"] for b in rows(con, "SELECT * FROM budgets")}
    names = sorted(set(by_category) | set(budgets), key=lambda c: -by_category.get(c, 0))
    return {"month": month, "income_cents": income, "spent_cents": spent, "left_cents": income - spent,
            "categories": [{"category": c, "spent_cents": by_category.get(c, 0), "budget_cents": budgets.get(c)}
                           for c in names]}


def latest_car_value(con, car_id):
    r = con.execute("SELECT value_cents FROM car_values WHERE car_id=? ORDER BY date DESC LIMIT 1", (car_id,)).fetchone()
    return r["value_cents"] if r else 0


def net_worth(con):
    assets = debts = 0
    for a in con.execute("SELECT type, balance_cents FROM accounts"):
        if a["type"] in DEBT_TYPES:
            debts += a["balance_cents"]
        else:
            assets += a["balance_cents"]
    assets += sum(latest_car_value(con, c["id"]) for c in rows(con, "SELECT id FROM cars"))
    return {"assets_cents": assets, "debts_cents": debts, "net_cents": assets - debts}


def cars(con):
    out = []
    for c in rows(con, "SELECT * FROM cars"):
        loan = con.execute("SELECT * FROM accounts WHERE id=?", (c["account_id"],)).fetchone()
        value, owed = latest_car_value(con, c["id"]), loan["balance_cents"] if loan else 0
        out.append(dict(c, value_cents=value, owed_cents=owed, equity_cents=value - owed,
                        history=rows(con, "SELECT date, value_cents FROM car_values WHERE car_id=? ORDER BY date", c["id"])))
    return out


def payoff(loans, extra_cents=0, method="avalanche"):
    """loans: [{balance_cents, apr, payment_cents}].

    Every loan gets its minimum. The extra, plus minimums freed by finished loans, goes to the highest
    rate (avalanche) or the smallest balance (snowball). Returns {months, interest_cents}, or None if the
    payments never clear the debt. Assumes fixed rates and monthly interest; lenders accrue daily, so
    treat results as estimates.
    """
    L = [{"bal": l["balance_cents"], "rate": (l.get("apr") or 0) / 1200, "min": l.get("payment_cents") or 0}
         for l in loans]
    budget = sum(l["min"] for l in L) + extra_cents
    months = interest = 0
    while any(l["bal"] > 0 for l in L):
        months += 1
        if months > 600:
            return None
        for l in L:
            if l["bal"] > 0:
                charge = math.floor(l["bal"] * l["rate"] + 0.5)
                l["bal"] += charge
                interest += charge
        pool = budget
        for l in L:
            paid = max(0, min(l["min"], l["bal"], pool))
            l["bal"] -= paid
            pool -= paid
        key = (lambda l: -l["rate"]) if method == "avalanche" else (lambda l: l["bal"])
        for l in sorted((l for l in L if l["bal"] > 0), key=key):
            paid = min(l["bal"], pool)
            l["bal"] -= paid
            pool -= paid
    return {"months": months, "interest_cents": interest}


def debt_plan(con, kind="student", extra_cents=0, method="avalanche", account=None):
    loans = rows(con, "SELECT * FROM accounts WHERE type=? AND balance_cents>0", kind)
    if account:
        loans = [l for l in loans if l["id"] == account]
    return {"loans": loans, "owed_cents": sum(l["balance_cents"] for l in loans),
            "minimum_only": payoff(loans, 0, method), "with_extra": payoff(loans, extra_cents, method)}


def goals(con, today=None):
    today = today or dt.date.today()
    out = []
    for g in rows(con, "SELECT * FROM goals ORDER BY target_date"):
        due = dt.date.fromisoformat(g["target_date"])
        left = max(0, g["target_cents"] - g["saved_cents"])
        months = max(1, (due.year - today.year) * 12 + due.month - today.month)
        out.append(dict(g, left_cents=left, overdue=bool(left and due < today),
                        monthly_needed_cents=0 if not left or due < today else math.ceil(left / months)))
    return out


def upcoming_bills(con, today=None):
    return rows(con, "SELECT id,name,payment_cents,due_date FROM accounts WHERE payment_cents>0 AND due_date>=? "
                "ORDER BY due_date", str(today or dt.date.today()))
