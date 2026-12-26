import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../core.js";
import { claim, merge, refresh } from "../simplefin.js";
import * as vault from "../vault.js";

test("money is exact", () => {
  assert.deepEqual(["$1,234.50", "(4.50)", "0.1", "2.675", "", "-05.50"].map(core.cents), [123450, -450, 10, 268, 0, -550]);
  for (const bad of ["abc", "1.2.3", "Infinity"]) assert.throws(() => core.cents(bad));
  assert.throws(() => core.parseDay("2026-02-30"));
});

test("import, summary and rules", () => {
  const d = core.emptyData();
  const csv = 'Date,Description,Amount\n12/01/2026,Coffee shop,-4.50\n12/01/2026,Coffee shop,-4.50\n12/02/2026,"Pay, Inc",1000\n';
  assert.equal(core.importCSV(d, "cash", csv, false), 3);
  assert.equal(core.importCSV(d, "cash", csv, false), 0);
  const s = core.summary(d, "2026-12");
  assert.deepEqual([s.income_cents, s.spent_cents, s.left_cents], [100000, 900, 99100]);
  core.actions.categorize(d, { id: d.transactions[0].id, category: "Entertainment", remember: true });
  assert.equal(d.transactions.filter(t => t.category === "Entertainment").length, 2);
});

test("payoff", () => {
  const loan = (balance_cents, apr, payment_cents) => ({ balance_cents, apr, payment_cents });
  const flat = core.payoff([loan(120000, 0, 10000)]);
  assert.deepEqual([flat.months, flat.interest_cents, flat.balances[0], flat.balances.at(-1), flat.balances.length], [12, 0, 120000, 0, 13]);
  assert.equal(core.payoff([loan(120000, 0, 10000)], 10000).months, 6);
  assert.equal(core.payoff([loan(100000, 24, 100)]), null);
});

const reply = (extra = []) => ({ errlist: [], connections: [{ conn_id: "c", name: "Bank" }], accounts: [
  { id: "1", conn_id: "c", name: "Everyday Checking", balance: "50.00", transactions: [{ id: "a", posted: 1798000000, amount: "-30.10", payee: "Grocery store" }, ...extra] },
  { id: "2", conn_id: "c", name: "Visa Card", balance: "-120.00", transactions: [{ id: "b", posted: 1798000000, amount: "120.00", description: "Payment thank you" }] }] });

test("bank data keeps your choices", () => {
  const d = core.emptyData();
  merge(d, reply());
  assert.deepEqual(d.accounts.map(a => [a.type, a.balance_cents]), [["checking", 5000], ["credit", 12000]]);
  assert.deepEqual(d.transactions.map(t => [t.amount_cents, t.category]), [[3010, "Groceries"], [-12000, "Transfer"]]);
  core.actions.categorize(d, { id: d.transactions[0].id, category: "Dining" });
  d.accounts[1].apr = 20;
  merge(d, reply());
  assert.equal(d.transactions.length, 2);
  assert.equal(d.transactions[0].category, "Dining");
  assert.equal(d.accounts[1].apr, 20);
  core.actions.delete(d, { kind: "transaction", id: d.transactions[0].id });
  merge(d, reply());
  assert.equal(d.transactions.length, 1);
});

test("refresh stays within SimpleFIN's windows and daily limit", async () => {
  const seen = [];
  globalThis.fetch = async (url, options) => {
    const u = new URL(url);
    seen.push([+u.searchParams.get("start-date"), +u.searchParams.get("end-date"), u.username, options.headers.Authorization]);
    return new Response(JSON.stringify(reply()));
  };
  const d = core.emptyData();
  d.simplefin = "https://user:secret@bridge.simplefin.org/simplefin";
  await refresh(d, Date.parse("2026-12-24T12:00:00Z"));
  assert.equal(seen.length, 5);
  assert.ok(seen.every(([from, to, user, auth]) => to - from <= 90 * 86400 && user === "" && auth.startsWith("Basic ")));
  await refresh(d, Date.parse("2026-12-24T14:00:00Z"));
  assert.equal(seen.length, 6);
  d.requests = Array(20).fill(Date.parse("2026-12-24T14:00:00Z"));
  await assert.rejects(refresh(d, Date.parse("2026-12-24T15:00:00Z")), /limit/);
});

test("only SimpleFIN addresses are contacted", async () => {
  await assert.rejects(claim(btoa("https://evil.example/claim")), /setup token/);
  await assert.rejects(claim(btoa("https://simplefin.org.evil.example/x")), /setup token/);
});

test("saved data is encrypted and needs the passcode", async () => {
  const keys = await vault.deriveKey("correct horse");
  const box = await vault.seal(keys, { simplefin: "https://u:p@bridge.simplefin.org" });
  assert.ok(!JSON.stringify(box).includes("simplefin.org"));
  assert.equal((await vault.open("correct horse", box)).data.simplefin, "https://u:p@bridge.simplefin.org");
  await assert.rejects(vault.open("wrong", box), /Wrong passcode/);
});

const spend = (d, name, amount, category = "Other") => { core.actions.transaction(d, { date: "2026-12-10", name, amount, category }); return d.transactions.at(-1); };

test("data saved by the first version still works", () => {
  const d = core.emptyData();
  delete d.categories; delete d.renamed; delete d.people;
  d.budgets = { Dining: 5000 };
  d.rules = { "sheetz #12 altoona": "Dining" };
  d.transactions = [{ id: "x", account_id: "cash", date: "2026-12-01", name: "Sheetz #12 Altoona", amount_cents: 500, category: "Dining", pending: false, locked: true }];
  const kept = structuredClone(d.transactions);
  core.upgrade(d);
  assert.deepEqual(d.transactions, kept);
  assert.equal(core.summary(d, "2026-12").spent_cents, 500);
  assert.equal(core.categorize(d, "SHEETZ #12 ALTOONA", 700), "Dining");
});

test("a merchant keeps the category you gave it", () => {
  const d = core.emptyData();
  core.actions.category(d, { name: "Gas", color: "#f2a600" });
  const [a, b, c] = [spend(d, "SHEETZ #0123 ALTOONA PA", 40), spend(d, "Sheetz 00456", 30), spend(d, "Sheetz", 20)];
  b.locked = c.locked = false;
  assert.deepEqual([core.merchantKey(a.name), core.merchantKey("SQ *Joe's Cafe 991"), core.merchantKey("7-Eleven 123")], ["sheetz", "joe s cafe", "7 eleven"]);
  assert.equal(core.actions.categorize(d, { id: a.id, category: "Gas", remember: true }).changed, 2);
  assert.deepEqual([b.category, c.category], ["Gas", "Gas"]);
  assert.equal(core.categorize(d, "SHEETZ 999 STATE COLLEGE", 100), "Gas");
  assert.equal(core.categorize(d, "Cheetzburger", 100), "Other");
});

test("categories can be renamed and removed everywhere", () => {
  const d = core.emptyData();
  const t = spend(d, "Coffee shop", 4, "Dining");
  core.actions.budget(d, { category: "Dining", amount: 100 });
  core.actions.category(d, { old: "Dining", name: "Eating out", words: "diner" });
  assert.deepEqual([t.category, d.budgets["Eating out"], d.budgets.Dining], ["Eating out", 10000, undefined]);
  assert.equal(core.categorize(d, "Starbucks", 500), "Eating out");
  assert.equal(core.categorize(d, "Blue Diner", 500), "Eating out");
  core.actions.removeCategory(d, { name: "Eating out" });
  assert.deepEqual([t.category, core.categorize(d, "Starbucks", 500)], ["Other", "Other"]);
  assert.throws(() => core.actions.category(d, { name: "travel" }), /already/);
  assert.throws(() => core.actions.removeCategory(d, { name: "Income" }));
});

test("other people's shares never count as yours", () => {
  const d = core.emptyData();
  const a = spend(d, "Dinner", 100, "Dining"), b = spend(d, "Warehouse", 90, "Groceries");
  core.actions.owner(d, { id: a.id, who: "Alex" });
  core.actions.split(d, { id: b.id, parts: [{ amount: "30", who: "Alex" }, { amount: "10", category: "Shopping" }] });
  const s = core.summary(d, "2026-12");
  assert.equal(s.spent_cents, 6000);
  assert.deepEqual(s.others, { Alex: 13000 });
  assert.deepEqual(Object.fromEntries(s.categories.map(c => [c.category, c.spent_cents])), { Groceries: 5000, Shopping: 1000 });
  assert.equal(core.mineCents(b), 6000);
  assert.throws(() => core.actions.split(d, { id: b.id, parts: [{ amount: "91", who: "Alex" }] }), /more than/);
  core.actions.owner(d, { id: a.id, who: null });
  assert.equal(core.summary(d, "2026-12").spent_cents, 16000);
});

test("edits made while a charge was pending move to the posted charge", async () => {
  const now = Date.parse("2026-12-24T12:00:00Z"), at = now / 1000 - 3 * 86400;
  const bankReply = t => ({ accounts: [{ id: "2", conn_id: "c", name: "Visa Card", balance: "-10", transactions: [t] }] });
  let current = { id: "pending-1", transacted_at: at, amount: "-25.00", payee: "Sheetz", pending: true };
  globalThis.fetch = async () => new Response(JSON.stringify(bankReply(current)));
  const d = core.emptyData();
  d.simplefin = "https://u:p@bridge.simplefin.org/simplefin";
  await refresh(d, now);
  core.actions.owner(d, { id: d.transactions[0].id, who: "Alex" });
  current = { id: "posted-9", posted: at + 86400, amount: "-25.00", payee: "Sheetz 00456" };
  await refresh(d, now + 7200e3);
  assert.equal(d.transactions.length, 1);
  assert.equal(d.transactions[0].other, "Alex");
});

const acct = (d, extra) => core.actions.account(d, { name: "A", type: "checking", balance: "0", ...extra }).id;
const row = (d, id, account_id, date, name, amount_cents, category = "Other") => { d.transactions.push({ id, account_id, date, name, amount_cents, category, pending: false, locked: false }); return d.transactions.at(-1); };

test("a card payment is a transfer on both sides", () => {
  const d = core.emptyData();
  const chk = acct(d, {}), card = acct(d, { name: "Amex Gold", type: "credit" });
  const out = row(d, "o", chk, "2026-12-01", "AMERICAN EXPRESS ACH PMT", 25000), back = row(d, "i", card, "2026-12-03", "AUTOPAY PAYMENT - THANK YOU", -25000, "Transfer");
  const early = row(d, "e", chk, "2026-12-20", "AMEX EPAYMENT", 9900);
  const shop = row(d, "s", chk, "2026-12-02", "Grocery store", 25000, "Groceries");
  const truck = row(d, "t", chk, "2026-12-05", "CAPITAL ONE AUTO PAYMENT", 40000);
  core.matchPayments(d);
  core.matchPayments(d);
  assert.deepEqual([out.category, back.category, early.category, shop.category, truck.category], ["Transfer", "Transfer", "Transfer", "Groceries", "Other"]);
  assert.deepEqual([out.pair, back.pair, shop.pair], ["i", "o", undefined]);
  assert.equal(core.summary(d, "2026-12").spent_cents, 65000);
});

test("typed-in balances move with payments, connected ones never twice", () => {
  const d = core.emptyData();
  const chk = acct(d, { balance: "1000" });
  const sub = acct(d, { name: "Sub", type: "student", balance: "3000", payment: "100", apr: 0 });
  const unsub = acct(d, { name: "Unsub", type: "student", balance: "9000", payment: "300", apr: 0 });
  const truck = acct(d, { name: "Truck", type: "auto", balance: "20000", apr: "6.875", match: "ford credit" });
  d.accounts.forEach(a => (a.as_of = "2026-12-01"));
  row(d, "p1", chk, "2026-12-10", "NELNET STUDENT LN", 40000, "Student loans");
  row(d, "p2", chk, "2026-12-11", "FORD CREDIT 123", 50000, "Other");
  row(d, "old", chk, "2026-11-10", "NELNET STUDENT LN", 40000, "Student loans");
  const now = () => Object.fromEntries(core.accounts(d).map(a => [a.id, a.balance_cents]));
  assert.deepEqual([now()[sub], now()[unsub], now()[chk]], [290000, 870000, 10000]);
  assert.equal(now()[truck], 2000000 + Math.round(2000000 * 6.875 / 36500 * 10) - 50000);
  // Saving the form without touching the balance keeps the history.
  core.actions.account(d, { id: sub, name: "Sub", type: "student", balance: "2900", payment: "100", apr: 0 });
  assert.equal(now()[sub], 290000);
  // A connected loan of the same kind takes the category away from typed-in ones, and is never subtracted.
  d.accounts.push({ id: "sf|x", name: "Servicer", type: "student", balance_cents: 500000, linked: true });
  assert.deepEqual([now()["sf|x"], now()[sub], now()[unsub]], [500000, 300000, 900000]);
});

test("a truck loan can be typed in with the truck", () => {
  const d = core.emptyData();
  d.accounts.push({ id: "sf|y", name: "Truck", type: "checking", balance_cents: -100, linked: true });
  core.actions.car(d, { name: "F-150", value: "30000", account_id: "new", loan: { balance: "25000", apr: "6.875", payment: "500" } });
  assert.deepEqual([core.cars(d)[0].equity_cents, d.accounts[1].type, d.accounts[1].name], [500000, "auto", "F-150 loan"]);
  core.actions.car(d, { name: "Old", account_id: "sf|y" });
  assert.deepEqual([d.accounts[0].type, d.accounts[0].balance_cents], ["auto", 100]);
});

test("a card someone else paid is neither yours nor expected from your accounts", () => {
  const d = core.emptyData();
  const chk = acct(d, {}), card = acct(d, { name: "Visa", type: "credit", balance: "500" });
  const out = row(d, "o", chk, "2026-12-01", "Payment to Dana", 10000), back = row(d, "i", card, "2026-12-02", "PAYMENT THANK YOU", -10000, "Transfer");
  core.matchPayments(d);
  assert.equal(back.pair, "o");
  core.actions.paidByOther(d, { id: "i", on: true });
  core.matchPayments(d);
  assert.deepEqual([back.pair, out.pair, back.byOther, back.category], [undefined, undefined, true, "Transfer"]);
  const s = core.summary(d, "2026-12");
  assert.deepEqual([s.income_cents, s.spent_cents], [0, 10000]);  // the payment from checking is yours again
  core.actions.paidByOther(d, { id: "i", on: false });
  assert.equal(back.pair, "o");
  core.actions.otherPaid(d, { account: card, amount: "200", date: core.today() });
  assert.equal(core.accounts(d).find(a => a.id === card).balance_cents, 30000);
  d.accounts[1].linked = true;
  assert.throws(() => core.actions.otherPaid(d, { account: card, amount: "1", date: core.today() }), /Connected/);
});

test("recurring bills are found, corrected and removed", () => {
  const d = core.emptyData();
  const add = (date, name, amount, category = "Subscriptions") => row(d, date + name, "cash", date, name, amount, category);
  for (const m of ["09", "10", "11", "12"]) add(`2026-${m}-03`, "NETFLIX.COM 8812", m === "12" ? 1799 : 1549);
  for (const [day, amount] of [["12-01", 3000], ["12-06", 9000], ["12-15", 4100], ["12-19", 1200]]) add("2026-" + day, "Grocery store", amount, "Groceries");
  for (const m of ["03", "04", "05"]) add(`2026-${m}-10`, "Old gym", 2000);
  let list = core.recurring(d, "2026-12-20");
  assert.deepEqual(list.map(r => [r.match, r.every, r.cents, r.next, r.change]), [["netflix com", "month", 1799, "2027-01-03", 250]]);
  core.actions.recurring(d, { name: "Netflix", match: "netflix com", amount: "17.99", every: "month", next: "2027-01-05" });
  core.actions.recurring(d, { name: "Car insurance", amount: "600", every: "quarter", next: "2026-12-30" });
  list = core.recurring(d, "2026-12-20");
  assert.deepEqual(list.map(r => [r.name, r.next, r.monthly_cents]), [["Car insurance", "2026-12-30", 20000], ["Netflix", "2027-01-05", 1799]]);
  core.actions.stopRecurring(d, { match: "netflix com" });
  assert.equal(core.recurring(d, "2026-12-20").length, 1);
  assert.equal(core.step("2026-01-31", "month"), "2026-02-28");
});

test("trends add up your share over a range", () => {
  const d = core.emptyData();
  row(d, "a", "cash", "2026-11-05", "Shop", 1000, "Shopping");
  row(d, "b", "cash", "2026-12-07", "Shop 22", 3000, "Shopping");
  row(d, "c", "cash", "2026-12-08", "Pay", -9000, "Income");
  row(d, "e", "cash", "2026-12-09", "Theirs", 500, "Dining").other = "x";
  const m = core.trends(d, "2026-11-01", "2026-12-31", "month");
  assert.deepEqual(m.buckets.map(b => [b.start, b.spent, b.income]), [["2026-11-01", 1000, 0], ["2026-12-01", 3000, 9000]]);
  assert.deepEqual([m.spent, m.categories, m.merchants[0].cents, m.merchants[0].count], [4000, { Shopping: 4000 }, 4000, 2]);
  assert.equal(core.trends(d, "2026-12-01", "2026-12-13", "week").buckets.length, 2);
});

test("reimbursements lower spending, not balances", () => {
  const d = core.emptyData();
  core.actions.account(d, { id: "c", name: "Card", type: "credit", balance: "500" });
  const add = (account_id, date, name, amount, category) => { core.actions.transaction(d, { account_id, date, name, amount, category }); return d.transactions.at(-1); };
  const dinner = add("c", "2026-11-28", "Dinner", "90", "Dining"), tickets = add("c", "2026-11-29", "Tickets", "40", "Entertainment");
  const pay = add("cash", "2026-12-02", "Zelle", "-100", "Income");
  const owed = () => core.accounts(d).find(a => a.id === "c").balance_cents, before = owed();

  core.actions.reimburse(d, { id: pay.id, tx: dinner.id });
  core.actions.reimburse(d, { id: pay.id, tx: tickets.id });  // only $10 of the deposit is left
  assert.equal(core.summary(d, "2026-11").spent_cents, 3000);
  assert.equal(core.summary(d, "2026-12").income_cents, 0);
  assert.equal(core.trends(d, "2026-11-01", "2026-12-31", "month").spent, 3000);
  assert.equal(owed(), before);
  assert.throws(() => core.actions.reimburse(d, { id: pay.id, tx: tickets.id }), /Nothing left/);
  assert.throws(() => core.actions.reimburse(d, { id: dinner.id, tx: tickets.id }), /money in/);

  core.actions.unreimburse(d, { id: pay.id, tx: dinner.id });
  assert.equal(core.summary(d, "2026-11").spent_cents, 12000);
  assert.equal(core.summary(d, "2026-12").income_cents, 9000);
  core.actions.delete(d, { kind: "transaction", id: tickets.id });  // a link to nothing counts for nothing
  assert.equal(core.summary(d, "2026-12").income_cents, 10000);
});

test("a partial payback of a split purchase comes out of your share only", () => {
  const d = core.emptyData();
  core.actions.transaction(d, { date: "2026-12-01", name: "Store", amount: "100", category: "Shopping" });
  core.actions.transaction(d, { date: "2026-12-03", name: "Venmo", amount: "-500", category: "Transfer" });
  const [buy, pay] = d.transactions;
  core.actions.split(d, { id: buy.id, parts: [{ amount: "40", who: "Alex" }] });
  core.actions.reimburse(d, { id: pay.id, tx: buy.id });
  assert.deepEqual(pay.reimburses, [{ tx: buy.id, amount: 6000 }]);
  assert.equal(core.summary(d, "2026-12").spent_cents, 0);
  assert.equal(core.summary(d, "2026-12").others.Alex, 4000);
});

test("a card credit can pay back a purchase, a card payment cannot", () => {
  const d = core.emptyData();
  core.actions.account(d, { id: "c", name: "Card", type: "credit", balance: "500" });
  const add = (name, amount, category) => { core.actions.transaction(d, { account_id: "c", date: "2026-12-05", name, amount, category }); return d.transactions.at(-1); };
  const dinner = add("Dinner", "90", "Dining"), credit = add("Resy credit", "-50", "Other"), paid = add("Payment thank you", "-200", "Transfer");
  assert.equal(core.canRepay(d, paid), false);
  assert.equal(core.canRepay(d, { ...credit, category: "Transfer" }), true);
  assert.equal(core.canRepay(d, { ...credit, pair: "bank side" }), false);
  core.actions.reimburse(d, { id: credit.id, tx: dinner.id });
  const s = core.summary(d, "2026-12");
  assert.equal(s.spent_cents, 4000);  // counted once, not twice
  assert.equal(s.income_cents, 0);
  assert.equal(s.categories.find(c => c.category === "Dining").spent_cents, 4000);
});
