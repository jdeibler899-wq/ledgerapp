import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../core.js";
import * as vault from "../vault.js";
import { merge, round, shared, connect } from "../sync.js";

const copy = d => structuredClone(d);
function start() {
  const d = core.emptyData();
  d.accounts.push({ id: "a", name: "Checking", type: "checking", balance_cents: 100 });
  d.transactions.push({ id: "t1", name: "Sheetz", category: "Other", amount_cents: 500 }, { id: "t2", name: "Rent", category: "Housing", amount_cents: 900 });
  d.goals.push({ id: "g", name: "Trip", saved_cents: 1 });
  return d;
}

test("changes made on both devices are kept", () => {
  const base = start(), mac = copy(base), phone = copy(base);
  mac.transactions[0].category = "Transportation";
  mac.rules.sheetz = "Transportation";
  core.actions.delete(mac, { kind: "transaction", id: "t2" });
  phone.transactions[0].other = "x";
  phone.goals = [];
  phone.transactions.push({ id: "t3", name: "Lunch" });
  phone.budgets.Dining = 100;
  const out = merge(base, mac, phone);
  assert.deepEqual(out.transactions.map(t => [t.id, t.category, t.other]), [["t1", "Transportation", "x"], ["t3", undefined, undefined]]);
  assert.deepEqual([out.goals, out.rules.sheetz, out.budgets.Dining, out.removed], [[], "Transportation", 100, ["t2"]]);
  // taking something back travels too
  const later = copy(out);
  delete later.transactions[0].other;
  delete later.budgets.Dining;
  later.notRecurring = ["gym"];
  assert.deepEqual([merge(out, later, out).transactions[0].other, merge(out, out, later).budgets, merge(out, out, later).notRecurring], [undefined, {}, ["gym"]]);
});

test("two devices that each add a category settle on one order", () => {
  const add = (d, name) => core.actions.category(d, { name, color: "", words: "" });
  const base = start(), mac = copy(base), phone = copy(base);
  add(mac, "Pets");
  add(phone, "Gifts");
  const uploaded = merge(base, phone, mac);          // the phone saves second
  const onMac = merge(mac, mac, uploaded);
  assert.deepEqual(shared(onMac), shared(uploaded));  // nothing to upload again
  const names = uploaded.categories.map(c => c.name);
  assert.ok(names.includes("Pets") && names.includes("Gifts"));
  assert.deepEqual(names.slice(-2), base.categories.slice(-2).map(c => c.name));
});

test("two devices stay in step through the synced file", async () => {
  let file = null, version = 0, clash = false;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    const reply = (status, body) => ({ status, ok: status < 300, headers: { get: () => `"v${version}"` }, json: async () => body, text: async () => "" });
    if (url.endsWith("/user")) return reply(200, { login: "me" });
    if (url.endsWith("/repos/me/ledger-data")) return reply(200, { private: true });
    assert.ok(url.endsWith("/repos/me/ledger-data/contents/budget.json"));
    if (o.method === "PUT") {
      const body = JSON.parse(o.body);
      if (clash || (file && body.sha !== "s" + version)) { clash = false; return reply(409, {}); }
      file = body.content;
      version++;
      return reply(200, {});
    }
    if (!file) return reply(404, {});
    if (o.headers["If-None-Match"] === `"v${version}"`) return reply(304);
    return reply(200, { sha: "s" + version, content: file });
  };
  const cfg = await connect("tok-secret"), keys = await vault.deriveKey("long passcode");
  const make = data => {
    const d = { data };
    d.state = { cfg, keys, base: null, seen: null, data: () => d.data };
    d.sync = () => round(d.state, next => { d.data = next; });
    return d;
  };
  const mac = make({ ...start(), sync: cfg }), phone = make({ ...core.emptyData(), sync: cfg });
  await mac.sync();
  assert.equal(version, 1);
  const stored = atob(file);
  assert.ok(!stored.includes("Sheetz") && !stored.includes("tok-secret"), "nothing readable, no token");
  await phone.sync();
  assert.deepEqual(phone.data.transactions.map(t => t.id), ["t1", "t2"]);
  await mac.sync();
  const settled = version;
  await mac.sync(); await phone.sync();
  assert.equal(version, settled, "nothing is uploaded when nothing changed");
  phone.data.transactions[0].category = "Dining";
  mac.data.goals[0].saved_cents = 50;
  await phone.sync();
  clash = true;  // another save lands first
  await mac.sync();
  await phone.sync();
  for (const d of [mac, phone]) assert.deepEqual([d.data.transactions[0].category, d.data.goals[0].saved_cents, d.data.sync.token], ["Dining", 50, "tok-secret"]);
  assert.deepEqual(shared(mac.data).goals, shared(phone.data).goals);
  const other = await vault.deriveKey("another");
  await assert.rejects(round({ cfg, keys: other, base: null, seen: null, data: () => mac.data }, () => {}), /another passcode/);
  globalThis.fetch = real;
});
