# My Budget: foundation code

A private budget app: the website in `web/` (styled with the Ledger design system), and the data, bank linking and money math behind it.
Python 3.9 or newer, nothing to install.

| File | What it does |
|---|---|
| `budget/db.py` | SQLite storage. Money is whole cents. |
| `budget/plaid_sync.py` | Links banks, cards and loan servicers; syncs transactions, balances, rates and due dates |
| `budget/importer.py` | CSV import |
| `budget/categories.py` | Automatic categories and your own rules |
| `budget/finance.py` | Monthly spending, budgets, net worth, car equity, payoff plans, goals, upcoming bills |
| `budget/actions.py` | Every change, with input checks |
| `budget/auth.py` | Sign-in for the hosted website |
| `api.py` | JSON API, and serves your interface's files from `web/` |
| `web/` | The website. The IBM Plex Sans font in `web/fonts/` is under the Open Font License |
| `cli.py` | The same features from Terminal |

## Link your banks
1. Create an account at https://dashboard.plaid.com. The free Trial plan allows 10 bank logins.
2. `python3 cli.py keys`, then `python3 cli.py link bank` (or `link loan`). Plaid's own page handles the sign-in.
3. `python3 cli.py summary`

## Put it online
GitHub stores the code; it cannot run it (GitHub Pages only serves static files). `render.yaml` sets it up on
[Render](https://render.com): a $7/month instance plus a 1 GB disk at $0.25/month.

1. In Render: New > Blueprint, and pick this repository.
2. When asked, set `BUDGET_PASSWORD` (12+ characters, used nowhere else) and your Plaid keys.
3. Open the site and sign in with that password.

The app refuses to start online without a password. Sign-in lasts 12 hours. Ten wrong passwords lock sign-in
for 15 minutes. `Dockerfile` also works on other hosts: set `BUDGET_HOST` to the site's host name and give it
a persistent folder at `BUDGET_DATA`.

## API
Amounts in responses end in `_cents`. Amounts you send are dollars (`"12.50"`).
A positive transaction is money out, negative is money in.

GET `/api/summary?month=YYYY-MM`, `/api/networth`, `/api/accounts`, `/api/transactions?month=YYYY-MM`,
`/api/cars`, `/api/debts?type=student&extra=100&method=avalanche|snowball`, `/api/goals`, `/api/bills`,
`/api/categories`

When a password is set, sign in first; everything under `/api/` returns 401 until then.

POST (JSON body, header `X-Budget: 1`):

| Path | Body |
|---|---|
| `/api/login` | password; sets the session cookie |
| `/api/logout` | none |
| `/api/transaction` | date, name, amount, category, account_id? |
| `/api/categorize` | id, category, remember? |
| `/api/budget` | category, amount (0 removes) |
| `/api/goal` | id?, name, target, saved?, target_date |
| `/api/account` | id?, name, type, balance, institution?, apr?, payment?, due_date? |
| `/api/car` | id?, name, vin?, account_id?, value? |
| `/api/delete` | kind (transaction, goal, account, car), id |
| `/api/import` | text (CSV), account_id?, positive_is_spending? |
| `/api/link/start` | kind (bank or loan); returns url and link_token |
| `/api/link/finish` | link_token, once the person has signed in on that url |
| `/api/sync` | none |

`/api/debts` also takes `account=ID` for one loan.

A UI served from another port should proxy `/api` to this server; cross-origin calls are refused on purpose.

## Limits
- Car value is typed in (from Kelley Blue Book or Edmunds); there is no automatic lookup yet.
- Cash has to be entered by hand.
- Do not import a CSV for an account that is also linked, or its transactions count twice.
- The data folder holds bank access tokens (and any keys saved with `cli.py keys`) unencrypted. Never commit or share it.
  Online, whoever can get into your host account can read it, so turn on two-factor sign-in there and on GitHub.

## Tests
`python3 -m unittest`
