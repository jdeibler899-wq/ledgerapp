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
