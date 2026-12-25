"""CSV import for anything that cannot be linked."""
import csv
import datetime as dt
import hashlib
import io

from . import categories, db


def parse_date(text):
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y"):
        try:
            return str(dt.datetime.strptime(text.strip(), fmt).date())
        except ValueError:
            pass
    raise ValueError("Unrecognised date: %r" % text)


def import_csv(con, account_id, text, positive_is_spending=False):
    """Returns the number of new rows. Importing the same file twice adds nothing."""
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    cols = {(c or "").strip().lower(): c for c in reader.fieldnames or []}

    def find(*names):
        return next((cols[n] for n in names if n in cols), None)

    date_col = find("date", "transaction date", "posting date", "posted date")
    name_col = find("description", "name", "merchant", "payee", "memo")
    amount_col, debit, credit = find("amount"), find("debit"), find("credit")
    if not date_col or not name_col or not (amount_col or debit or credit):
        raise ValueError("The file needs Date, Description and Amount (or Debit/Credit) columns.")
    added, seen = 0, {}
    for row in reader:
        if not (row.get(date_col) or "").strip():
            continue
        date, name = parse_date(row[date_col]), (row.get(name_col) or "").strip()
        if amount_col:
            amount = db.cents(row[amount_col]) * (1 if positive_is_spending else -1)
        else:
            amount = abs(db.cents(row.get(debit))) - abs(db.cents(row.get(credit)))
        key = "%s|%s|%s|%d" % (account_id, date, name, amount)
        seen[key] = seen.get(key, 0) + 1  # two identical coffees on one day both count
        tid = "c" + hashlib.sha1(("%s|%d" % (key, seen[key])).encode()).hexdigest()[:20]
        category = categories.apply_rules(con, name, categories.guess(name, amount))
        added += con.execute("INSERT OR IGNORE INTO transactions(id,account_id,date,name,amount_cents,category) "
                             "VALUES(?,?,?,?,?,?)", (tid, account_id, date, name, amount, category)).rowcount
    return added
