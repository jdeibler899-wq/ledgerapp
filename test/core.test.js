import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../docs/core.js";
import { claim, merge, refresh } from "../docs/simplefin.js";
import * as vault from "../docs/vault.js";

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
  assert.deepEqual(core.payoff([loan(120000, 0, 10000)]), { months: 12, interest_cents: 0 });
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
