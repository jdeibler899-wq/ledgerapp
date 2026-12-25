#!/usr/bin/env python3
"""Use the foundation without any screens.

  python3 cli.py keys                 save your Plaid keys
  python3 cli.py link [bank|loan]     link a bank, card or loan servicer
  python3 cli.py sync                 fetch new transactions and balances
  python3 cli.py import FILE.csv [--account ID] [--positive-is-spending]
  python3 cli.py summary [YYYY-MM]    where the money went
"""
import datetime as dt
import getpass
import sys
import time
import webbrowser

from budget import actions, db, finance, plaid_sync


def dollars(c):
    return "%s$%s" % ("-" if c < 0 else "", format(abs(c) / 100, ",.2f"))


def keys():
    s = db.load_settings()
    s["client_id"] = input("Plaid client ID: ").strip()
    s["secret"] = getpass.getpass("Plaid secret (hidden as you type): ").strip()
    s["env"] = "production" if input("Real banks? y/N: ").strip().lower() == "y" else "sandbox"
    db.save_settings(s)
    print("Saved on this computer.")


def link(kind="bank"):
    session = plaid_sync.start_link(kind)
    print("Opening Plaid's page. If nothing opens, visit:\n" + session["url"])
    webbrowser.open(session["url"])
    for _ in range(200):
        time.sleep(3)
        linked = plaid_sync.finish_link(session["link_token"])
        if linked:
            print("Linked " + ", ".join(linked) + ". Fetching history...")
            return sync()
    print("Nothing was linked. Run the command again when ready.")


def sync():
    errors = plaid_sync.sync_all()["errors"]
    print("\n".join(errors) or "Up to date.")


def import_csv(args):
    account = args[args.index("--account") + 1] if "--account" in args else "cash"
    with open(args[0], encoding="utf-8-sig") as f, db.connect() as con:
        out = actions.import_file(con, {"account_id": account, "text": f.read(),
                                        "positive_is_spending": "--positive-is-spending" in args})
    print("Added %d transactions." % out["added"])


def summary(month=None):
    with db.connect() as con:
        s = finance.month_summary(con, month or dt.date.today().strftime("%Y-%m"))
        worth = finance.net_worth(con)
    print("%s  income %s  spent %s  left %s" % (s["month"], dollars(s["income_cents"]), dollars(s["spent_cents"]),
                                                dollars(s["left_cents"])))
    for c in s["categories"]:
        limit = "  of " + dollars(c["budget_cents"]) if c["budget_cents"] else ""
        print("  %-18s %12s%s" % (c["category"], dollars(c["spent_cents"]), limit))
    print("Net worth " + dollars(worth["net_cents"]))


if __name__ == "__main__":
    args = sys.argv[1:]
    commands = {"keys": lambda a: keys(), "link": lambda a: link(*a[:1]), "sync": lambda a: sync(),
                "import": import_csv, "summary": lambda a: summary(*a[:1])}
    if not args or args[0] not in commands:
        sys.exit(__doc__)
    try:
        commands[args[0]](args[1:])
    except (ValueError, OSError, IndexError) as e:
        sys.exit("Error: %s" % e)
