# My Budget

A personal budget web app that installs on a phone or computer. It has no server of its own: bank data comes straight from
[SimpleFIN Bridge](https://beta-bridge.simplefin.org) to your browser and is saved only on that device,
encrypted with your passcode.

## Screens
**Home** is a board of panels: "Edit layout" moves, resizes and hides them, and the layout is saved with your data.
**Recurring** lists bills and subscriptions it finds in your purchases; click a row to correct or remove it, or add your own.
**Trends** graphs income and spending over a range you pick; tap a column or a category to look inside.
**Activity** is a table: sort by any column, filter by account or category, and tick rows to change many at once.

## Use it
1. Open the site and choose a passcode. A forgotten passcode cannot be recovered.
2. Accounts > Connect banks: paste a setup token from SimpleFIN ($15 a year).
3. Check each account's type, and type in loan rates, payments and due dates. SimpleFIN does not send them.
4. Install it: on iPhone, Share > Add to Home Screen. On a Mac, Safari's File > Add to Dock.

**Sorting:** tap a purchase's category to pick another from the list. With "Always for" ticked, that merchant sorts itself
from then on. Categories have their own page, with colors, monthly limits and extra words to match.

**Shared cards:** use "Half" or "Not mine" on its row, or tap the merchant and choose "Split". Their share stays visible but is
left out of your spending, limits and graphs.

**Payments:** a card payment is marked as a transfer on both sides, so it is not counted as spending. Connected
balances are the bank's own figures. Loans and cards you type in go down as payments show up, dated after the day
you entered the balance; interest is estimated from the rate. If someone else paid a card, tap "Someone else paid" on the
payment (or open the card on the Cards panel): it lowers what is owed without counting as your money.

**Reimbursements:** tap money that came in and choose "Reimburses a purchase". The purchase counts that much less spending and
that part is not income. Card and account balances stay as the bank has them.

**More than one device:** Accounts > Set up sync keeps them the same through a private repository named `ledger-data`
in your GitHub account. The data is compressed and encrypted with your passcode before upload, so use a long passcode.
Changes made on two devices are combined; if both changed the same thing, the device syncing last wins. On a new
device choose "Get data from GitHub" (access token and passcode). Backups still work without any of this.

On iPhone, use the installed app for your real data: it keeps storage separate from Safari.

## Code
The site is the files in the top folder, served by GitHub Pages from `main`. `core.js` is the money math, `simplefin.js` the bank
connection, `vault.js` encrypted storage, `app.js` the screens and `charts.js` the graphs. No build step, no packages.
Fonts: IBM Plex Sans (Open Font License).

Never commit bank data, backup files or SimpleFIN links. Every GitHub Pages site under one account shares one
web origin, so only publish other sites there if you trust their code.

`npm test` runs the checks (Node 20 or newer).
