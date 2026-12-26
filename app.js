import * as core from "./core.js";
import * as bank from "./simplefin.js";
import * as vault from "./vault.js";
import * as cloud from "./sync.js";
import { columns, esc, goalRing, lines, meter, monthBars, spark, usd } from "./charts.js";
import { sample } from "./sample.js";

let S = null;
let data = null, keys = null, demo = false;  // the decrypted data lives only in memory
let view = "Home";
const ui = { month: null, q: "", cat: "", extra: 100, method: "avalanche", carExtra: 100,
  view: "All", acct: "", sort: "date", dir: -1, sel: new Set(), boardCat: "", boardExtra: 100, arrange: false,
  range: "6m", from: "", to: "", unit: "", trendCat: "", bucket: "", open: new Set() };
const $ = s => document.querySelector(s);
const dollars = c => (c === null || c === undefined ? "" : (c / 100).toFixed(2));
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
const day = s => new Date(s + "T12:00:00");
const today = core.today;
const fmtDay = (s, o = { month: "short", day: "numeric", year: "numeric" }) => day(s).toLocaleDateString("en-US", o);
const monthName = (m, o = { month: "long", year: "numeric" }) => day(m + "-01").toLocaleDateString("en-US", o);
const DEBT = core.DEBT;
const TYPES = { checking: "Checking", savings: "Savings", cash: "Cash", investment: "Investment", credit: "Credit card", auto: "Car loan", student: "Student loan", loan: "Other loan" };
const colorOf = name => data.categories.find(c => c.name === name)?.color || core.SWATCHES[8];

function toast(msg, undo) {
  const t = $("#toast");
  t.textContent = msg;
  if (undo) {
    const button = Object.assign(document.createElement("button"), { textContent: "Undo", onclick: () => { t.className = ""; undo(); } });
    t.append(button);
  }
  t.className = undo ? "on act" : "on";
  clearTimeout(t.timer);
  t.timer = setTimeout(() => (t.className = ""), undo ? 8000 : 4500);
}
// Does it at once and offers Undo, so nothing needs a second pop-up to confirm.
async function undoable(message, change) {
  const before = structuredClone(data), mine = keys;
  try { change(); await save(); }
  catch (e) { data = before; await load(); return toast(e.message || "Something went wrong"); }
  await load();
  const after = data;
  toast(message, async () => {
    if (data !== after || keys !== mine) return;  // locked or replaced since
    data = before;
    await save();
    await load();
  });
}

class Shown extends Error {}  // already explained to the person on screen
window.addEventListener("unhandledrejection", e => { if (e.reason instanceof Shown) e.preventDefault(); });

const save = async () => {
  if (demo) return;
  await vault.saveBox(await vault.seal(keys, data));
  syncSoon();
};

/* ---------- sync between devices ---------- */
let device = null, syncing = null, soon = null, refreshing = false;
const syncState = { at: 0, error: "" };
const syncSoon = (wait = 2000) => { clearTimeout(soon); if (data?.sync) soon = setTimeout(syncNow, wait); };
// Not while a form or menu is open, or bank data is arriving: their changes go in first.
const inUse = () => $("#dlg").open || $("#pop").open || refreshing || ["INPUT", "SELECT"].includes(document.activeElement?.tagName) && !["checkbox", "range"].includes(document.activeElement.type);
function syncNow() {
  if (syncing) return syncing;
  if (!data?.sync || demo) return Promise.resolve();
  if (inUse()) { syncSoon(5000); return Promise.resolve(); }
  const mine = keys, before = syncState.error;
  syncing = (async () => {
    try {
      if (!device) {
        const box = await vault.loadBox("base");
        device = { base: box ? await vault.openWithKey(mine, box).catch(() => null) : null, seen: null };
      }
      const run = device;
      Object.assign(run, { cfg: data.sync, keys: mine, data: () => (keys === mine && data?.sync ? data : null) });
      await cloud.round(run, async next => {
        if (inUse()) throw new Later();
        data = next;
        core.upgrade(data);
        await vault.saveBox(await vault.seal(mine, data));
        await load();
      });
      if (keys !== mine || !data?.sync) return;
      if (run.base) await vault.saveBox(await vault.seal(mine, run.base, { zip: true }), "base");
      Object.assign(syncState, { at: Date.now(), error: "" });
    } catch (e) {
      if (e instanceof Later) return syncSoon(5000);
      syncState.error = e.message || "Sync failed";
    } finally {
      syncing = null;
      if (view === "Accounts" && S && !inUse() && (before !== syncState.error || !syncState.error)) render();
    }
  })();
  return syncing;
}
class Later extends Error {}
// Turns sync on. A passcode is needed only if the synced data was locked on another device.
async function joinSync(token, passcode, fresh) {
  const cfg = await cloud.connect(token.trim());
  const got = await cloud.pull(cfg);
  if (fresh && !got) throw new Error("Nothing is synced yet. Turn on sync on your other device first.");
  let theirs = null;
  if (got) {
    if (keys) theirs = await vault.openWithKey(keys, got.box).catch(() => null);
    if (!theirs) {
      if (!passcode) throw new NeedsPasscode("Enter the passcode of the device that already syncs.");
      ({ keys, data: theirs } = await vault.open(passcode, got.box));
    }
    core.upgrade(theirs);
  }
  data = fresh ? theirs : data;
  data.sync = cfg;
  demo = false;
  device = null;
  await vault.eraseBox("base");
  await vault.saveBox(await vault.seal(keys, data));
}
class NeedsPasscode extends Error {}
function syncDialog(fresh) {
  const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  const first = fresh ? "" : `<ol><li>${link("https://github.com/new?name=ledger-data&visibility=private", "Create the ledger-data repository")}. Keep it private.</li>
    <li>${link("https://github.com/settings/personal-access-tokens/new?name=My+Budget+sync&expires_in=none&contents=write", "Create an access token")}. Under Repository access, choose Only select repositories, then ledger-data.</li></ol>`;
  const passcode = `<label class="f" id="syncpass" ${fresh ? "" : "hidden"}>Passcode<input name="passcode" type="password" autocomplete="current-password" ${fresh ? "required" : ""}></label>`;
  dialog(fresh ? "Get data from GitHub" : "Set up sync", `${first}<label class="f">Access token<input name="token" type="password" required autocomplete="off" spellcheck="false" ${fresh ? 'data-tip="On your other device, open Accounts and press Copy access token"' : ""}></label>${passcode}`,
    async f => {
      try { await joinSync(f.token, f.passcode, fresh); }
      catch (e) {
        if (e instanceof NeedsPasscode) { $("#syncpass").hidden = false; $("#syncpass input").focus(); }
        throw e;
      }
      setTimeout(syncNow);
    }, { save: fresh ? "Get my data" : "Turn on sync" });
}
addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncNow(); else if (soon) syncNow(); });
addEventListener("online", syncNow);
setInterval(() => { if (document.visibilityState === "visible") syncNow(); }, 45000);

async function post(name, body = {}) {
  const before = structuredClone(data);
  try {
    const out = core.actions[name](data, body) || {};
    await save();
    return out;
  } catch (e) {
    data = before;
    toast(e.message || "Something went wrong");
    throw new Shown(e.message);
  }
}

/* ---------- passcode ---------- */
const gate = html => {
  S = null;
  hideTip();
  $("#pop").close();
  $("#rail").hidden = true;
  $("#dlg").close();
  $("#toast").className = "";
  $("#view").innerHTML = `<div class="card login"><h1>My Budget</h1>${html}</div>`;
};
async function start() {
  clearTimeout(soon);
  device = null;
  Object.assign(syncState, { at: 0, error: "" });
  data = keys = null;
  demo = false;
  Object.assign(ui, { sel: new Set(), arrange: false, q: "", cat: "", acct: "", view: "All", boardCat: "", trendCat: "", bucket: "" });
  ui.open.clear();
  if (await vault.loadBox()) {
    gate(`<form data-form="unlock"><label class="f">Passcode<input name="passcode" type="password" required autocomplete="current-password"></label><div class="actions"><button type="button" data-act="erase">Erase and start over</button><button class="primary">Unlock</button></div></form>`);
  } else {
    gate(`<div class="bring"><p>Already use this on another device?</p><span><button data-act="getSync">Get data from GitHub</button> <button data-act="restore" data-tip="On that device, open Accounts and press Save backup">Restore backup</button></span></div>
      <p class="sub">A forgotten passcode cannot be recovered.</p>
      <form data-form="create"><label class="f">New passcode<input name="passcode" type="password" required minlength="8" autocomplete="new-password" title="8 or more characters"></label><label class="f">Repeat passcode<input name="again" type="password" required autocomplete="new-password"></label><div class="actions"><button class="primary">Create passcode</button></div></form>
      <div class="actions"><button data-act="demo">View sample data</button></div>`);
  }
}
const forms = {
  async create(f) {
    if (f.passcode !== f.again) return toast("The two passcodes do not match.");
    keys = await vault.deriveKey(f.passcode);
    data = core.emptyData();
    await save();
    await load();
  },
  async unlock(f) {
    let opened;
    try { opened = await vault.open(f.passcode, await vault.loadBox()); }
    catch (e) { return toast(e.message); }
    ({ keys, data } = opened);
    core.upgrade(data);
    await load();
    await syncNow();  // the other device's changes come first
    // Fetch fresh bank data when the app is opened, at most once an hour.
    if (data.simplefin && Date.now() - (data.lastSync || 0) > 3600e3) await actions.sync();
  },
};


async function load() {
  core.upgrade(data);
  core.matchPayments(data);
  S = {
    accounts: core.accounts(data).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)),
    transactions: [...data.transactions].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)),
    ...core.reimbursements(data),
    recurring: core.recurring(data), cars: core.cars(data), goals: core.goals(data), bills: core.bills(data), categories: core.categoryNames(data), worth: core.netWorth(data),
  };
  S.transactions.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  if ($("#rail").hidden) readURL();  // just opened
  $("#rail").hidden = false;
  render();
}

const FILTERS = { Home: ["month", "boardCat"], Activity: ["month", "view", "acct", "cat", "q", "sort", "dir"], Categories: ["month"], Trends: ["range", "from", "to", "unit", "trendCat", "bucket"], Car: ["carExtra"], Loans: ["extra", "method"] };
const DEFAULTS = { ...ui };
const URL_NAMES = { view: "tab" };
function writeURL() {
  const params = new URLSearchParams();
  for (const key of FILTERS[view] || []) if (ui[key] !== DEFAULTS[key] && ui[key] !== "" && ui[key] !== null) params.set(URL_NAMES[key] || key, ui[key]);
  const hash = "#" + view + (String(params) ? "?" + params : "");
  if (hash === location.hash) return;
  // A new screen can be gone back from; a changed filter replaces the entry.
  history[location.hash && !location.hash.startsWith("#" + view) ? "pushState" : "replaceState"](null, "", hash);
}
function readURL() {
  const [name, query] = location.hash.slice(1).split("?");
  view = NAV.includes(name) ? name : "Home";
  const params = new URLSearchParams(query);
  for (const key of FILTERS[view] || []) {
    const value = params.get(URL_NAMES[key] || key);
    ui[key] = value === null ? DEFAULTS[key] : typeof DEFAULTS[key] === "number" ? Number(value) || 0 : value;
  }
}
// Drops filters that no longer match anything, such as a deleted category or a mistyped address.
function clean() {
  const months = allMonths();
  if (!months.includes(ui.month)) ui.month = months[0];
  if (!S.categories.includes(ui.cat)) ui.cat = "";
  if (ui.acct && ui.acct !== "cash" && !S.accounts.some(a => a.id === ui.acct)) ui.acct = "";
  if (!["All", "Spending", "Shared", "Transfers and income"].includes(ui.view)) ui.view = "All";
  if (!["date", "name", "account", "category", "amount"].includes(ui.sort)) ui.sort = "date";
  if (!["3m", "6m", "1y", "all", "custom"].includes(ui.range)) ui.range = "6m";
  if (!["", "week", "month"].includes(ui.unit)) ui.unit = "";
  for (const key of ["from", "to"]) if (!/^\d{4}-\d\d-\d\d$/.test(ui[key])) ui[key] = "";
}
window.addEventListener("popstate", () => { if (S) { readURL(); $("#pop").close(); render(); } });

/* ---------- shared ---------- */
const allMonths = () => [...new Set([today().slice(0, 7), ...S.transactions.map(t => t.date.slice(0, 7))])].sort().reverse();
const prevMonth = m => core.isoDay(new Date(+m.slice(0, 4), +m.slice(5) - 2, 1, 12)).slice(0, 7);
function payoffDate(months) {
  const d = day(today());
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}
const head = (title, right = "") => `<div class="head"><h1>${title}</h1><div class="tools">${right}</div></div>`;
function monthPicker() {
  const months = allMonths(), i = months.indexOf(ui.month);
  return `<div class="stepper"><button data-month="${months[i + 1] || ""}" ${months[i + 1] ? "" : "disabled"} aria-label="Earlier month">‹</button><select id="month" aria-label="Month">${months.map(m => `<option value="${m}" ${m === ui.month ? "selected" : ""}>${monthName(m)}</option>`).join("")}</select><button data-month="${months[i - 1] || ""}" ${months[i - 1] ? "" : "disabled"} aria-label="Later month">›</button></div>`;
}
const running = (days, n) => days.slice(0, n).reduce((out, v) => (out.push((out.at(-1) || 0) + v), out), []);
const shortDay = d => fmtDay(d, { month: "short", day: "numeric" });
// Secondary explanations show on hover or tap.
const tip = text => (text ? ` data-tip="${esc(text)}"` : "");
const none = text => `<p class="sub">${text}</p>`;
const panel = (title, body, { cls = "", tools = "", help = "" } = {}) => `<section class="card ${cls}"><h2><span${tip(help)}>${title}</span>${tools}</h2>${body}</section>`;
// Labelled figures side by side: [label, value, class, tooltip]
const facts = list => `<dl class="facts">${list.map(([label, value, cls = "", help = ""]) => `<div${tip(help)}><dt>${label}</dt><dd class="${cls}">${value}</dd></div>`).join("")}</dl>`;
// A long list shows its first few rows until you ask for the rest.
function capped(key, items, limit, row) {
  const all = ui.open.has(key);
  return (all ? items : items.slice(0, limit)).map(row).join("") + (items.length > limit ? `<button class="showmore" data-showmore="${esc(key)}">${all ? "Show less" : "Show more"}</button>` : "");
}

// The extra-payment controls and curve used by the car and student loans.
function payoffPlan(plan, extra, id, method = "") {
  const base = plan.minimum_only, fast = plan.with_extra;
  if (!base || !fast) return none("Add an interest rate and monthly payment to each loan.");
  const quarters = v => v.filter((_, i) => i % 3 === 0 || i === v.length - 1);
  const labels = quarters(base.balances).map((_, i) => payoffDate(Math.min(i * 3, base.months)));
  return `<label class="f">Extra each month: <b>$${extra}</b><input type="range" min="0" max="1000" step="25" value="${extra}" id="${id}"></label>${method}
    ${facts([["Paid off", payoffDate(fast.months)], ["Months sooner", base.months - fast.months], ["Interest saved", usd(base.interest_cents - fast.interest_cents, false)]])}
    ${lines([{ name: "With extra", values: quarters(fast.balances), cls: "main" }, { name: "Minimum only", values: quarters(base.balances), cls: "ghost" }], labels, "Loan balance over time", [payoffDate(0), payoffDate(base.months)])}`;
}

const money = c => (c < 0 ? "+" + usd(-c) : usd(c));
const acctName = id => S.accounts.find(a => a.id === id)?.name || "Cash";
const catColor = c => (c === "Transfer" ? "#8d8272" : colorOf(c));
// Only real purchases can be someone else's or shared.
const canShare = t => t.amount_cents > 0 && core.spending(t.category);
// 100 all yours, 0 not yours, 50 split down the middle, null any other split
function share(t) {
  if (t.other) return 0;
  if (!t.splits?.length) return 100;
  return t.splits.length === 1 && t.splits[0].who && t.splits[0].cents === Math.floor(t.amount_cents / 2) ? 50 : null;
}
// Badges are only for what you would not expect. What the row's own buttons show is not repeated.
function tags(t) {
  const paid = t.pays && S.accounts.find(a => a.id === t.pays);
  return (S.links.has(t.id) ? ` <em class="tag">Reimbursement</em>` : "") + (t.pending ? ` <em class="tag">Pending</em>` : "") + (paid ? ` <em class="tag">Pays ${esc(paid.name)}</em>` : "");
}
const catButton = t => `<button class="catbtn" data-act="catMenu" data-id="${esc(t.id)}" aria-haspopup="listbox" aria-label="Category: ${esc(t.category)}. Change"><i style="background:${catColor(t.category)}"></i><span>${esc(t.category)}</span><b aria-hidden="true">▾</b></button>`;
const partsOf = t => core.parts(t, S.back.get(t.id));
const mineOf = t => core.mineCents(t, S.back.get(t.id));
function amount(t) {
  // A deposit always shows what arrived; a purchase shows what is still yours.
  const mine = t.amount_cents < 0 ? t.amount_cents : mineOf(t), shared = mine !== t.amount_cents;
  return `<span class="amt ${t.category === "Income" ? "pos" : t.category === "Transfer" ? "moved" : ""}">${money(shared ? mine : t.amount_cents)}${shared ? `<s>${money(t.amount_cents)}</s>` : ""}</span>`;
}

// A card payment can be marked as made by someone else, or taken back, in one tap.
const otherButton = t => `<button class="chip other ${t.byOther ? "on" : ""}" data-act="byOther" data-id="${esc(t.id)}" data-on="${t.byOther ? "" : "1"}" aria-pressed="${!!t.byOther}">Someone else paid</button>`;
const dueText = date => {
  const days = core.daysBetween(today(), date);
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : shortDay(date);
};
const dueTip = date => {
  const days = core.daysBetween(today(), date);
  return days > 1 ? `In ${days} days` : days < 0 ? "Expected, not seen yet" : "";
};
// On the row of any money that can pay you back.
const repayButton = t => `<button class="chip other ${S.links.has(t.id) ? "on" : ""}" data-act="repay" data-id="${esc(t.id)}">Reimbursement</button>`;
// Recurring expenses and loan or card due dates, soonest first, without listing a loan payment twice.
function upcoming(days) {
  const end = core.addDays(today(), days);
  const due = S.bills.map(a => ({ name: a.name, date: a.due_date, cents: a.payment_cents }));
  // One bank payment can cover several loans due around the same day.
  const listed = r => { const near = due.filter(d => Math.abs(core.daysBetween(d.date, r.next)) <= 10); return near.some(d => d.cents === r.cents || sum(near.filter(o => o.date === d.date), o => o.cents) === r.cents); };
  const repeats = S.recurring.filter(r => !listed(r)).map(r => ({ name: r.name, date: r.next, cents: r.cents }));
  return [...due, ...repeats].filter(u => u.date <= end).sort((a, b) => a.date.localeCompare(b.date));
}
// Loan and card due dates that no recurring expense already stands for.
function dueElsewhere() {
  const due = S.bills.map(a => ({ name: a.name, date: a.due_date, cents: a.payment_cents }));
  const covered = d => S.recurring.some(r => Math.abs(core.daysBetween(d.date, r.next)) <= 10 && (r.cents === d.cents || r.cents === sum(due.filter(o => o.date === d.date), o => o.cents)));
  return due.filter(d => !covered(d));
}
const dueRow = u => `<div class="row"><span class="name">${esc(u.name)}</span><span class="when"${tip(dueTip(u.date))}>${dueText(u.date)}</span><b>${usd(u.cents)}</b></div>`;
function repeatDialog(r = {}) {
  const known = !!(r.id || r.last);
  dialog(known ? "Edit recurring expense" : "Add recurring expense", field("Name", "name", r.name, "text", 'required maxlength="60"') + field("Amount", "amount", dollars(r.cents), "number", "required min=0.01") +
    select("Repeats", "every", Object.entries(core.EVERY), r.every || "month") + field("Next date", "next", r.next || today(), "date", "required") + select("Category", "category", S.categories.filter(core.spending).map(c => [c, c]), r.category || "Subscriptions"),
    f => post("recurring", { ...f, id: r.id, match: r.match }),
    { save: known ? "Save expense" : "Add expense", remove: known ? `<button type="button" class="link danger" data-act="stopRecurring" data-match="${esc(r.match)}">Remove expense</button>` : "" });
}
function syncCard() {
  const help = "Keeps your devices the same through a private GitHub repository. Data is locked with your passcode before it leaves this device.";
  if (!data.sync) return `<section class="card block"><h2><span${tip(help)}>Sync</span></h2><div class="actions left"><button data-act="setUpSync">Set up sync</button></div></section>`;
  const status = syncState.error ? `<em class="tag over"${tip(syncState.error)}>Sync problem</em>` : "";
  const when = syncState.at ? "Last synced " + new Date(syncState.at).toLocaleTimeString("en-US") : "";
  return `<section class="card block"><h2><span${tip([help, when].filter(Boolean).join("\n"))}>Sync is on</span>${status}</h2><div class="actions left"><button data-act="copyToken"${tip("To add another device")}>Copy access token</button><button data-act="stopSync">Turn off sync</button></div></section>`;
}
const firstDay = () => S.transactions.at(-1)?.date || today();
// The range picked on Trends.
function span() {
  if (ui.range === "custom" && ui.from && ui.to) return ui.from <= ui.to ? [ui.from, ui.to] : [ui.to, ui.from];
  const months = { "3m": 3, "6m": 6, "1y": 12 }[ui.range];
  const d = day(today());
  const from = months ? core.isoDay(new Date(d.getFullYear(), d.getMonth() - months + 1, 1, 12)) : firstDay();
  return [from, today()];
}
const bucketOf = (date, unit) => unit === "month" ? date.slice(0, 7) + "-01" : core.addDays(date, -((day(date).getDay() + 6) % 7));

/* ---------- dashboard widgets ---------- */
const WIDGETS = [["pace", 6, "Spending"], ["cats", 3, "Spending by category"], ["cards", 3, "Cards"], ["loans", 4, "Loans"], ["car", 4, "Car"], ["goals", 4, "Goals"],
  ["tx", 8, "Transactions"], ["bills", 4, "Upcoming payments"], ["months", 12, "Month by month"]];
const WIDTHS = [3, 4, 6, 8, 12];
// Your saved arrangement, plus any widget added since you saved it.
function board() {
  const saved = (data.board || []).filter(w => WIDGETS.some(([id]) => id === w.id));
  const extra = WIDGETS.filter(([id]) => !saved.some(w => w.id === id)).map(([id, span]) => ({ id, span, on: true }));
  return [...saved, ...extra].map(w => ({ ...w, title: WIDGETS.find(([id]) => id === w.id)[2] }));
}
async function arrange(what, id) {
  let list = board().map(({ id, span, on }) => ({ id, span, on }));
  const at = list.findIndex(w => w.id === id), w = list[at];
  if (what === "left" || what === "right") {
    const shown = list.filter(x => x.on), to = shown[shown.indexOf(w) + (what === "left" ? -1 : 1)];
    if (!to) return;
    const other = list.indexOf(to);
    [list[at], list[other]] = [list[other], list[at]];
  } else if (what === "size") w.span = WIDTHS[(WIDTHS.indexOf(w.span) + 1) % WIDTHS.length];
  else if (what === "hide") w.on = false;
  else if (what === "show") w.on = true;
  data.board = what === "reset" ? null : list;
  render();
  await save();
  document.querySelector(`[data-arrange="${what}"][data-id="${id}"]`)?.focus();
}

const bar = (name, value, ratio, color, help = "") => `<div class="bar"${tip(help)}><span class="between"><span>${name}</span><b>${value}</b></span>${meter(ratio, color)}</div>`;
// Spending per category this month, with a bar only where there is a limit to measure against.
function categoryRows(s, attrs) {
  return s.categories.filter(c => c.spent_cents > 0 || c.budget_cents).map(c => {
    const over = c.budget_cents && c.spent_cents > c.budget_cents;
    return `<button class="catrow ${ui.cat === c.category && view === "Activity" ? "on" : ""}" ${attrs(c.category)}${tip(c.budget_cents ? `Limit ${usd(c.budget_cents, false)}` : "")}><span class="between"><span><i style="background:${colorOf(c.category)}"></i>${esc(c.category)}</span><span>${over ? `<em class="tag over">${usd(c.spent_cents - c.budget_cents, false)} over</em> ` : ""}<b>${usd(c.spent_cents)}</b></span></span>${c.budget_cents ? meter(c.spent_cents / c.budget_cents, colorOf(c.category), over) : ""}</button>`;
  });
}
// A widget with nothing to show returns "", and is left off the board.
const widgets = {
  pace({ s, before, n, earlier }) {
    const mine = running(s.days, n), last = running(before.days, 31), same = last[n - 1] || 0, diff = s.spent_cents - same;
    const labels = Array.from({ length: 31 }, (_, i) => `Day ${i + 1}`);
    return `<div class="big"${tip(same ? `${usd(Math.abs(diff), false)} ${diff > 0 ? "more" : "less"} than ${earlier} by this day` : "")}>${usd(s.spent_cents)}</div>
      ${facts([["Income", usd(s.income_cents, false)], ["Left over", usd(s.left_cents, false), s.left_cents < 0 ? "danger" : ""]])}
      ${lines([{ name: "This month", values: mine, cls: "main" }, ...(before.spent_cents ? [{ name: earlier, values: last, cls: "ghost" }] : [])], labels, "Spending so far, day by day", ["1", "8", "15", "22", "31"])}`;
  },
  cats({ s }) {
    const rows = categoryRows(s, c => `data-pick="${esc(c)}"`);
    return rows.length ? capped("cats", rows, 8, r => r) : "";
  },
  // One line a card; the month's detail opens from it.
  cards() {
    return S.accounts.filter(a => a.type === "credit").map(a => `<button class="row click cardrow" data-act="card" data-id="${esc(a.id)}"${tip("Owed now")}><span class="name">${esc(a.name)}</span><b>${usd(a.balance_cents)}</b></button>`).join("");
  },
  loans() {
    const loans = S.accounts.filter(a => ["auto", "student", "loan"].includes(a.type));
    if (!loans.length) return "";
    return `<label class="f">Extra on one loan each month: <b>$${ui.boardExtra}</b><input type="range" min="0" max="1000" step="25" value="${ui.boardExtra}" id="boardExtra"></label>` + capped("loans", loans, 4, l => {
      const base = l.payment_cents ? core.payoff([l]) : null, fast = base && ui.boardExtra ? core.payoff([l], ui.boardExtra * 100) : null;
      const help = fast ? `${base.months - fast.months} months sooner\n${usd(base.interest_cents - fast.interest_cents, false)} less interest` : "";
      const done = !l.balance_cents ? "Paid off" : !base ? "" : `Paid off by ${payoffDate((fast || base).months)}`;
      return `<div class="row"${tip(help)}><span class="name">${esc(l.name)}<small>${done}</small></span><b>${usd(l.balance_cents)}</b></div>`;
    });
  },
  car() {
    return S.cars.map(c => `<div class="carrow"><div class="num">${usd(c.value_cents, false)}</div><div class="sub">${esc(c.name)}</div>
      ${facts([["Owed", usd(c.owed_cents, false)], ["Equity", usd(c.equity_cents, false), c.equity_cents < 0 ? "danger" : "pos"]])}</div>`).join("");
  },
  goals() {
    return S.goals.length ? capped("goals", S.goals, 4, g => bar(esc(g.name), `${usd(g.saved_cents, false)} of ${usd(g.target_cents, false)}`, g.saved_cents / (g.target_cents || 1), "#0b7a3b",
      g.left_cents === 0 ? "Reached" : g.overdue ? "Target date passed" : `${usd(g.monthly_needed_cents, false)} a month reaches it by ${fmtDay(g.target_date, { month: "short", year: "numeric" })}`)) : "";
  },
  tx({ month }) {
    const list = month.filter(t => !ui.boardCat || partsOf(t).some(p => p.category === ui.boardCat && p.mine && p.cents));
    return capped("tx", list, 8, t => `<div class="brow click ${t.other ? "theirs" : ""}" data-row="quick" data-tx="${esc(t.id)}" data-id="${esc(t.id)}"><span class="when">${shortDay(t.date)}</span>
      <button class="name" data-act="quick" data-id="${esc(t.id)}">${esc(t.name)}${tags(t)}</button>${catButton(t)}
      <span class="theirsbtn">${core.canRepay(data, t) ? repayButton(t) : canShare(t) ? `<button class="chip ${t.other ? "on" : ""}" data-act="whose" data-id="${esc(t.id)}" data-share="${t.other ? 100 : 0}" aria-pressed="${!!t.other}">Not mine</button>` : ""}</span>${amount(t)}</div>`) || none("No transactions this month.");
  },
  months() {
    const months = allMonths().slice(0, 6).reverse().map(m => ({ ...core.summary(data, m), key: m }));
    return monthBars(months.map(m => ({ key: m.key, label: monthName(m.key, { month: "short" }), income: m.income_cents, spent: m.spent_cents })), ui.month);
  },
  bills() {
    const list = upcoming(31);
    return list.length ? capped("bills", list, 5, dueRow) : "";
  },
};
// The control that sits in a widget's own heading.
const widgetTools = {
  tx({ s }) {
    const names = s.categories.filter(c => c.spent_cents > 0).map(c => c.category);
    if (!names.includes(ui.boardCat)) ui.boardCat = "";
    return `<select id="boardCat" aria-label="Category">${["", ...names].map(c => `<option value="${esc(c)}" ${c === ui.boardCat ? "selected" : ""}>${esc(c || "All categories")}</option>`).join("")}</select>`;
  },
};

/* ---------- workbook ---------- */
function rows() {
  const q = ui.q.toLowerCase();
  const list = S.transactions.filter(t => t.date.startsWith(ui.month)
    && (!ui.acct || t.account_id === ui.acct)
    && (!ui.cat || partsOf(t).some(p => p.category === ui.cat && p.mine && p.cents))
    && (ui.view === "All" || (ui.view === "Spending" && core.spending(t.category)) || (ui.view === "Shared" && (t.other || t.splits)) || (ui.view === "Transfers and income" && !core.spending(t.category)))
    && (t.name + " " + (t.other || "")).toLowerCase().includes(q));
  const key = { date: t => t.date, name: t => t.name.toLowerCase(), account: t => acctName(t.account_id), category: t => t.category, amount: t => t.amount_cents }[ui.sort];
  return list.sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * ui.dir);
}
const SHARES = [[100, "Mine"], [50, "Half"], [0, "Not mine"]];
function sheetRow(t) {
  const now = share(t), picked = ui.sel.has(t.id);
  return `<div class="xrow click ${picked ? "picked" : ""} ${t.other ? "theirs" : ""}" data-row="quick" data-tx="${esc(t.id)}" data-id="${esc(t.id)}">
    <input type="checkbox" data-sel="${esc(t.id)}" ${picked ? "checked" : ""} aria-label="Select ${esc(t.name)}">
    <span class="when">${shortDay(t.date)}</span>
    <button class="name" data-act="quick" data-id="${esc(t.id)}">${esc(t.name)}${tags(t)}</button>
    <span class="from" title="${esc(acctName(t.account_id))}">${esc(acctName(t.account_id))}</span>${catButton(t)}
    <span class="whose">${core.canRepay(data, t) ? repayButton(t) : core.isCardPayment(data, t) ? otherButton(t) : canShare(t) ? SHARES.map(([v, l]) => `<button class="${now === v ? "on" : ""}" data-act="whose" data-id="${esc(t.id)}" data-share="${v}" aria-pressed="${now === v}">${l}</button>`).join("") + (now === null ? `<em class="tag">Split</em>` : "") : ""}</span>
    ${amount(t)}</div>`;
}

/* ---------- views ---------- */
const views = {
  Home() {
    const s = core.summary(data, ui.month), before = core.summary(data, prevMonth(ui.month));
    const current = ui.month === today().slice(0, 7), n = current ? +today().slice(8) : new Date(+ui.month.slice(0, 4), +ui.month.slice(5), 0).getDate();
    const month = S.transactions.filter(t => t.date.startsWith(ui.month)), earlier = monthName(prevMonth(ui.month), { month: "long" });
    const list = board(), context = { s, before, n, earlier, month };
    const tool = (w, what, label, text) => `<button data-arrange="${what}" data-id="${w.id}" aria-label="${label} ${esc(w.title)}" title="${label} ${esc(w.title)}">${text}</button>`;
    const shown = list.filter(w => w.on).map(w => {
      const tools = ui.arrange ? `<span class="tools2">${tool(w, "left", "Move earlier:", "←")}${tool(w, "right", "Move later:", "→")}${tool(w, "size", "Change width of", "⇔")}${tool(w, "hide", "Hide", "✕")}</span>` : widgetTools[w.id]?.(context) || "";
      const body = widgets[w.id](context);
      if (!body && !ui.arrange) return "";
      return `<section class="card w${w.span}" data-widget="${w.id}"><h2><span>${w.title}</span>${tools}</h2>${body || none("Nothing to show yet.")}</section>`;
    }).join("");
    return head("Home", monthPicker() + `<button data-act="arrange" aria-pressed="${ui.arrange}">${ui.arrange ? "Done" : "Edit layout"}</button>`) +
      (ui.arrange ? `<div class="chips wrap">${list.filter(w => !w.on).map(w => `<button class="chip" data-arrange="show" data-id="${w.id}">Show ${w.title}</button>`).join("")}<button class="chip" data-arrange="reset" data-id="">Reset layout</button></div>` : "") +
      `<div class="bento">${shown}</div>`;
  },

  Activity() {
    const s = core.summary(data, ui.month);
    const list = rows(), month = S.transactions.filter(t => t.date.startsWith(ui.month));
    for (const id of [...ui.sel]) if (!list.some(t => t.id === id)) ui.sel.delete(id);  // never edit a row you cannot see
    const n = ui.sel.size, others = sum(Object.values(s.others), v => v);
    const th = (key, label) => `<button data-sort="${key}" ${ui.sort === key ? `aria-label="${label}, sorted ${ui.dir > 0 ? "up" : "down"}"` : ""}>${label}${ui.sort === key ? (ui.dir > 0 ? " ↑" : " ↓") : ""}</button>`;
    const cards = S.accounts.filter(a => a.type === "credit"), cats = categoryRows(s, c => `data-filter="${ui.cat === c ? "" : esc(c)}"`);
    const filtered = ui.acct || ui.cat || ui.q || ui.view !== "All";
    return head("Activity", monthPicker() + `<button data-act="import">Import CSV</button><button class="primary" data-act="addTx">Add transaction</button>`) +
      facts([["Spent", usd(s.spent_cents)], ["Income", usd(s.income_cents)], ["Left over", usd(s.left_cents), s.left_cents < 0 ? "danger" : ""], ...(others ? [["Not mine", usd(others)]] : [])]) +
      `<div class="book">
      ${S.accounts.length ? `<aside class="card panel accounts"><h3>Accounts</h3>${S.accounts.map(a => `<button class="${ui.acct === a.id ? "on" : ""}" data-acct="${esc(a.id)}" aria-pressed="${ui.acct === a.id}"><span>${esc(a.name)}</span><b>${usd(a.balance_cents, false)}</b></button>`).join("")}
        ${cards.map(a => { const own = month.filter(t => t.account_id === a.id), other = sum(own.filter(t => t.byOther), t => -t.amount_cents); return `<h3>${esc(a.name)} this month</h3>
          <div class="between"><span>Charges</span><b>${usd(sum(own.filter(t => t.category !== "Transfer"), t => t.amount_cents))}</b></div>
          <div class="between"><span>Payments</span><b>${usd(-sum(own.filter(t => t.category === "Transfer" && t.amount_cents < 0), t => t.amount_cents))}</b></div>
          ${other ? `<div class="between"><span>Someone else paid</span><b>${usd(other)}</b></div>` : ""}`; }).join("")}</aside>` : ""}
      <div class="sheetcol">
        <div class="bartools">${["All", "Spending", "Shared", "Transfers and income"].map(v => `<button class="chip ${ui.view === v ? "on" : ""}" data-tab="${v}" aria-pressed="${ui.view === v}">${v}</button>`).join("")}
          ${ui.cat ? `<button class="chip on" data-filter="" aria-label="Stop showing only ${esc(ui.cat)}">${esc(ui.cat)} ✕</button>` : ""}
          <input id="q" type="search" placeholder="Search" aria-label="Search transactions and people" value="${esc(ui.q)}"></div>
        <div class="bartools bulk">${n ? `<span class="sub">${n} selected</span><button data-act="bulkCat" aria-haspopup="listbox">Set category ▾</button>${SHARES.map(([v, l]) => `<button data-act="bulkShare" data-share="${v}">${l}</button>`).join("")}<button data-act="bulkNone">Clear selection</button>` : ""}</div>
        <section class="card sheet"><div class="xrow hd"><input type="checkbox" data-sel="all" ${n && n === list.length ? "checked" : ""} aria-label="Select every row">${th("date", "Date")}${th("name", "Merchant")}${th("account", "Account")}${th("category", "Category")}<span>Share</span>${th("amount", "Amount")}</div>
          ${capped("sheet", list, 50, sheetRow) || `<p class="sub empty">No transactions.</p>`}
          ${filtered && list.length ? `<div class="between total"><span>Your spending in these</span><b>${usd(sum(list.filter(t => core.spending(t.category)), mineOf))}</b></div>` : ""}</section>
      </div>
      ${cats.length ? `<aside class="card panel cats"><h3>Spending by category</h3>${capped("cats", cats, 10, r => r)}</aside>` : ""}</div>`;
  },

  Recurring() {
    const list = S.recurring, other = dueElsewhere(), hidden = data.notRecurring, monthly = sum(list, r => r.monthly_cents);
    const removed = hidden.length ? (ui.open.has("removed") ? `<h3>Removed</h3><div class="chips wrap">${hidden.map(m => `<button class="chip cap" data-act="restoreRecurring" data-match="${esc(m)}">Restore ${esc(m)}</button>`).join("")}</div>` : "") + `<button class="showmore" data-showmore="removed">${ui.open.has("removed") ? "Hide removed" : "Show removed"}</button>` : "";
    return head("Recurring", `<button class="primary" data-act="editRecurring">Add recurring expense</button>`) +
      `<div class="split"><section class="card main">
        ${list.length ? `<div class="total big"${tip(`${usd(monthly * 12, false)} a year`)}>${usd(monthly)} <small>a month</small></div>
        <div class="rrow hd"><span>Name</span><span>Repeats</span><span>Next</span><span class="n">Amount</span></div>` : none("No recurring expenses yet. Charges appear here after they repeat.")}
        ${capped("recurring", list, 12, r => `<div class="rrow click" data-row="editRecurring" data-match="${esc(r.match)}"><button class="name" data-act="editRecurring" data-match="${esc(r.match)}"${tip(r.category)}><i style="background:${catColor(r.category)}"></i>${esc(r.name)}${r.change ? ` <em class="tag over">${r.change > 0 ? "Up" : "Down"} ${usd(Math.abs(r.change))}</em>` : ""}</button><span class="revery">${core.EVERY[r.every]}</span><span class="rnext"${tip(dueTip(r.next))}>${dueText(r.next)}</span><span class="n ramt"${tip(r.every === "month" ? "" : `${usd(r.monthly_cents)} a month`)}><b>${usd(r.cents)}</b></span></div>`)}
        ${removed}</section>
      ${other.length ? `<div class="side">${panel("Other due dates", capped("due", other, 8, dueRow), { help: "Loan and card payments not in the list" })}</div>` : ""}</div>`;
  },

  Trends() {
    const [from, to] = span();
    const unit = ui.unit || (core.daysBetween(from, to) > 100 ? "month" : "week");
    const t = core.trends(data, from, to, unit), length = core.daysBetween(from, to) + 1;
    const prevTo = core.addDays(from, -1), prevFrom = core.addDays(from, -length), first = firstDay();
    const prev = first <= prevFrom ? core.trends(data, prevFrom, prevTo, unit) : null;
    const change = (now, then) => !prev ? "" : now === then ? "Same as the period before" : `${usd(Math.abs(now - then), false)} ${now > then ? "more" : "less"} than the period before`;
    const label = b => unit === "month" ? monthName(b.start.slice(0, 7)) : `Week of ${shortDay(b.start)}`;
    const short = b => unit === "month" ? monthName(b.start.slice(0, 7), { month: "short" }) : fmtDay(b.start, { month: "numeric", day: "numeric" });
    const cats = Object.entries(t.categories).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    if (!t.categories[ui.trendCat]) ui.trendCat = "";
    if (!t.buckets.some(b => b.start === ui.bucket)) ui.bucket = "";
    const pick = ui.trendCat, value = b => pick ? b.by[pick] || 0 : b.spent;
    const items = t.buckets.map(b => ({ key: b.start, label: label(b), short: short(b), values: pick ? [value(b)] : [b.income, b.spent] }));
    const series = pick ? [{ name: pick, color: colorOf(pick) }] : [{ name: "Income", color: "#00b894" }, { name: "Spent", color: "#6a4ce2" }];
    const shown = S.transactions.filter(x => x.date >= from && x.date <= to && (!ui.bucket || bucketOf(x.date, unit) === ui.bucket)
      && partsOf(x).some(p => p.mine && p.cents && core.spending(p.category) && (!pick || p.category === pick)));
    const picked = t.buckets.find(b => b.start === ui.bucket);
    const chip = (attr, value, text, on) => `<button class="chip ${on ? "on" : ""}" data-${attr}="${value}" aria-pressed="${on}">${text}</button>`;
    const figures = facts([["Spent", usd(t.spent), "", change(t.spent, prev?.spent)], ["Income", usd(t.income, false), "", change(t.income, prev?.income)], ["Left over", usd(t.income - t.spent, false), t.income < t.spent ? "danger" : ""]]);
    return head("Trends", `${[["3m", "3 months"], ["6m", "6 months"], ["1y", "1 year"], ["all", "All time"], ["custom", "Pick dates"]].map(([v, l]) => chip("range", v, l, ui.range === v)).join("")}
        ${ui.range === "custom" ? `<input type="date" id="from" value="${from}" aria-label="From"><input type="date" id="to" value="${to}" aria-label="To">` : ""}`) +
      `<div class="split"><div class="main stack">
        ${panel(pick ? esc(pick) : "Income and spending", figures + columns(items, series, ui.bucket), { tools: `<span class="seg">${chip("unit", "week", "Weeks", unit === "week")}${chip("unit", "month", "Months", unit === "month")}</span>`, help: "Tap a column to list its transactions" })}
        ${cats.length ? panel("Categories", capped("trendcats", cats, 8, ([c, v]) => `<button class="trendcat ${c === pick ? "on" : ""}" data-trend="${esc(c)}" aria-pressed="${c === pick}"${tip(change(v, prev?.categories[c] || 0))}><span>${esc(c)}</span>${spark(t.buckets.map(b => b.by[c] || 0), t.buckets.map(label), colorOf(c))}<b>${usd(v, false)}</b></button>`)) : ""}
      </div>
      <div class="side">${panel(picked ? label(picked) : "Transactions", capped("trendtx", shown, 10, x => `<button class="row click" data-act="quick" data-id="${esc(x.id)}"><span class="name">${esc(x.name)}</span><span class="when">${shortDay(x.date)}</span><b>${usd(sum(partsOf(x).filter(p => p.mine && (!pick || p.category === pick)), p => p.cents))}</b></button>`) || none("No spending in this range."))}</div></div>`;
  },

  Categories() {
    const s = core.summary(data, ui.month), by = Object.fromEntries(s.categories.map(c => [c.category, c]));
    const rules = Object.entries(data.rules).sort((a, b) => a[0].localeCompare(b[0]));
    // Categories in use come first; the rest wait behind "Show more".
    const used = c => (by[c.name]?.spent_cents || 0) > 0 || !!by[c.name]?.budget_cents;
    const all = data.categories.filter(c => core.spending(c.name)).sort((a, b) => used(b) - used(a) || (by[b.name]?.spent_cents || 0) - (by[a.name]?.spent_cents || 0));
    return head("Categories", monthPicker() + `<button class="primary" data-act="editCategory">New category</button>`) + `<div class="split"><section class="card main">${capped("categories", all, Math.max(8, all.filter(used).length), c => {
      const spent = by[c.name]?.spent_cents || 0, limit = by[c.name]?.budget_cents, over = limit && spent > limit;
      return `<button class="catrow click" data-act="editCategory" data-name="${esc(c.name)}"><span class="between"><span><i style="background:${c.color}"></i>${esc(c.name)}</span><span>${over ? `<em class="tag over">${usd(spent - limit, false)} over</em> ` : ""}<b>${usd(spent)}</b>${limit ? ` of ${usd(limit, false)}` : ""}</span></span>${limit ? meter(spent / limit, c.color, over) : ""}</button>`;
    })}</section>
      ${rules.length ? `<div class="side">${panel("Merchant rules", capped("rules", rules, 10, ([match, category]) => `<div class="row"><span class="name cap">${esc(match)}</span><span>${esc(core.resolve(data, category))}</span><button class="link" data-act="forget" data-match="${esc(match)}">Delete rule</button></div>`), { help: "Transactions from these merchants sort themselves" })}</div>` : ""}</div>`;
  },

  Car() {
    const blocks = S.cars.map(c => {
      const loan = S.accounts.find(a => a.id === c.account_id);
      const plan = loan ? core.debtPlan(data, loan.type, ui.carExtra * 100, "avalanche", loan.id) : null;
      const month = h => fmtDay(h.date, { month: "short", year: "2-digit" });
      const paying = plan?.loans.length, history = c.history.length > 1;
      return `<div class="bento"><section class="card s12"><h2><span>${esc(c.name)}</span><button data-act="editCar" data-id="${c.id}">Edit car</button></h2><div class="big"${tip("Estimated value")}>${usd(c.value_cents, false)}</div>
        ${loan ? facts([["Owed", usd(c.owed_cents, false)], ["Equity", usd(c.equity_cents, false), c.equity_cents < 0 ? "danger" : "pos"], ...(loan.payment_cents ? [["Monthly payment", usd(loan.payment_cents)]] : [])]) : ""}</section>
        ${paying ? panel("Extra payments", payoffPlan(plan, ui.carExtra, "carExtra"), { cls: history ? "s6" : "s12" }) : ""}
        ${history ? panel("Value over time", lines([{ name: "Value", values: c.history.map(h => h.value_cents), cls: "main" }], c.history.map(h => fmtDay(h.date)), "Car value", [month(c.history[0]), month(c.history.at(-1))]), { cls: paying ? "s6" : "s12" }) : ""}</div>`;
    });
    return head("Car", `<button class="primary" data-act="editCar">Add car</button>`) + (blocks.join("") || none("No car yet."));
  },

  Loans() {
    const loans = S.accounts.filter(a => a.type === "student");
    const plan = core.debtPlan(data, "student", ui.extra * 100, ui.method);
    const method = `<label class="f"${tip("Highest rate first costs the least. Smallest balance first clears a loan sooner.")}>Put the extra on<select id="method"><option value="avalanche" ${ui.method === "avalanche" ? "selected" : ""}>Highest rate first</option><option value="snowball" ${ui.method === "snowball" ? "selected" : ""}>Smallest balance first</option></select></label>`;
    return head("Student loans", `<button class="primary" data-act="editAccount" data-type="student">Add student loan</button>`) + (loans.length ? `<div class="split even">
      <section class="card main"><div class="total big">${usd(plan.owed_cents)} <small>owed</small></div>${capped("student", loans, 8, l => `<button class="row click" data-act="editAccount" data-id="${esc(l.id)}"><span class="name">${esc(l.name)}<small>${l.apr == null ? "" : `${l.apr}% APR`}</small></span><b>${usd(l.balance_cents)}</b></button>`)}</section>
      <div class="side">${panel("Payoff plan", payoffPlan(plan, ui.extra, "extra", method), { help: "Assumes fixed rates and standard payments, not income-driven or forgiveness plans" })}</div></div>` : none("No student loans yet."));
  },

  Goals() {
    return head("Goals", `<button class="primary" data-act="editGoal">New goal</button>`) + (S.goals.length ? `<div class="bento">${S.goals.map(g => `<button class="card click s4 goalcard" data-act="editGoal" data-id="${g.id}"><h2>${esc(g.name)}</h2>${goalRing(g.saved_cents / (g.target_cents || 1))}<div class="num">${usd(g.saved_cents, false)} <span class="sub">of ${usd(g.target_cents, false)}</span></div>
      <p class="sub">${g.left_cents === 0 ? "Reached" : g.overdue ? `<em class="tag over">Target date passed</em>` : `<span${tip(`Reaches it by ${fmtDay(g.target_date)}`)}>${usd(g.monthly_needed_cents, false)} a month</span>`}</p></button>`).join("")}</div>` : none("No goals yet."));
  },

  Accounts() {
    const linked = !!data.simplefin, w = S.worth;
    const refreshed = linked ? (data.lastSync ? "Last refreshed " + new Date(data.lastSync).toLocaleString("en-US") : "Not refreshed yet") : "";
    const where = a => [a.institution, a.linked && a.balance_date ? `Bank balance as of ${shortDay(a.balance_date)}` : "", a.moved ? "Estimated from payments" : ""].filter(Boolean).join("\n");
    return head("Accounts", `<button data-act="editAccount">Add account</button><button class="primary" data-act="${linked ? "sync" : "connect"}"${tip(refreshed)}>${linked ? "Refresh bank data" : "Connect banks"}</button>`) +
      (S.accounts.length ? `<section class="card block"><div class="total big"${tip(`${usd(w.debts_cents, false)} owed in total`)}>${usd(w.net_cents, false)} <small>net worth</small></div>${S.accounts.map(a => `<button class="row click arow" data-act="editAccount" data-id="${esc(a.id)}"${tip(where(a))}><span class="name">${esc(a.name)}</span><span class="when">${TYPES[a.type] || esc(a.type)}</span><b>${usd(a.balance_cents)}${DEBT.includes(a.type) ? " owed" : ""}</b></button>`).join("")}</section>` : none("No accounts yet.")) +
      syncCard() +
      `<section class="card block"><h2><span${tip("A backup is locked with your passcode. It includes your bank connection, so it can set up your other devices.")}>Backup</span></h2><div class="actions left"><button data-act="backup">Save backup</button><button data-act="restore">Restore backup</button>${linked ? `<button data-act="disconnect">Disconnect banks</button>` : ""}<button class="danger" data-act="erase">Erase this device</button></div></section>`;
  },
};


const NAV = ["Home", "Activity", "Recurring", "Trends", "Categories", "Car", "Loans", "Goals", "Accounts"];
const MORE = NAV.slice(4);  // behind "More" on a phone
const LABELS = { Loans: "Student loans" };
const ICONS = {
  Home: "M3 11l9-7 9 7M5 10v10h14V10", Recurring: "M4 12a8 8 0 0114-5.3L20 9M20 4v5h-5M20 12a8 8 0 01-14 5.3L4 15M4 20v-5h5", Trends: "M4 4v16h16M7 15l4-5 3 3 5-7", More: "M5 12h.01M12 12h.01M19 12h.01", Activity: "M4 6h16M4 12h16M4 18h10", Categories: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  Car: "M4 16v-4l2-5h12l2 5v4M4 16h16M7 16v3M17 16v3", Loans: "M2 9l10-4 10 4-10 4zM7 11v5c3 2 7 2 10 0v-5", Goals: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 8a4 4 0 100 8 4 4 0 000-8z", Accounts: "M3 6h18v12H3zM3 10h18",
};

function render() {
  if (!S) return;
  hideTip();
  clean();
  const kept = [...document.querySelectorAll("[data-keep]")].map(el => [el.dataset.keep, el.scrollTop]);
  const icon = v => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[v]}"/></svg><span>${LABELS[v] || v}</span>`;
  $("#nav").innerHTML = NAV.map(v => `<button class="${v === view ? "on" : ""} ${MORE.includes(v) ? "minor" : ""}" data-view="${v}" ${v === view ? 'aria-current="page"' : ""}>${icon(v)}</button>`).join("") +
    `<button class="more ${MORE.includes(view) ? "on" : ""}" data-act="more" aria-haspopup="menu">${icon("More")}</button>`;
  $("#view").innerHTML = (demo ? `<div class="banner"><b>Sample data.</b> Nothing is saved.</div>` : "") + views[view]();
  for (const [key, top] of kept) { const el = document.querySelector(`[data-keep="${key}"]`); if (el) el.scrollTop = top; }
  writeURL();
}

/* ---------- tooltip ---------- */
function hideTip() { $("#tip").hidden = true; }
function showTip(e) {
  const el = e.target.closest?.("[data-tip]"), tip = $("#tip");
  if (!el) return hideTip();
  tip.textContent = el.dataset.tip;
  tip.hidden = false;
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8), y = e.clientY - tip.offsetHeight - 14;
  tip.style.left = Math.max(8, x) + "px";
  tip.style.top = (y < 8 ? e.clientY + 18 : y) + "px";
}
document.addEventListener("pointermove", showTip);
document.addEventListener("pointerdown", showTip);
document.addEventListener("scroll", hideTip, { passive: true });

/* ---------- quick menu for one purchase ---------- */
let anchor = null;  // where the open menu hangs from
function popup(html, kind = "") {
  const d = $("#pop");
  d.className = kind;
  d.innerHTML = `<div class="popin">${html}</div>`;
  if (!d.open) d.showModal();
  d.style.left = d.style.top = "";
  if (!anchor || innerWidth <= 700) return;  // beside the button on a computer, a bottom sheet on a phone
  const left = Math.max(12, Math.min(anchor.left, innerWidth - d.offsetWidth - 12));
  const below = anchor.bottom + 4, fits = below + d.offsetHeight <= innerHeight - 12;
  d.style.left = left + "px";
  d.style.top = Math.max(12, fits ? below : Math.min(anchor.top - d.offsetHeight - 4, innerHeight - d.offsetHeight - 12)) + "px";
}
// The vertical category list. With no id it is for every ticked row.
function catMenu(id) {
  const t = id && data.transactions.find(x => x.id === id);
  if (id && !t) return closePop();
  const match = t && core.merchantKey(t.name);
  popup(`<div class="menuhead"><b>${t ? esc(t.name) : `${ui.sel.size} purchases`}</b>
    ${t ? `<label class="check"><input type="checkbox" id="remember" checked> Always for “${esc(match)}”</label><input type="hidden" id="match" value="${esc(match)}">` : ""}</div>
    <div class="vmenu" role="listbox" aria-label="Category">${S.categories.map(c => `<button role="option" aria-selected="${c === t?.category}" data-pop="${t ? "cat" : "bulkcat"}" data-id="${esc(id || "")}" data-cat="${esc(c)}"><i style="background:${catColor(c)}"></i><span>${esc(c)}</span><b aria-hidden="true">${c === t?.category ? "✓" : ""}</b></button>`).join("")}
    ${t ? `<button data-pop="newcat" data-id="${esc(id)}"><i></i><span>New category</span></button>` : ""}</div>`, "menu");
  ($('#pop [aria-selected="true"]') || $("#pop .vmenu button")).focus();
}
// Several changes saved as one; if any fails, none are kept.
async function batch(change) {
  const before = structuredClone(data);
  try { change(); await save(); }
  catch (e) { data = before; toast(e.message || "Something went wrong"); }
  await load();
}
function setShare(id, value) {
  const t = data.transactions.find(x => x.id === id);
  if (value === 0) core.actions.owner(data, { id, who: "" });
  else core.actions.split(data, { id, parts: value === 50 ? [{ amount: (Math.floor(t.amount_cents / 2) / 100).toFixed(2), who: "" }] : [] });
}
const custom = id => share(data.transactions.find(x => x.id === id)) === null;
const closePop = () => $("#pop").close();
// Money leaving your bank can be pointed at a loan or card you typed in, so its balance goes down.
function payChips(t) {
  const debts = S.accounts.filter(a => !a.linked && core.DEBT.includes(a.type));
  const from = t.account_id === "cash" || S.accounts.some(a => a.id === t.account_id && !core.DEBT.includes(a.type));
  if (t.amount_cents <= 0 || !from || !debts.length) return "";
  return `<p class="sub">Payment to</p><div class="chips wrap">${debts.map(a => `<button class="chip ${t.pays === a.id ? "on" : ""}" data-pop="pays" data-id="${esc(t.id)}" data-account="${t.pays === a.id ? "" : esc(a.id)}">${esc(a.name)}</button>`).join("")}</div>`;
}
function quickMenu(id) {
  const t = data.transactions.find(x => x.id === id);
  if (!t) return closePop();
  popup(`<div class="pophead"><div><b>${esc(t.name)}</b><small class="pair2"><span>${fmtDay(t.date)}</span><span>${usd(t.amount_cents)}</span></small></div><button class="x" data-pop="close" aria-label="Close">✕</button></div>
    <button class="catbtn wide" data-pop="menu" data-id="${esc(id)}" aria-haspopup="listbox"><i style="background:${catColor(t.category)}"></i><span>${esc(t.category)}</span><b aria-hidden="true">▾</b></button>
    ${payChips(t)}
    ${repaid(t)}
    ${t.amount_cents < 0 && S.accounts.some(a => a.id === t.account_id && a.type === "credit") ? `<div class="popbtns"><button data-pop="byother" data-id="${esc(id)}" data-on="${t.byOther ? "" : "1"}">${t.byOther ? "I paid this" : "Someone else paid"}</button></div>` : ""}
    <div class="popbtns">${t.amount_cents > 0 ? (t.other ? `<button data-pop="mine" data-id="${esc(id)}">Mine</button>` : `<button data-pop="theirs" data-id="${esc(id)}">Not mine</button>`) + `<button data-pop="split" data-id="${esc(id)}">${t.splits ? "Edit split" : "Split"}</button>` : ""}${canShare(t) ? `<button data-pop="repeat" data-id="${esc(id)}">Add to recurring</button>` : ""}<button class="danger" data-pop="delete" data-id="${esc(id)}">Delete transaction</button></div>
    ${!t.other && t.splits ? `<p class="sub">Your share is ${usd(mineOf(t))}</p>` : ""}`);
}
// What a deposit pays back, or what has been paid back on a purchase.
function repaid(t) {
  if (t.amount_cents > 0) return S.back.get(t.id) ? `<p class="sub">Paid back ${usd(S.back.get(t.id))}</p>` : "";
  if (!core.canRepay(data, t)) return "";
  const rows = (S.links.get(t.id) || []).map(l => `<div class="row"><span class="name">${esc(data.transactions.find(x => x.id === l.tx).name)}</span><b>${usd(l.cents)}</b><button class="x" data-pop="unrepay" data-id="${esc(t.id)}" data-tx="${esc(l.tx)}" aria-label="Remove">✕</button></div>`).join("");
  return rows + (core.unused(data, t, S.back) > 0 ? `<div class="popbtns"><button data-pop="repay" data-id="${esc(t.id)}">Reimburses a purchase</button></div>` : "");
}
// Purchases with something left to pay back. The same amount comes first, then the newest.
function repayMenu(id) {
  const d = data.transactions.find(x => x.id === id), left = core.unused(data, d, S.back);
  const list = S.transactions.map(t => [t, t.amount_cents > 0 && !t.other ? core.unused(data, t, S.back) : 0]).filter(([, open]) => open > 0)
    .sort(([, a], [, b]) => (b === left) - (a === left));
  popup(`<div class="pophead"><div><b>${usd(left)} paid back for</b></div><button class="x" data-pop="back" data-id="${esc(id)}" aria-label="Back">✕</button></div>
    <input id="repayq" type="search" placeholder="Search" aria-label="Search purchases">
    <div class="vmenu" id="repaylist">${list.map(([t, open]) => `<button data-pop="repaid" data-id="${esc(id)}" data-tx="${esc(t.id)}" data-name="${esc(t.name.toLowerCase())}"><span>${esc(t.name)}</span><small>${shortDay(t.date)}</small><b>${usd(open)}</b></button>`).join("") || none("No purchases to pay back.")}</div>`);
}
function cardMenu(id) {
  const a = S.accounts.find(x => x.id === id);
  if (!a) return closePop();
  const own = S.transactions.filter(t => t.account_id === id && t.date.startsWith(ui.month));
  const paid = own.filter(t => t.category === "Transfer" && t.amount_cents < 0);
  popup(`<div class="pophead"><div><b>${esc(a.name)}</b><small>${usd(a.balance_cents)} owed</small></div><button class="x" data-pop="close" aria-label="Close">✕</button></div>
    ${facts([["Charged", usd(sum(own.filter(t => t.category !== "Transfer"), t => t.amount_cents))], ["Paid", usd(-sum(paid, t => t.amount_cents))]])}
    ${paid.map(t => {
      const from = data.transactions.find(x => x.id === t.pair);
      return `<div class="row paid"><span class="name"${tip(t.byOther ? "" : from ? `From ${acctName(from.account_id)}` : "No matching payment from your bank accounts")}>${shortDay(t.date)}</span><b>${usd(-t.amount_cents)}</b><button class="chip other ${t.byOther ? "on" : ""}" data-pop="byother" data-id="${esc(t.id)}" data-on="${t.byOther ? "" : "1"}" aria-pressed="${!!t.byOther}">Someone else paid</button></div>`;
    }).join("")}
    ${a.linked ? "" : `<div class="popbtns"><button data-pop="otherpaid" data-account="${esc(a.id)}">Record someone else's payment</button></div>`}`);
}
function splitEditor(id) {
  const t = data.transactions.find(x => x.id === id), total = Math.abs(t.amount_cents);
  const kinds = [["who:", "Not mine"], ...S.categories.filter(core.spending).map(c => ["cat:" + c, c])];
  const line = (p = {}) => {
    const value = p.who != null ? "who:" : p.category ? "cat:" + p.category : "who:";
    return `<div class="part"><input name="amount" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" value="${p.cents ? dollars(p.cents) : ""}" aria-label="Amount"><select name="kind" aria-label="Whose">${kinds.map(([v, l]) => `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`;
  };
  popup(`<div class="pophead"><div><b>Split ${usd(total)}</b><small>${esc(t.name)}</small></div><button class="x" data-pop="back" data-id="${esc(id)}" aria-label="Back">✕</button></div>
    <form data-pop-form="split" data-id="${esc(id)}" data-total="${total}"><div id="parts">${(t.splits?.length ? t.splits : [{}]).map(line).join("")}</div>
    <div class="popbtns"><button type="button" data-pop="addpart">Add part</button><button type="button" data-pop="half">Half is not mine</button></div>
    <p class="sub" id="rest"></p><div class="actions"><button class="primary" title="Clear every amount and save to remove the split">Save split</button></div></form>`);
  restLine();
}
function restLine() {
  const f = $('#pop [data-pop-form="split"]');
  if (!f) return;
  const t = data.transactions.find(x => x.id === f.dataset.id);
  const rest = +f.dataset.total - sum([...f.querySelectorAll("[name=amount]")], i => Math.round((+i.value || 0) * 100));
  $("#rest").textContent = rest < 0 ? `${usd(-rest)} more than the purchase` : `${usd(rest)} stays yours`;
}

async function popClick(el) {
  const { pop: what, id } = el.dataset;
  if (what === "close") return closePop();
  if (what === "back") return quickMenu(id);
  if (what === "menu") return catMenu(id);
  if (what === "bulkcat") {
    const category = el.dataset.cat, ids = [...ui.sel];
    closePop();
    await batch(() => ids.forEach(id => core.actions.categorize(data, { id, category, remember: false })));
    return toast(`${ids.length} moved to ${category}`);
  }
  if (what === "split") return splitEditor(id);
  if (what === "repay") return repayMenu(id);
  if (what === "repaid" || what === "unrepay") {
    await post(what === "repaid" ? "reimburse" : "unreimburse", { id, tx: el.dataset.tx });
    await load();
    return quickMenu(id);
  }
  if (what === "otherpaid") {
    closePop();
    return actions.otherPaid(el);
  }
  if (what === "addpart") {
    const row = $("#parts .part").cloneNode(true);
    row.querySelector("input").value = "";
    $("#parts").append(row);
    return row.querySelector("input").focus();
  }
  if (what === "half") {
    const f = el.closest("form");
    f.querySelector("[name=amount]").value = dollars(Math.floor(+f.dataset.total / 2));
    return restLine();
  }
  if (what === "newcat") {
    closePop();
    return actions.editCategory({ dataset: {} }, id);
  }
  if (what === "cat") {
    const category = el.dataset.cat;
    const out = await post("categorize", { id, category, remember: $("#remember").checked, match: $("#match").value });
    toast(out.match ? `${out.match} is now ${category}${out.changed ? `, ${out.changed} more moved too` : ""}` : `Moved to ${category}`);
  } else if (what === "theirs" || what === "mine") {
    await post("owner", { id, who: what === "mine" ? null : "" });
    toast(what === "mine" ? "Counted as yours" : "Marked not yours");
  } else if (what === "byother") {
    await post("paidByOther", { id, on: !!el.dataset.on });
    toast(el.dataset.on ? "Paid by someone else" : "Counted as your payment");
  } else if (what === "repeat") {
    closePop();
    const t = data.transactions.find(x => x.id === id), match = core.merchantKey(t.name), known = S.recurring.find(r => r.match === match);
    return repeatDialog(known || { match, name: t.name, cents: t.amount_cents, every: "month", next: core.step(t.date, "month"), category: t.category });
  } else if (what === "go") {
    closePop();
    view = el.dataset.to;
    scrollTo(0, 0);
    return render();
  } else if (what === "pays") {
    await post("pays", { id, account: el.dataset.account });
  } else if (what === "delete") {
    closePop();
    return undoable("Transaction deleted", () => core.actions.delete(data, { kind: "transaction", id }));
  }
  closePop();
  load();
}
document.addEventListener("submit", async e => {
  const kind = e.target.dataset.popForm;
  if (!kind) return;
  e.preventDefault();
  const id = e.target.dataset.id;
  if (kind === "split") {
    const parts = [...e.target.querySelectorAll(".part")].map(p => {
      const pick = p.querySelector("select").value, value = pick.slice(4);
      return { amount: p.querySelector("input").value, ...(pick.startsWith("who:") ? { who: value } : { category: value }) };
    });
    await post("split", { id, parts });
  }
  closePop();
  load();
});

/* ---------- forms ---------- */
const field = (label, name, value = "", type = "text", extra = "") => `<label class="f">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${type === "number" ? `step="${name === "apr" ? "any" : "0.01"}"` : ""} ${extra}></label>`;
const select = (label, name, options, value) => `<label class="f">${label}<select name="${name}">${options.map(([v, t]) => `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
function dialog(title, fields, onSave, { save = "Save", remove = "" } = {}) {
  const d = $("#dlg");
  d.innerHTML = `<form><h2>${title}</h2>${fields}<div class="actions">${remove}<button type="button" data-close>Cancel</button><button class="primary">${save}</button></div></form>`;
  d.querySelector("[data-close]").onclick = () => d.close();
  d.querySelector("form").onsubmit = async e => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.target));
    try { await onSave(form, e.target); }
    catch (err) { if (!(err instanceof Shown)) toast(err.message); return; }
    d.close();
    await load();
  };
  d.showModal();
}
// Car loans first; any other connected account can be picked if the bank's type was guessed wrong.
function carLoans() {
  const likely = a => a.type === "auto" || a.type === "loan", other = a => a.linked && !likely(a) && a.type !== "student";
  return [["", "No loan"], ["new", "Type in the loan now"], ...S.accounts.filter(likely).map(a => [a.id, a.name]), ...S.accounts.filter(other).map(a => [a.id, `${a.name} (now ${TYPES[a.type]})`])];
}
document.addEventListener("change", e => {
  if (e.target.name !== "account_id" || !$("#newloan")) return;
  const on = e.target.value === "new";
  $("#newloan").hidden = !on;
  $("#newloan [name=loanBalance]").required = on;
});
const accountOptions = () => [["cash", "Cash"], ...S.accounts.filter(a => !["auto", "student", "loan"].includes(a.type)).map(a => [a.id, a.name])];

const actions = {
  addTx() {
    dialog("Add transaction", field("Date", "date", today(), "date", "required") + field("Description", "name", "", "text", "required") + field("Amount", "amount", "", "number", "required min=0.01") +
      select("Type", "dir", [["out", "Spent"], ["in", "Received"]], "out") + select("Category", "category", S.categories.map(c => [c, c]), "Other") + select("Account", "account_id", accountOptions(), "cash"),
    f => post("transaction", { ...f, amount: f.dir === "in" ? -f.amount : +f.amount }), { save: "Add transaction" });
  },
  import() {
    dialog("Import CSV", select("Account", "account_id", accountOptions(), "cash") + `<label class="f">CSV file<input type="file" name="file" accept=".csv,text/csv" required></label>` +
      select("Spending amounts are", "sign", [["neg", "Negative"], ["pos", "Positive"]], "neg"),
    async (f, form) => {
      const out = await post("import", { account_id: f.account_id, positive_is_spending: f.sign === "pos", text: await form.file.files[0].text() });
      toast(`Added ${out.added} new transactions`);
    }, { save: "Import transactions" });
  },
  editAccount(el) {
    const a = S.accounts.find(x => x.id === el.dataset.id) || { type: el.dataset.type || "checking" };
    dialog(a.id ? "Edit account" : "Add account", field("Name", "name", a.name, "text", "required") + field("Bank or lender", "institution", a.institution) + select("Type", "type", Object.entries(TYPES), a.type) +
      field("Balance", "balance", dollars(a.balance_cents), "number", 'required title="For a loan or card, what you owe"') +
      `<div id="debt">${field("Interest rate, % APR", "apr", a.apr, "number")}${field("Monthly payment", "payment", dollars(a.payment_cents), "number")}${field("Next due date", "due_date", a.due_date, "date")}</div>` +
      `<div id="matching">${field("Name on bank statement", "match", a.match, "text", 'placeholder="nelnet, ford credit" title="Used to find your payments to this account"')}</div>`,
    f => post("account", { ...f, id: a.id }), { save: a.id ? "Save account" : "Add account", remove: a.id ? `<button type="button" class="link danger" data-act="del" data-kind="account" data-id="${esc(a.id)}">Delete account</button>` : "" });
    // Only the fields that apply to this kind of account.
    const type = $("#dlg [name=type]"), fit = () => { $("#debt").hidden = !DEBT.includes(type.value); $("#matching").hidden = !DEBT.includes(type.value) || !!a.linked; };
    type.addEventListener("change", fit);
    fit();
  },
  editCar(el) {
    const c = S.cars.find(x => String(x.id) === el.dataset.id) || {};
    dialog(c.id ? "Edit car" : "Add car", field("Car (year, make, model)", "name", c.name, "text", "required") + field("VIN", "vin", c.vin) +
      field("Value today", "value", c.id ? dollars(c.value_cents) : "", "number", 'title="Kelley Blue Book and Edmunds give estimates"') +
      select("Loan", "account_id", carLoans(), c.account_id || "") +
      `<fieldset id="newloan" hidden><legend>Loan</legend>${field("Lender", "lender", "")}${field("Amount owed", "loanBalance", "", "number", "min=0")}${field("Interest rate, % APR", "apr", "", "number", "min=0")}${field("Monthly payment", "payment", "", "number", "min=0")}${field("Next due date", "due_date", "", "date")}${field("Name on bank statement", "match", "", "text", 'placeholder="ford credit, gm financial"')}</fieldset>`,
    f => post("car", { ...f, id: c.id, ...(f.account_id === "new" ? { loan: { institution: f.lender, balance: f.loanBalance, apr: f.apr, payment: f.payment, due_date: f.due_date, match: f.match } } : {}) }),
    { save: c.id ? "Save car" : "Add car", remove: c.id ? `<button type="button" class="link danger" data-act="del" data-kind="car" data-id="${esc(c.id)}">Delete car</button>` : "" });
  },
  editGoal(el) {
    const g = S.goals.find(x => String(x.id) === el.dataset.id) || {};
    dialog(g.id ? "Edit goal" : "New goal", field("Goal", "name", g.name, "text", "required") + field("Target amount", "target", dollars(g.target_cents), "number", "required min=1") + field("Saved so far", "saved", dollars(g.saved_cents ?? 0), "number") + field("Target date", "target_date", g.target_date, "date", "required"),
    f => post("goal", { ...f, id: g.id }), { save: g.id ? "Save goal" : "Create goal", remove: g.id ? `<button type="button" class="link danger" data-act="del" data-kind="goal" data-id="${esc(g.id)}">Delete goal</button>` : "" });
  },
  editCategory(el, txId) {
    const c = data.categories.find(x => x.name === el.dataset.name);
    const swatches = `<div class="swatches">${core.SWATCHES.map((s, i) => `<label><input type="radio" name="color" value="${s}" aria-label="Color ${i + 1}" ${s === (c?.color || core.SWATCHES[0]) ? "checked" : ""}><i style="background:${s}"></i></label>`).join("")}</div>`;
    dialog(c ? "Edit category" : "New category", field("Name", "name", c?.name, "text", `required maxlength="30" ${c?.name === "Other" ? "readonly" : ""}`) + swatches +
      field("Match words", "words", c?.words.join(", "), "text", 'placeholder="sheetz, wawa, shell" title="Separate words with commas"') +
      field("Monthly limit", "limit", dollars(data.budgets[c?.name]), "number", "min=0"),
    async f => {
      await post("category", { ...f, old: c?.name });
      await post("budget", { category: f.name.trim(), amount: f.limit || 0 });
      if (txId) await post("categorize", { id: txId, category: f.name.trim(), remember: true });
    }, { save: c ? "Save category" : "Create category", remove: c && c.name !== "Other" ? `<button type="button" class="link danger" data-act="removeCategory" data-name="${esc(c.name)}">Delete category</button>` : "" });
  },
  async removeCategory(el) {
    const { name } = el.dataset;
    $("#dlg").close();
    await undoable(`${name} deleted. Its transactions moved to Other.`, () => core.actions.removeCategory(data, { name }));
  },
  async forget(el) {
    await undoable("Rule deleted", () => core.actions.forget(data, { match: el.dataset.match }));
  },
  card(el) { anchor = el.getBoundingClientRect(); cardMenu(el.dataset.id); },
  repay(el) {
    anchor = el.getBoundingClientRect();
    S.links.has(el.dataset.id) ? quickMenu(el.dataset.id) : repayMenu(el.dataset.id);
  },
  quick(el) { anchor = (el.querySelector(".name") || el).getBoundingClientRect(); quickMenu(el.dataset.id); },
  catMenu(el) { anchor = el.getBoundingClientRect(); catMenu(el.dataset.id); },
  bulkCat(el) { anchor = el.getBoundingClientRect(); catMenu(null); },
  bulkNone() { ui.sel.clear(); render(); },
  async whose(el) {
    const { id } = el.dataset, value = +el.dataset.share;
    if (custom(id)) return undoable("Split replaced", () => setShare(id, value));
    await batch(() => setShare(id, value));
  },
  async bulkShare(el) {
    const value = +el.dataset.share, ids = [...ui.sel].filter(id => canShare(data.transactions.find(x => x.id === id)));
    if (!ids.length) return toast("Income and transfers cannot be shared.");
    if (ids.some(custom)) return undoable("Splits replaced", () => ids.forEach(id => setShare(id, value)));
    await batch(() => ids.forEach(id => setShare(id, value)));
  },
  arrange() { ui.arrange = !ui.arrange; render(); },
  async byOther(el) {
    const on = !!el.dataset.on;
    await post("paidByOther", { id: el.dataset.id, on });
    await load();
    toast(on ? "Paid by someone else" : "Counted as your payment");
  },
  otherPaid(el) {
    dialog("Someone else paid", field("Amount", "amount", "", "number", "required min=0.01") + field("Date", "date", today(), "date", "required"),
      f => post("otherPaid", { ...f, account: el.dataset.account }), { save: "Record payment" });
  },
  editRecurring(el) { repeatDialog(S.recurring.find(r => r.match === el.dataset.match)); },
  async stopRecurring(el) {
    const { match } = el.dataset;
    $("#dlg").close();
    await undoable("Expense removed", () => core.actions.stopRecurring(data, { match }));
  },
  async restoreRecurring(el) {
    await post("restoreRecurring", { match: el.dataset.match });
    await load();
  },
  more(el) {
    anchor = el.getBoundingClientRect();
    popup(`<div class="vmenu">${MORE.map(v => `<button data-pop="go" data-to="${v}"><span>${LABELS[v] || v}</span></button>`).join("")}</div>`, "menu");
  },
  async del(el) {
    const { kind } = el.dataset, list = { account: data.accounts, goal: data.goals, car: data.cars }[kind];
    const id = list.find(x => String(x.id) === el.dataset.id)?.id;
    $("#dlg").close();
    await undoable(`${kind[0].toUpperCase() + kind.slice(1)} deleted`, () => core.actions.delete(data, { kind, id }));
  },
  async sync() {
    if (!data.simplefin) return;
    toast("Getting bank data…");  // also drops any Undo, which would discard what arrives
    // refresh() changes the data only after every reply has arrived, so edits made meanwhile are kept.
    const mine = data;
    let errors;
    refreshing = true;
    try { errors = await bank.refresh(mine); }
    catch (e) {
      refreshing = false;
      if (data !== mine) return;
      await save();  // requests already made still count toward the daily limit
      return toast(navigator.onLine ? e.message : "You are offline. Showing saved data.");
    }
    refreshing = false;
    if (data !== mine) return toast("Something changed while refreshing. Refresh again.");
    await save();
    await load();
    toast(errors.length ? errors.join("; ") : "Up to date");
  },
  connect() {
    if (demo) return toast("Banks cannot be connected while looking at sample data.");
    dialog("Connect banks", `<ol><li>Add your banks at <a href="https://beta-bridge.simplefin.org" target="_blank" rel="noopener noreferrer">SimpleFIN Bridge</a> ($15 a year).</li><li>Create a setup token there and paste it here.</li></ol><label class="f">Setup token<input name="token" required autocomplete="off" spellcheck="false"></label>`,
      async f => {
        data.simplefin = await bank.claim(f.token);
        await save();  // the token is spent, so keep the link before doing anything else
        await actions.sync();
      }, { save: "Connect banks" });
  },
  async disconnect() {
    await undoable("Banks disconnected", () => { data.simplefin = null; });
  },
  async backup() {
    if (demo) return toast("Sample data cannot be backed up.");
    const url = URL.createObjectURL(new Blob([JSON.stringify(await vault.seal(keys, data))], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `ledger-backup-${today()}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  restore() {
    dialog("Restore backup", `<label class="f">Backup file<input type="file" name="file" accept=".json,application/json" required></label><label class="f">Passcode of that backup<input name="passcode" type="password" required></label>`,
      async (f, form) => {
        const box = JSON.parse(await form.file.files[0].text());
        const opened = await vault.open(f.passcode, box);
        await vault.saveBox(box);
        await vault.eraseBox("base");
        device = null;
        ({ keys, data } = opened);
        core.upgrade(data);
        demo = false;
      }, { save: "Restore backup" });
  },
  async erase() {
    if (!confirm("Erase everything saved on this device? Without a backup it cannot be brought back.")) return;
    await vault.eraseBox();
    await vault.eraseBox("base");
    history.replaceState(null, "", location.pathname);
    await start();
  },
  setUpSync() {
    if (demo) return toast("Sample data cannot be synced.");
    syncDialog(false);
  },
  getSync() { syncDialog(true); },
  async copyToken() {
    await navigator.clipboard.writeText(data.sync.token);
    toast("Access token copied");
  },
  async stopSync() {
    await undoable("Sync turned off on this device", () => { delete data.sync; device = null; });
  },
  async demo() {
    demo = true;
    data = sample();
    ui.month = null;
    await load();
  },
  async lock() { await start(); },
};


document.addEventListener("click", e => {
  const hit = sel => e.target.closest(sel);
  if (hit("#toast")) return;
  let el;
  if ((el = hit("[data-pop]"))) return popClick(el);
  if (e.target === $("#pop")) return closePop();  // a click outside the menu
  if ((el = hit("[data-showmore]"))) { const key = el.dataset.showmore; ui.open.has(key) ? ui.open.delete(key) : ui.open.add(key); return render(); }
  if ((el = hit("[data-view]"))) { view = el.dataset.view; ui.sel.clear(); scrollTo(0, 0); return render(); }
  if ((el = hit("[data-arrange]"))) return arrange(el.dataset.arrange, el.dataset.id);
  if ((el = hit("[data-range]"))) {
    if (el.dataset.range === "custom" && ui.range !== "custom") [ui.from, ui.to] = span();
    Object.assign(ui, { range: el.dataset.range, unit: "", bucket: "" });
    return render();
  }
  if ((el = hit("[data-unit]"))) { Object.assign(ui, { unit: el.dataset.unit, bucket: "" }); return render(); }
  if ((el = hit("[data-trend]"))) { ui.trendCat = ui.trendCat === el.dataset.trend ? "" : el.dataset.trend; return render(); }
  if ((el = hit("[data-bucket]"))) { ui.bucket = ui.bucket === el.dataset.bucket ? "" : el.dataset.bucket; hideTip(); return render(); }
  if ((el = hit("[data-tab]"))) { ui.view = el.dataset.tab; return render(); }
  if ((el = hit("[data-acct]"))) { ui.acct = ui.acct === el.dataset.acct ? "" : el.dataset.acct; return render(); }
  if ((el = hit("[data-sort]"))) { const k = el.dataset.sort; ui.dir = ui.sort === k ? -ui.dir : k === "date" || k === "amount" ? -1 : 1; ui.sort = k; return render(); }
  if ((el = hit("[data-act]"))) return actions[el.dataset.act](el);
  if ((el = hit("[data-month]"))) { if (el.dataset.month) { ui.month = el.dataset.month; render(); } return; }
  if ((el = hit("[data-filter]"))) { ui.cat = el.dataset.filter; return render(); }
  if ((el = hit("[data-pick]"))) { Object.assign(ui, { cat: el.dataset.pick, view: "All", acct: "", q: "" }); view = "Activity"; scrollTo(0, 0); return render(); }
  // Anywhere else on a row opens it.
  if (!hit("input, select, label") && (el = hit("[data-row]"))) return actions[el.dataset.row](el);
});
document.addEventListener("change", async e => {
  const el = e.target;
  if (el.id === "month") ui.month = el.value;
  else if (el.id === "extra") ui.extra = +el.value;
  else if (el.id === "carExtra") ui.carExtra = +el.value;
  else if (el.id === "method") ui.method = el.value;
  else if (el.id === "boardExtra") ui.boardExtra = +el.value;
  else if (el.id === "boardCat") ui.boardCat = el.value;
  else if (el.id === "from" || el.id === "to") { if (!el.value) return; ui[el.id] = el.value; ui.bucket = ""; }
  else if (el.dataset.sel) {
    if (el.dataset.sel !== "all") el.checked ? ui.sel.add(el.dataset.sel) : ui.sel.delete(el.dataset.sel);
    else ui.sel = new Set(el.checked ? rows().map(t => t.id) : []);
    render();
    return document.querySelector(`[data-sel="${CSS.escape(el.dataset.sel)}"]`)?.focus();
  }
  else return;
  render();
});
document.addEventListener("input", e => {
  if (e.target.closest("#parts")) return restLine();
  if (e.target.id === "repayq") return document.querySelectorAll("#repaylist button").forEach(b => { b.hidden = !b.dataset.name.includes(e.target.value.toLowerCase()); });
  if (e.target.id !== "q") return;
  ui.q = e.target.value;
  render();
  const q = $("#q");
  q.focus();
  q.setSelectionRange(q.value.length, q.value.length);
});
document.addEventListener("submit", async e => {
  const handler = forms[e.target.dataset.form];
  if (!handler) return;
  e.preventDefault();
  const button = e.target.querySelector("button.primary");
  button.disabled = true;  // unlocking takes a moment on purpose
  try { await handler(Object.fromEntries(new FormData(e.target))); }
  finally { button.disabled = false; }
});

// Arrow keys walk the category menu.
document.addEventListener("keydown", e => {
  const item = e.target.closest?.(".vmenu button");
  if (!item || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  const all = [...item.parentElement.children];
  all[(all.indexOf(item) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length].focus();
});

// Lock after ten minutes in the background.
let hidden = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hidden = Date.now();
  else if (hidden && data && !demo && Date.now() - hidden > 600e3) start();
});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
start();
