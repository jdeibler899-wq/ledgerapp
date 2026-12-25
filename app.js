import * as core from "./core.js";
import * as bank from "./simplefin.js";
import * as vault from "./vault.js";
import { columns, esc, goalRing, lines, meter, monthBars, spark, usd } from "./charts.js";
import { sample } from "./sample.js";

let S = null;
let data = null, keys = null, demo = false;  // the decrypted data lives only in memory
let view = "Home";
const ui = { month: null, q: "", cat: "", extra: 100, method: "avalanche", carExtra: 100,
  view: "All", acct: "", sort: "date", dir: -1, sel: new Set(), boardCat: "", boardExtra: 100, arrange: false,
  range: "6m", from: "", to: "", unit: "", trendCat: "", bucket: "" };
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

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "on";
  clearTimeout(t.timer);
  t.timer = setTimeout(() => (t.className = ""), 4500);
}

class Shown extends Error {}  // already explained to the person on screen
window.addEventListener("unhandledrejection", e => { if (e.reason instanceof Shown) e.preventDefault(); });

const save = async () => { if (!demo) await vault.saveBox(await vault.seal(keys, data)); };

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
  $("#view").innerHTML = `<div class="card login"><h1>My Budget</h1>${html}</div>`;
};
async function start() {
  data = keys = null;
  demo = false;
  Object.assign(ui, { sel: new Set(), arrange: false, q: "", cat: "", acct: "", view: "All", boardCat: "", trendCat: "", bucket: "" });
  if (await vault.loadBox()) {
    gate(`<form data-form="unlock"><label class="f">Passcode<input name="passcode" type="password" required autocomplete="current-password"></label><div class="actions"><button type="button" data-act="erase">Forgot it</button><button class="primary">Unlock</button></div></form>`);
  } else {
    gate(`<p class="sub">Your data stays on this device, locked with a passcode. Nobody can recover a forgotten passcode.</p>
      <form data-form="create"><label class="f">New passcode (8 or more characters)<input name="passcode" type="password" required minlength="8" autocomplete="new-password"></label><label class="f">Same again<input name="again" type="password" required autocomplete="new-password"></label><div class="actions"><button class="primary">Start</button></div></form>
      <div class="actions"><button data-act="restore">Restore a backup</button><button data-act="demo">Look around with sample data</button></div>`);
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
    recurring: core.recurring(data), cars: core.cars(data), goals: core.goals(data), bills: core.bills(data), categories: core.categoryNames(data), worth: core.netWorth(data),
  };
  S.transactions.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const months = allMonths();
  if (!months.includes(ui.month)) ui.month = months[0];
  if (!S.categories.includes(ui.cat)) ui.cat = "";
  $("#rail").hidden = false;
  render();
}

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
const tile = (label, value, sub = "", cls = "") => `<section class="card tile"><div class="label">${label}</div><div class="num ${cls}">${value}</div><div class="sub">${sub}</div></section>`;
const running = (days, n) => days.slice(0, n).reduce((out, v) => (out.push((out.at(-1) || 0) + v), out), []);

// The extra-payment controls and curve used by the car and student loans.
function payoffPlan(plan, extra, id, method = "") {
  const base = plan.minimum_only, fast = plan.with_extra;
  if (!base || !fast) return `<p class="sub">Add an interest rate and a monthly payment to each loan to see the payoff curve.</p>`;
  const quarters = v => v.filter((_, i) => i % 3 === 0 || i === v.length - 1);
  const labels = quarters(base.balances).map((_, i) => payoffDate(Math.min(i * 3, base.months)));
  return `<label class="f">Extra each month: <b>$${extra}</b><input type="range" min="0" max="1000" step="25" value="${extra}" id="${id}"></label>${method}
    <div class="stats"><div><span>Paid off</span><b>${payoffDate(fast.months)}</b></div><div><span>Sooner by</span><b>${base.months - fast.months} mo</b></div><div><span>Interest saved</span><b class="pos">${usd(base.interest_cents - fast.interest_cents, false)}</b></div></div>
    ${lines([{ name: "With extra", values: quarters(fast.balances), cls: "main" }, { name: "Minimum only", values: quarters(base.balances), cls: "ghost" }], labels, "Loan balance over time", [payoffDate(0), payoffDate(base.months)])}`;
}

function limitRow(name, spent, limit) {
  const over = spent > limit;
  return `<div class="row col"><span class="between"><span>${esc(name)}</span><span>${usd(spent, false)} of ${usd(limit, false)}${over ? ` · <strong>${usd(spent - limit, false)} over</strong>` : ""}</span></span>${meter(spent / limit, colorOf(name), over)}</div>`;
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
function tags(t, sharing = true) {
  const paid = t.pays && S.accounts.find(a => a.id === t.pays);
  const tag = t.byOther ? "Paid by someone else" : paid ? `Pays ${esc(paid.name)}` : t.pair ? "Card payment" : !sharing ? "" : t.other ? "Not mine" : t.splits ? "Split" : "";
  return (t.pending ? " <small>pending</small>" : "") + (tag ? ` <em class="tag">${tag}</em>` : "");
}
const catButton = t => `<button class="catbtn" data-act="catMenu" data-id="${esc(t.id)}" aria-haspopup="listbox" aria-label="Category: ${esc(t.category)}. Change"><i style="background:${catColor(t.category)}"></i><span>${esc(t.category)}</span><b aria-hidden="true">▾</b></button>`;
function amount(t) {
  const mine = core.mineCents(t), shared = mine !== t.amount_cents;
  return `<span class="amt ${t.category === "Income" ? "pos" : t.category === "Transfer" ? "moved" : ""}">${money(shared ? mine : t.amount_cents)}${shared ? `<s>${money(t.amount_cents)}</s>` : ""}</span>`;
}

// A card payment can be marked as made by someone else, or taken back, in one tap.
const otherButton = t => `<button class="chip other ${t.byOther ? "on" : ""}" data-act="byOther" data-id="${esc(t.id)}" data-on="${t.byOther ? "" : "1"}" aria-pressed="${!!t.byOther}">Someone else paid</button>`;
const dueText = date => {
  const days = core.daysBetween(today(), date);
  const when = fmtDay(date, { month: "short", day: "numeric" });
  return days === 0 ? `${when}, today` : days === 1 ? `${when}, tomorrow` : days > 1 ? `${when}, in ${days} days` : `${when}, expected`;
};
// Repeating expenses and loan or card due dates, soonest first, without listing a loan payment twice.
function upcoming(days) {
  const end = core.addDays(today(), days);
  const due = S.bills.map(a => ({ name: a.name, date: a.due_date, cents: a.payment_cents }));
  // One bank payment can cover several loans due around the same day.
  const listed = r => { const near = due.filter(d => Math.abs(core.daysBetween(d.date, r.next)) <= 10); return near.some(d => d.cents === r.cents || sum(near.filter(o => o.date === d.date), o => o.cents) === r.cents); };
  const repeats = S.recurring.filter(r => !listed(r)).map(r => ({ name: r.name, date: r.next, cents: r.cents }));
  return [...due, ...repeats].filter(u => u.date <= end).sort((a, b) => a.date.localeCompare(b.date));
}
function repeatDialog(r = {}) {
  dialog(r.id || r.last ? "Change recurring expense" : "Add recurring expense", field("Name", "name", r.name, "text", 'required maxlength="60"') + field("Amount each time", "amount", dollars(r.cents), "number", "required min=0.01") +
    select("How often", "every", Object.entries(core.EVERY), r.every || "month") + field("Next date", "next", r.next || today(), "date", "required") + select("Category", "category", S.categories.filter(core.spending).map(c => [c, c]), r.category || "Subscriptions"),
  f => post("recurring", { ...f, id: r.id, match: r.match }));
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
const WIDGETS = [["pace", 6, "Spending pace"], ["cats", 3, "Where it went"], ["cards", 3, "Cards"], ["loans", 4, "Loans"], ["car", 4, "Car"], ["goals", 4, "Goals"],
  ["tx", 8, "Transactions"], ["bills", 4, "Coming up"], ["months", 8, "Month by month"], ["limits", 4, "Limits"]];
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

const none = text => `<p class="sub">${text}</p>`;
const bar = (name, value, ratio, color, note = "") => `<div class="bar"><span class="between"><span>${name}</span><b>${value}</b></span>${meter(ratio, color)}${note ? `<small>${note}</small>` : ""}</div>`;
const widgets = {
  pace({ s, before, n, earlier }) {
    const mine = running(s.days, n), last = running(before.days, 31), same = last[n - 1] || 0, diff = s.spent_cents - same;
    const labels = Array.from({ length: 31 }, (_, i) => `Day ${i + 1}`), max = Math.max(1, ...s.days);
    return `<div class="big">${usd(s.spent_cents)}</div><div class="sub">${same ? `${usd(Math.abs(diff), false)} ${diff > 0 ? "more" : "less"} than ${earlier} by this day` : "Nothing to compare with yet"}</div>
      ${lines([{ name: "This month", values: mine, cls: "main" }, ...(before.spent_cents ? [{ name: earlier, values: last, cls: "ghost" }] : [])], labels, "Spending so far, day by day", ["1", "8", "15", "22", "31"])}
      <div class="daybars">${s.days.map((v, i) => `<span data-tip="${monthName(ui.month, { month: "short" })} ${i + 1}\n${usd(v)} that day"><i style="height:${Math.max(0, v) / max * 100}%"></i></span>`).join("")}</div>`;
  },
  cats({ s }) {
    const spent = s.categories.filter(c => c.spent_cents > 0), top = Math.max(1, ...spent.map(c => c.spent_cents));
    return spent.map(c => `<button class="catbar" data-pick="${esc(c.category)}" data-tip="${esc(c.category)}\n${usd(c.spent_cents)}. Tap to see the purchases"><span>${esc(c.category)}</span>${meter(c.spent_cents / top, colorOf(c.category))}<b>${usd(c.spent_cents, false)}</b></button>`).join("") || none("No spending recorded yet.");
  },
  cards({ month }) {
    return S.accounts.filter(a => a.type === "credit").map(a => {
      const own = month.filter(t => t.account_id === a.id);
      const charged = sum(own.filter(t => t.category !== "Transfer"), t => t.amount_cents);
      const paid = own.filter(t => t.category === "Transfer" && t.amount_cents < 0);
      return `<div class="cardacct"><div class="num">${usd(a.balance_cents)}</div><div class="sub">owed on ${esc(a.name)}</div>
        <div class="row"><span>Charged this month</span><b>${usd(charged)}</b></div><div class="row"><span>Paid this month</span><b>${usd(-sum(paid, t => t.amount_cents))}</b></div>
        ${paid.map(t => { const from = data.transactions.find(x => x.id === t.pair); return `<p class="note ${from || t.byOther ? "ok" : ""}"><span>${fmtDay(t.date, { month: "short", day: "numeric" })}: ${usd(-t.amount_cents)} ${t.byOther ? "paid by someone else" : from ? `came from ${esc(acctName(from.account_id))}` : "has no matching bank payment yet"}</span>${otherButton(t)}</p>`; }).join("")}
        ${a.linked ? "" : `<button class="chip" data-act="otherPaid" data-account="${esc(a.id)}">Someone else paid this card</button>`}</div>`;
    }).join("") || none("No credit card yet. Add one under Accounts.");
  },
  loans() {
    const loans = S.accounts.filter(a => ["auto", "student", "loan"].includes(a.type));
    if (!loans.length) return none("No loans yet. Add one under Accounts.");
    return `<label class="f">Extra on one loan each month: <b>$${ui.boardExtra}</b><input type="range" min="0" max="1000" step="25" value="${ui.boardExtra}" id="boardExtra"></label>` + loans.map(l => {
      const base = l.payment_cents ? core.payoff([l]) : null, fast = base && ui.boardExtra ? core.payoff([l], ui.boardExtra * 100) : null;
      const note = !l.balance_cents ? "Paid off" : !base ? "Add a monthly payment that covers the interest to see the payoff date" : fast ? `Put it here: done ${payoffDate(fast.months)}, ${base.months - fast.months} months sooner, ${usd(base.interest_cents - fast.interest_cents, false)} less interest` : `Paid off ${payoffDate(base.months)}`;
      return `<div class="bar"><span class="between"><span>${esc(l.name)}</span><b>${usd(l.balance_cents)}</b></span><small>${l.apr ?? "?"}% · ${l.payment_cents ? usd(l.payment_cents) + " a month" : "no payment set"}</small><small class="hint">${note}</small></div>`;
    }).join("");
  },
  car() {
    return S.cars.map(c => {
      const owed = c.value_cents ? Math.min(100, c.owed_cents / c.value_cents * 100) : 100;
      return `<div class="carrow"><div class="num">${usd(c.value_cents, false)}</div><div class="sub">${esc(c.name)}, estimated value</div>
        <div class="equity" data-tip="Owed ${usd(c.owed_cents)}\nEquity ${usd(c.equity_cents)}"><i style="width:${owed}%"></i></div><div class="between"><span>Owed ${usd(c.owed_cents, false)}</span><b class="${c.equity_cents > 0 ? "pos" : ""}">Equity ${usd(c.equity_cents, false)}</b></div></div>`;
    }).join("") || none("Add your car on the Car page.");
  },
  goals() {
    return S.goals.map(g => bar(esc(g.name), `${usd(g.saved_cents, false)} / ${usd(g.target_cents, false)}`, g.saved_cents / (g.target_cents || 1), "#0b7a3b",
      g.left_cents === 0 ? "Reached" : g.overdue ? "Target date passed" : `${usd(g.monthly_needed_cents, false)} a month reaches it by ${fmtDay(g.target_date, { month: "short", year: "numeric" })}`)).join("") || none("No goals yet.");
  },
  tx({ s, month }) {
    const names = s.categories.filter(c => c.spent_cents > 0).map(c => c.category);
    if (!names.includes(ui.boardCat)) ui.boardCat = "";
    const list = month.filter(t => !ui.boardCat || core.parts(t).some(p => p.category === ui.boardCat && p.mine));
    return `<div class="chips">${["", ...names].map(c => `<button class="chip ${c === ui.boardCat ? "on" : ""}" data-boardcat="${esc(c)}">${esc(c || "All")}</button>`).join("")}</div>
      <div class="txbox" data-keep="board">${list.map(t => `<div class="brow ${t.other ? "theirs" : ""}" data-tx="${esc(t.id)}"><span class="when">${fmtDay(t.date, { month: "short", day: "numeric" })}</span>
        <button class="name" data-act="quick" data-id="${esc(t.id)}">${esc(t.name)}${tags(t)}</button>${catButton(t)}
        <span class="theirsbtn">${canShare(t) ? `<button class="chip ${t.other ? "on" : ""}" data-act="whose" data-id="${esc(t.id)}" data-share="${t.other ? 100 : 0}" aria-pressed="${!!t.other}">Not mine</button>` : ""}</span>${amount(t)}</div>`).join("") || none("Nothing here.")}</div>`;
  },
  months() {
    const months = allMonths().slice(0, 6).reverse().map(m => ({ ...core.summary(data, m), key: m }));
    return monthBars(months.map(m => ({ key: m.key, label: monthName(m.key, { month: "short" }), income: m.income_cents, spent: m.spent_cents })), ui.month);
  },
  limits({ s }) {
    return s.categories.filter(c => c.budget_cents).map(c => limitRow(c.category, c.spent_cents, c.budget_cents)).join("") || none("Set monthly limits under Categories.");
  },
  bills() {
    const list = upcoming(31).slice(0, 8);
    return list.map(u => `<div class="row"><span>${esc(u.name)}<small>${dueText(u.date)}</small></span><b>${usd(u.cents)}</b></div>`).join("") + (list.length ? `<button class="link" data-view="Recurring">All recurring expenses</button>` : none("Nothing due in the next month."));
  },
};
const kpi = (label, value, sub, cls = "") => `<section class="card kpi"><div class="label">${label}</div><div class="num ${cls}">${value}</div><div class="sub">${sub}</div></section>`;

/* ---------- workbook ---------- */
function rows() {
  const q = ui.q.toLowerCase();
  const list = S.transactions.filter(t => t.date.startsWith(ui.month)
    && (!ui.acct || t.account_id === ui.acct)
    && (!ui.cat || core.parts(t).some(p => p.category === ui.cat && p.mine))
    && (ui.view === "All" || (ui.view === "Spending" && core.spending(t.category)) || (ui.view === "Shared" && (t.other || t.splits)) || (ui.view === "Transfers & income" && !core.spending(t.category)))
    && (t.name + " " + (t.other || "")).toLowerCase().includes(q));
  const key = { date: t => t.date, name: t => t.name.toLowerCase(), account: t => acctName(t.account_id), category: t => t.category, amount: t => t.amount_cents }[ui.sort];
  return list.sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * ui.dir);
}
const SHARES = [[100, "Mine"], [50, "Half"], [0, "Not mine"]];
function sheetRow(t) {
  const now = share(t), picked = ui.sel.has(t.id);
  return `<div class="xrow ${picked ? "picked" : ""} ${t.other ? "theirs" : ""}" data-tx="${esc(t.id)}">
    <input type="checkbox" data-sel="${esc(t.id)}" ${picked ? "checked" : ""} aria-label="Select ${esc(t.name)}">
    <span class="when">${fmtDay(t.date, { month: "short", day: "numeric" })}</span>
    <button class="name" data-act="quick" data-id="${esc(t.id)}">${esc(t.name)}${tags(t, false)}</button>
    <span class="from" title="${esc(acctName(t.account_id))}">${esc(acctName(t.account_id))}</span>${catButton(t)}
    <span class="whose">${core.isCardPayment(data, t) ? otherButton(t) : canShare(t) ? SHARES.map(([v, l]) => `<button class="${now === v ? "on" : ""}" data-act="whose" data-id="${esc(t.id)}" data-share="${v}" aria-pressed="${now === v}">${l}</button>`).join("") + (now === null ? `<em class="tag">Split</em>` : "") : ""}</span>
    ${amount(t)}</div>`;
}

/* ---------- views ---------- */
const views = {
  Home() {
    const s = core.summary(data, ui.month), before = core.summary(data, prevMonth(ui.month)), w = S.worth;
    const current = ui.month === today().slice(0, 7), n = current ? +today().slice(8) : new Date(+ui.month.slice(0, 4), +ui.month.slice(5), 0).getDate();
    const month = S.transactions.filter(t => t.date.startsWith(ui.month)), earlier = monthName(prevMonth(ui.month), { month: "long" });
    const cash = sum(S.accounts.filter(a => ["checking", "savings", "cash"].includes(a.type)), a => a.balance_cents);
    const last = running(before.days, 31)[n - 1] || 0, others = sum(Object.values(s.others), v => v), list = board();
    const context = { s, before, n, earlier, month };
    const tool = (w, what, label, text) => `<button data-arrange="${what}" data-id="${w.id}" aria-label="${label} ${esc(w.title)}">${text}</button>`;
    return head("Home", monthPicker() + `<button class="${ui.arrange ? "primary" : ""}" data-act="arrange" aria-pressed="${ui.arrange}">${ui.arrange ? "Done arranging" : "Arrange my board"}</button>`) +
      (ui.arrange ? `<div class="chips wrap">${list.filter(w => !w.on).map(w => `<button class="chip add" data-arrange="show" data-id="${w.id}">+ ${w.title}</button>`).join("")}<button class="chip" data-arrange="reset" data-id="">Reset layout</button></div>` : "") +
      `<div class="kpis">${kpi("Spent", usd(s.spent_cents), last ? `${usd(Math.abs(s.spent_cents - last), false)} ${s.spent_cents > last ? "over" : "under"} ${earlier}` : "this month")}
        ${kpi("Income", usd(s.income_cents, false), "came in", "pos")}
        ${kpi("Left over", usd(s.left_cents, false), "after your share", s.left_cents > 0 ? "pos" : "danger")}
        ${kpi("Others on your card", usd(others), "not counted as yours")}
        ${kpi("Cash", usd(cash, false), "checking and savings")}
        ${kpi("Net worth", usd(w.net_cents, false), `${usd(w.debts_cents, false)} owed`)}</div>
      <div class="bento">${list.filter(w => w.on).map(w => `<section class="card w${w.span}" data-widget="${w.id}"><h2>${w.title}${ui.arrange ? `<span class="tools2">${tool(w, "left", "Move earlier:", "←")}${tool(w, "right", "Move later:", "→")}${tool(w, "size", "Change width of", "⇔")}${tool(w, "hide", "Hide", "✕")}</span>` : ""}</h2>${widgets[w.id](context)}</section>`).join("")}</div>`;
  },

  Activity() {
    const s = core.summary(data, ui.month), lim = s.categories.filter(c => c.spent_cents > 0 || c.budget_cents);
    const list = rows(), month = S.transactions.filter(t => t.date.startsWith(ui.month));
    for (const id of [...ui.sel]) if (!list.some(t => t.id === id)) ui.sel.delete(id);  // never edit a row you cannot see
    const top = Math.max(1, ...lim.map(c => c.spent_cents)), n = ui.sel.size;
    const th = (key, label) => `<button data-sort="${key}" ${ui.sort === key ? `aria-label="${label}, sorted ${ui.dir > 0 ? "up" : "down"}"` : ""}>${label}${ui.sort === key ? (ui.dir > 0 ? " ↑" : " ↓") : ""}</button>`;
    const debts = S.accounts.filter(a => DEBT.includes(a.type) && a.type !== "credit");
    return head("Activity", monthPicker() + `<button data-act="import">Import CSV</button><button class="primary" data-act="addTx">Add</button>`) +
      `<div class="summary"><span>Spent <b>${usd(s.spent_cents)}</b></span><span>Income <b class="pos">${usd(s.income_cents)}</b></span><span>Left over <b class="${s.left_cents > 0 ? "pos" : "danger"}">${usd(s.left_cents)}</b></span><span>Others on your card <b>${usd(sum(Object.values(s.others), v => v))}</b></span></div>
      <div class="book">
      <aside class="card panel accounts"><h3>Accounts</h3>${S.accounts.map(a => `<button class="${ui.acct === a.id ? "on" : ""}" data-acct="${esc(a.id)}" aria-pressed="${ui.acct === a.id}"><span>${esc(a.name)}</span><b>${usd(a.balance_cents, false)}</b></button>`).join("") || none("No accounts yet.")}
        ${S.accounts.filter(a => a.type === "credit").map(a => { const own = month.filter(t => t.account_id === a.id); return `<h3>${esc(a.name)} this month</h3>
          <div class="between"><span>Charges</span><b>${usd(sum(own.filter(t => t.category !== "Transfer"), t => t.amount_cents))}</b></div>
          <div class="between"><span>Payments</span><b>${usd(-sum(own.filter(t => t.category === "Transfer" && t.amount_cents < 0), t => t.amount_cents))}</b></div>
          ${own.some(t => t.byOther) ? `<div class="between"><span>Paid by others</span><b>${usd(-sum(own.filter(t => t.byOther), t => t.amount_cents))}</b></div>` : ""}
          <div class="between owed"><span>Owed now</span><b>${usd(a.balance_cents)}</b></div>`; }).join("")}</aside>
      <div class="sheetcol">
        <div class="bartools">${["All", "Spending", "Shared", "Transfers & income"].map(v => `<button class="chip ${ui.view === v ? "on" : ""}" data-tab="${v}" aria-pressed="${ui.view === v}">${v}</button>`).join("")}
          ${ui.cat ? `<button class="chip on" data-filter="" aria-label="Stop showing only ${esc(ui.cat)}">${esc(ui.cat)} ✕</button>` : ""}
          <input id="q" type="search" placeholder="Search purchases or people" aria-label="Search" value="${esc(ui.q)}"></div>
        <div class="bartools bulk"><span class="sub">${n ? `${n} selected:` : "Tick rows to edit many at once"}</span>${n ? `<button data-act="bulkCat" aria-haspopup="listbox">Set category ▾</button>${SHARES.map(([v, l]) => `<button data-act="bulkShare" data-share="${v}">${l}</button>`).join("")}<button data-act="bulkNone">Clear</button>` : ""}</div>
        <section class="card sheet"><div class="xrow hd"><input type="checkbox" data-sel="all" ${n && n === list.length ? "checked" : ""} aria-label="Select every row">${th("date", "Date")}${th("name", "Merchant")}${th("account", "Account")}${th("category", "Category")}<span>Whose</span>${th("amount", "Amount")}</div>
          ${list.map(sheetRow).join("") || `<p class="sub empty">Nothing here.</p>`}
          <div class="xrow foot"><span></span><span></span><span>${list.length} shown</span><span></span><span></span><span>Your spending in these</span><span class="amt">${usd(sum(list.filter(t => core.spending(t.category)), core.mineCents))}</span></div></section>
      </div>
      <aside class="card panel cats"><h3>Spending by category</h3>${lim.map(c => `<button class="${ui.cat === c.category ? "on" : ""}" data-filter="${ui.cat === c.category ? "" : esc(c.category)}"><span class="between"><span>${esc(c.category)}</span><b>${usd(c.spent_cents)}</b></span>${meter(c.spent_cents / top, colorOf(c.category))}${c.budget_cents ? `<small>${c.spent_cents > c.budget_cents ? `<strong>${usd(c.spent_cents - c.budget_cents)} over</strong> the` : `${usd(c.budget_cents - c.spent_cents)} left of`} ${usd(c.budget_cents, false)} limit</small>` : ""}</button>`).join("") || none("No spending recorded yet.")}
        ${debts.length ? `<h3>Loans</h3>${debts.map(a => `<div class="between"><span>${esc(a.name)}</span><b>${usd(a.balance_cents)}</b></div>`).join("")}` : ""}</aside></div>`;
  },

  Categories() {
    const s = core.summary(data, ui.month), by = Object.fromEntries(s.categories.map(c => [c.category, c]));
    const rules = Object.entries(data.rules).sort((a, b) => a[0].localeCompare(b[0]));
    return head("Categories", monthPicker() + `<button class="primary" data-act="editCategory">New category</button>`) + `<div class="bento">${data.categories.filter(c => core.spending(c.name)).map(c => {
      const spent = by[c.name]?.spent_cents || 0, limit = by[c.name]?.budget_cents;
      return `<section class="card s4 catcard"><div class="cathead"><i style="background:${c.color}"></i><b>${esc(c.name)}</b><button class="link" data-act="editCategory" data-name="${esc(c.name)}">Edit</button></div>
        <div class="num">${usd(spent)}</div>${meter(limit ? spent / limit : 0, c.color, limit && spent > limit)}
        <div class="limit"><span>${limit ? (spent > limit ? `<strong>${usd(spent - limit)} over</strong>` : `${usd(limit - spent)} left`) : "No limit"}</span><input type="number" inputmode="decimal" min="0" step="0.01" data-budget="${esc(c.name)}" value="${dollars(limit)}" placeholder="Limit" aria-label="${esc(c.name)} monthly limit"></div></section>`;
    }).join("")}
      <section class="card s12"><h2>Remembered merchants <span>these sort themselves</span></h2>${rules.map(([match, category]) => `<div class="row"><span class="cap">${esc(match)}</span><span><span class="pill" style="--c:${colorOf(core.resolve(data, category))}">${esc(core.resolve(data, category))}</span> <button class="link" data-act="forget" data-match="${esc(match)}">Forget</button></span></div>`).join("") || `<p class="sub">Change a purchase's category once and its merchant is remembered here.</p>`}</section></div>`;
  },

  Recurring() {
    const list = S.recurring, soon = upcoming(30), monthly = sum(list, r => r.monthly_cents);
    const byCat = {};
    for (const r of list) byCat[r.category] = (byCat[r.category] || 0) + r.monthly_cents;
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]), top = cats[0]?.[1] || 1;
    const names = data.notRecurring;
    return head("Recurring", `<button class="primary" data-act="editRecurring">Add expense</button>`) +
      `<div class="kpis">${kpi("A month", usd(monthly), "all repeating expenses")}${kpi("A year", usd(monthly * 12, false), "at today's prices")}${kpi("Next 30 days", usd(sum(soon, u => u.cents)), `${soon.length} payment${soon.length === 1 ? "" : "s"}`)}${kpi("Count", list.length, "bills and subscriptions")}</div>
      <div class="split"><section class="card main"><h2>Bills and subscriptions <span>found in your purchases, or added by you</span></h2>
        ${list.length ? `<div class="rrow hd"><span>Name</span><span>How often</span><span>Next</span><span class="n">Amount</span><span class="n">A month</span><span></span></div>` : none("Nothing yet. A charge shows up here after it repeats about three times, or add one yourself.")}
        ${list.map(r => `<div class="rrow"><span class="rname"><i style="background:${catColor(r.category)}"></i>${esc(r.name)}<small>${esc(r.category)}${r.change ? ` · <strong>${r.change > 0 ? "up" : "down"} ${usd(Math.abs(r.change))}</strong>` : ""}</small></span><span class="revery">${core.EVERY[r.every]}</span><span class="rnext">${dueText(r.next)}</span><span class="n ramt"><b>${usd(r.cents)}</b></span><span class="n rmonth">${usd(r.monthly_cents)}</span><span class="n ract"><button class="link" data-act="editRecurring" data-match="${esc(r.match)}">Edit</button><button class="link" data-act="stopRecurring" data-match="${esc(r.match)}">Remove</button></span></div>`).join("")}
        ${names.length ? `<h3>Removed</h3><div class="chips wrap">${names.map(m => `<button class="chip cap" data-act="restoreRecurring" data-match="${esc(m)}">Put back ${esc(m)}</button>`).join("")}</div>` : ""}</section>
      <div class="side"><section class="card"><h2>Coming up <span>next 30 days</span></h2>${soon.map(u => `<div class="row"><span>${esc(u.name)}<small>${dueText(u.date)}</small></span><b>${usd(u.cents)}</b></div>`).join("") || none("Nothing due.")}</section>
        <section class="card"><h2>A month, by category</h2>${cats.map(([c, v]) => bar(esc(c), usd(v), v / top, catColor(c))).join("") || none("Nothing yet.")}</section></div></div>`;
  },

  Trends() {
    const [from, to] = span();
    const unit = ui.unit || (core.daysBetween(from, to) > 100 ? "month" : "week");
    const t = core.trends(data, from, to, unit), length = core.daysBetween(from, to) + 1;
    const prevTo = core.addDays(from, -1), prevFrom = core.addDays(from, -length), first = firstDay();
    const prev = first <= prevFrom ? core.trends(data, prevFrom, prevTo, unit) : null;
    const change = (now, then) => !prev ? "" : now === then ? "same as before" : `${usd(Math.abs(now - then), false)} ${now > then ? "more" : "less"} than before`;
    const label = b => unit === "month" ? monthName(b.start.slice(0, 7)) : `Week of ${fmtDay(b.start, { month: "short", day: "numeric" })}`;
    const short = b => unit === "month" ? monthName(b.start.slice(0, 7), { month: "short" }) : fmtDay(b.start, { month: "numeric", day: "numeric" });
    const cats = Object.entries(t.categories).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    if (!t.categories[ui.trendCat]) ui.trendCat = "";
    if (!t.buckets.some(b => b.start === ui.bucket)) ui.bucket = "";
    const pick = ui.trendCat, value = b => pick ? b.by[pick] || 0 : b.spent;
    const items = t.buckets.map(b => ({ key: b.start, label: label(b), short: short(b), values: pick ? [value(b)] : [b.income, b.spent] }));
    const series = pick ? [{ name: pick, color: colorOf(pick) }] : [{ name: "Income", color: "#00b894" }, { name: "Spent", color: "#6a4ce2" }];
    const shown = S.transactions.filter(x => x.date >= from && x.date <= to && (!ui.bucket || bucketOf(x.date, unit) === ui.bucket)
      && core.parts(x).some(p => p.mine && core.spending(p.category) && (!pick || p.category === pick)));
    const net = t.buckets.reduce((out, b) => (out.push((out.at(-1) || 0) + b.income - b.spent), out), []);
    const months = length / 30.44, picked = t.buckets.find(b => b.start === ui.bucket), top = Math.max(1, ...t.merchants.map(m => m.cents));
    const chip = (attr, value, text, on) => `<button class="chip ${on ? "on" : ""}" data-${attr}="${value}" aria-pressed="${on}">${text}</button>`;
    return head("Trends", `${[["3m", "3 months"], ["6m", "6 months"], ["1y", "1 year"], ["all", "All"], ["custom", "Pick dates"]].map(([v, l]) => chip("range", v, l, ui.range === v)).join("")}
        ${ui.range === "custom" ? `<input type="date" id="from" value="${from}" aria-label="From"><input type="date" id="to" value="${to}" aria-label="To">` : ""}`) +
      `<div class="summary"><span>${fmtDay(from)} to ${fmtDay(to)}</span></div>
      <div class="kpis">${kpi("Spent", usd(t.spent), change(t.spent, prev?.spent) || "in this range")}${kpi("Income", usd(t.income, false), change(t.income, prev?.income) || "in this range", "pos")}${kpi("Left over", usd(t.income - t.spent, false), "income less spending", t.income >= t.spent ? "pos" : "danger")}${kpi("Spending a month", usd(t.spent / Math.max(1, months), false), "average")}</div>
      <div class="split"><div class="main stack">
        <section class="card"><h2>${pick ? esc(pick) : "Money in and out"}<span class="tools2">${chip("unit", "week", "Weeks", unit === "week")}${chip("unit", "month", "Months", unit === "month")}</span></h2>${columns(items, series, ui.bucket)}<p class="sub">Tap a column to see what is in it${pick ? "; tap the category again to show everything" : ""}.</p></section>
        <div class="catgrid">${cats.map(([c, v]) => { const before = prev?.categories[c] || 0; return `<button class="card trendcat ${c === pick ? "on" : ""}" data-trend="${esc(c)}" aria-pressed="${c === pick}"><span class="between"><span>${esc(c)}</span><b>${usd(v, false)}</b></span>${spark(t.buckets.map(b => b.by[c] || 0), t.buckets.map(label), colorOf(c))}<small>${prev ? change(v, before) : `${usd(v / Math.max(1, months), false)} a month`}</small></button>`; }).join("")}</div>
        <div class="two">
          <section class="card"><h2>Saved up over the range</h2>${net.length > 1 ? lines([{ name: "Income less spending", values: net, cls: "main" }], t.buckets.map(label), "Income less spending, added up", [short(t.buckets[0]), short(t.buckets.at(-1))]) : none("Pick a longer range.")}</section>
          <section class="card merch"><h2>Where you spend most</h2>${t.merchants.slice(0, 8).map(m => bar(`${esc(m.name)} <small>${m.count}×</small>`, usd(m.cents), m.cents / top, "#257de0")).join("") || none("Nothing here.")}</section>
        </div>
      </div>
      <div class="side stick">
        <section class="card"><h2>${picked ? label(picked) : "Purchases"} <span>${shown.length}</span></h2><div class="txbox" data-keep="trend">${shown.slice(0, 200).map(x => `<div class="row"><button class="name" data-act="quick" data-id="${esc(x.id)}">${esc(x.name)}<small>&nbsp; ${fmtDay(x.date, { month: "short", day: "numeric" })}</small></button><b>${usd(sum(core.parts(x).filter(p => p.mine && (!pick || p.category === pick)), p => p.cents))}</b></div>`).join("") || none("Nothing here.")}</div></section>
      </div></div>`;
  },

  Car() {
    const blocks = S.cars.map(c => {
      const loan = S.accounts.find(a => a.id === c.account_id);
      const plan = loan ? core.debtPlan(data, loan.type, ui.carExtra * 100, "avalanche", loan.id) : null;
      const month = h => fmtDay(h.date, { month: "short", year: "2-digit" });
      return `<div class="bento"><section class="card hero s12"><div class="label">${esc(c.name)}, estimated value</div><div class="big">${usd(c.value_cents, false)}</div>
        <div class="stats"><div><span>Loan balance</span><b>${usd(c.owed_cents, false)}</b></div><div><span>Equity</span><b class="${c.equity_cents > 0 ? "pos" : ""}">${usd(c.equity_cents, false)}</b></div><div><span>Monthly payment</span><b>${loan?.payment_cents ? usd(loan.payment_cents) : "None"}</b></div></div></section>
        <section class="card s6"><h2>Value over time</h2>${c.history.length > 1 ? lines([{ name: "Value", values: c.history.map(h => h.value_cents), cls: "main" }], c.history.map(h => fmtDay(h.date)), "Car value", [month(c.history[0]), month(c.history.at(-1))]) : `<p class="sub">Add another value next month to see the trend.</p>`}<div class="actions"><button data-act="editCar" data-id="${c.id}">Update value or details</button></div></section>
        <section class="card s6"><h2>Pay it off sooner</h2>${plan?.loans.length ? payoffPlan(plan, ui.carExtra, "carExtra") : `<p class="sub">Attach a car loan to see this.</p>`}</section></div>`;
    });
    return head("Car", `<button class="primary" data-act="editCar">Add car</button>`) + (blocks.join("") || `<section class="card">Add your car to track its value against the loan.</section>`);
  },

  Loans() {
    const loans = S.accounts.filter(a => a.type === "student");
    const plan = core.debtPlan(data, "student", ui.extra * 100, ui.method), total = plan.owed_cents;
    const method = `<label class="f">Put the extra on<select id="method"><option value="avalanche" ${ui.method === "avalanche" ? "selected" : ""}>Highest rate first (costs least)</option><option value="snowball" ${ui.method === "snowball" ? "selected" : ""}>Smallest balance first (quicker wins)</option></select></label>`;
    return head("Student loans", `<button class="primary" data-act="editAccount" data-type="student">Add loan</button>`) + (loans.length ? `<div class="bento">
      <section class="card hero s12"><div class="label">Total owed</div><div class="big">${usd(total)}</div><div class="stats"><div><span>Average rate</span><b>${(sum(loans, l => l.balance_cents * (l.apr || 0)) / (total || 1)).toFixed(2)}%</b></div><div><span>Minimum per month</span><b>${usd(sum(loans, l => l.payment_cents || 0))}</b></div><div><span>Debt free</span><b>${plan.with_extra ? payoffDate(plan.with_extra.months) : "Unknown"}</b></div></div></section>
      <section class="card s6"><h2>Loans</h2>${loans.map(l => `<div class="row"><span>${esc(l.name)}<small>${l.apr ?? "?"}% APR, ${l.payment_cents ? usd(l.payment_cents) : "no"} minimum</small></span><span><b>${usd(l.balance_cents)}</b> <button class="link" data-act="editAccount" data-id="${esc(l.id)}">Edit</button></span></div>`).join("")}</section>
      <section class="card s6"><h2>Payoff plan</h2>${payoffPlan(plan, ui.extra, "extra", method)}<p class="sub">Estimates assume fixed rates and standard payments, not income-driven or forgiveness plans.</p></section></div>` : `<section class="card">No student loans yet. Connect your servicer or add one by hand.</section>`);
  },

  Goals() {
    return head("Goals", `<button class="primary" data-act="editGoal">New goal</button>`) + `<div class="bento">${S.goals.map(g => `<section class="card s4 goalcard"><h2>${esc(g.name)}</h2>${goalRing(g.saved_cents / (g.target_cents || 1))}<div class="num">${usd(g.saved_cents, false)} <span class="sub">of ${usd(g.target_cents, false)}</span></div>
      <p class="sub">${g.left_cents === 0 ? "Reached" : g.overdue ? `${usd(g.left_cents, false)} to go, target date passed` : `Save ${usd(g.monthly_needed_cents, false)} a month to reach it by ${fmtDay(g.target_date)}`}</p>
      <div class="actions"><button data-act="editGoal" data-id="${g.id}">Update</button><button data-act="del" data-kind="goal" data-id="${g.id}">Delete</button></div></section>`).join("") || `<section class="card s12">No goals yet.</section>`}</div>`;
  },

  Accounts() {
    const linked = !!data.simplefin;
    return head("Accounts", `<button data-act="editAccount">Add by hand</button> <button class="primary" data-act="${linked ? "sync" : "connect"}">${linked ? "Refresh bank data" : "Connect banks"}</button>`) + `<section class="card"><div class="scroll"><table class="acct"><tr><th>Account</th><th>Type</th><th class="n">Balance</th><th></th></tr>${S.accounts.map(a => `<tr><td>${esc(a.name)}<div class="sub">${esc(a.institution)}${a.linked ? `, connected${a.balance_date ? `, bank balance as of ${fmtDay(a.balance_date, { month: "short", day: "numeric" })}` : ""}` : a.moved ? ", estimated from payments" : ""}</div></td><td>${TYPES[a.type] || esc(a.type)}</td><td class="n">${DEBT.includes(a.type) ? "owe " : ""}${usd(a.balance_cents)}</td><td class="n"><button class="link" data-act="editAccount" data-id="${esc(a.id)}">Edit</button><button class="link" data-act="del" data-kind="account" data-id="${esc(a.id)}">Delete</button></td></tr>`).join("")}</table></div>
    <p class="sub">${linked ? (data.lastSync ? "Last refreshed " + esc(new Date(data.lastSync).toLocaleString("en-US")) : "Not refreshed yet") + `. ${bank.requestsLeft(data)} bank requests left today. Check each new account's type, and add loan rates and due dates with Edit.` : "No bank connection yet."}</p></section>
    <section class="card"><h2>This device</h2><p class="sub">A backup is a locked file that opens with your passcode. It carries your bank connection, so it also sets up your other devices. Restoring replaces what is on that device.</p><div class="actions">${linked ? `<button data-act="disconnect">Disconnect banks</button>` : ""}<button data-act="restore">Restore a backup</button><button data-act="backup">Save a backup</button><button data-act="erase">Erase this device</button></div></section>`;
  },
};


const NAV = ["Home", "Activity", "Recurring", "Trends", "Categories", "Car", "Loans", "Goals", "Accounts"];
const MORE = NAV.slice(4);  // behind "More" on a phone
const ICONS = {
  Home: "M3 11l9-7 9 7M5 10v10h14V10", Recurring: "M4 12a8 8 0 0114-5.3L20 9M20 4v5h-5M20 12a8 8 0 01-14 5.3L4 15M4 20v-5h5", Trends: "M4 4v16h16M7 15l4-5 3 3 5-7", More: "M5 12h.01M12 12h.01M19 12h.01", Activity: "M4 6h16M4 12h16M4 18h10", Categories: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  Car: "M4 16v-4l2-5h12l2 5v4M4 16h16M7 16v3M17 16v3", Loans: "M2 9l10-4 10 4-10 4zM7 11v5c3 2 7 2 10 0v-5", Goals: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 8a4 4 0 100 8 4 4 0 000-8z", Accounts: "M3 6h18v12H3zM3 10h18",
};

function render() {
  if (!S) return;
  hideTip();
  const kept = [...document.querySelectorAll("[data-keep]")].map(el => [el.dataset.keep, el.scrollTop]);
  const icon = v => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[v]}"/></svg><span>${v}</span>`;
  $("#nav").innerHTML = NAV.map(v => `<button class="${v === view ? "on" : ""} ${MORE.includes(v) ? "minor" : ""}" data-view="${v}" ${v === view ? 'aria-current="page"' : ""}>${icon(v)}</button>`).join("") +
    `<button class="more ${MORE.includes(view) ? "on" : ""}" data-act="more" aria-haspopup="menu">${icon("More")}</button>`;
  $("#view").innerHTML = (demo ? `<div class="banner"><b>Sample data.</b> Every number here is made up and nothing is saved.</div>` : "") + views[view]();
  for (const [key, top] of kept) { const el = document.querySelector(`[data-keep="${key}"]`); if (el) el.scrollTop = top; }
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
    ${t ? `<button data-pop="newcat" data-id="${esc(id)}"><i></i><span>+ New category</span></button>` : ""}</div>`, "menu");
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
  return `<p class="sub">This was a payment to:</p><div class="chips wrap">${debts.map(a => `<button class="chip ${t.pays === a.id ? "on" : ""}" data-pop="pays" data-id="${esc(t.id)}" data-account="${t.pays === a.id ? "" : esc(a.id)}">${esc(a.name)}</button>`).join("")}</div>`;
}
function quickMenu(id) {
  const t = data.transactions.find(x => x.id === id);
  if (!t) return closePop();
  popup(`<div class="pophead"><div><b>${esc(t.name)}</b><small>${fmtDay(t.date)} · ${usd(t.amount_cents)}</small></div><button class="x" data-pop="close" aria-label="Close">✕</button></div>
    <button class="catbtn wide" data-pop="menu" data-id="${esc(id)}" aria-haspopup="listbox"><i style="background:${catColor(t.category)}"></i><span>${esc(t.category)}</span><b aria-hidden="true">▾</b></button>
    ${payChips(t)}
    ${t.amount_cents < 0 && S.accounts.some(a => a.id === t.account_id && a.type === "credit") ? `<div class="popbtns"><button data-pop="byother" data-id="${esc(id)}" data-on="${t.byOther ? "" : "1"}">${t.byOther ? "I paid this after all" : "Someone else paid this card"}</button></div>` : ""}
    <div class="popbtns">${t.amount_cents > 0 ? (t.other ? `<button data-pop="mine" data-id="${esc(id)}">It was mine</button>` : `<button data-pop="theirs" data-id="${esc(id)}">Someone else bought this</button>`) + `<button data-pop="split" data-id="${esc(id)}">${t.splits ? "Change split" : "Split"}</button>` : ""}${canShare(t) ? `<button data-pop="repeat" data-id="${esc(id)}">Repeats</button>` : ""}<button class="danger" data-pop="delete" data-id="${esc(id)}">Delete</button></div>
    ${t.other ? `<p class="sub">Someone else's purchase. It does not count in your spending.</p>` : t.splits ? `<p class="sub">Your share is ${usd(core.mineCents(t))}.</p>` : ""}`);
}
function splitEditor(id) {
  const t = data.transactions.find(x => x.id === id), total = Math.abs(t.amount_cents);
  const kinds = [["who:", "Someone else (not mine)"], ...S.categories.filter(core.spending).map(c => ["cat:" + c, "Mine: " + c])];
  const line = (p = {}) => {
    const value = p.who != null ? "who:" : p.category ? "cat:" + p.category : "who:";
    return `<div class="part"><input name="amount" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" value="${p.cents ? dollars(p.cents) : ""}" aria-label="Amount"><select name="kind" aria-label="Whose">${kinds.map(([v, l]) => `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`;
  };
  popup(`<div class="pophead"><div><b>Split ${usd(total)}</b><small>${esc(t.name)}</small></div><button class="x" data-pop="back" data-id="${esc(id)}" aria-label="Back">✕</button></div>
    <form data-pop-form="split" data-id="${esc(id)}" data-total="${total}"><div id="parts">${(t.splits?.length ? t.splits : [{}]).map(line).join("")}</div>
    <div class="popbtns"><button type="button" data-pop="addpart">+ Part</button><button type="button" data-pop="half">Half is theirs</button></div>
    <p class="sub" id="rest"></p><p class="sub">Clear every amount and save to undo the split.</p><div class="actions"><button class="primary">Save split</button></div></form>`);
  restLine();
}
function restLine() {
  const f = $('#pop [data-pop-form="split"]');
  if (!f) return;
  const t = data.transactions.find(x => x.id === f.dataset.id);
  const rest = +f.dataset.total - sum([...f.querySelectorAll("[name=amount]")], i => Math.round((+i.value || 0) * 100));
  $("#rest").textContent = rest < 0 ? `${usd(-rest)} more than the purchase` : `${usd(rest)} stays yours, in ${t.category}`;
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
    if (!confirm("Delete this transaction?")) return;
    await post("delete", { kind: "transaction", id });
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
function dialog(title, fields, onSave) {
  const d = $("#dlg");
  d.innerHTML = `<form><h2>${title}</h2>${fields}<div class="actions"><button type="button" data-close>Cancel</button><button class="primary">Save</button></div></form>`;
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
      select("Money", "dir", [["out", "Spent"], ["in", "Received"]], "out") + select("Category", "category", S.categories.map(c => [c, c]), "Other") + select("Account", "account_id", accountOptions(), "cash"),
    f => post("transaction", { ...f, amount: f.dir === "in" ? -f.amount : +f.amount }));
  },
  import() {
    dialog("Import a bank or card CSV", select("Account", "account_id", accountOptions(), "cash") + `<label class="f">CSV file<input type="file" name="file" accept=".csv,text/csv" required></label>` +
      select("In this file, spending shows as", "sign", [["neg", "Negative amounts"], ["pos", "Positive amounts"]], "neg"),
    async (f, form) => {
      const out = await post("import", { account_id: f.account_id, positive_is_spending: f.sign === "pos", text: await form.file.files[0].text() });
      toast(`Added ${out.added} new transactions`);
    });
  },
  editAccount(el) {
    const a = S.accounts.find(x => x.id === el.dataset.id) || { type: el.dataset.type || "checking" };
    dialog(a.id ? "Edit account" : "Add account", field("Name", "name", a.name, "text", "required") + field("Bank or lender", "institution", a.institution) + select("Type", "type", Object.entries(TYPES), a.type) +
      field("Balance (for debts, what you owe)", "balance", dollars(a.balance_cents), "number", "required") + field("Interest rate, % APR", "apr", a.apr, "number") + field("Monthly payment", "payment", dollars(a.payment_cents), "number") + field("Next due date", "due_date", a.due_date, "date") +
      field("For loans and cards typed in by hand: payments show up on your bank statement as", "match", a.match, "text", 'placeholder="nelnet, ford credit"'),
    f => post("account", { ...f, id: a.id }));
  },
  editCar(el) {
    const c = S.cars.find(x => String(x.id) === el.dataset.id) || {};
    dialog(c.id ? "Update car" : "Add car", field("Car (year, make, model)", "name", c.name, "text", "required") + field("VIN (optional)", "vin", c.vin) +
      field("What it is worth today (check Kelley Blue Book or Edmunds)", "value", c.id ? dollars(c.value_cents) : "", "number") +
      select("Loan", "account_id", carLoans(), c.account_id || "") +
      `<fieldset id="newloan" hidden><legend>The loan</legend>${field("Lender", "lender", "")}${field("What you owe today", "loanBalance", "", "number", "min=0")}${field("Interest rate, % APR", "apr", "", "number", "min=0")}${field("Monthly payment", "payment", "", "number", "min=0")}${field("Next due date", "due_date", "", "date")}${field("Payments show up on your bank statement as", "match", "", "text", 'placeholder="ford credit, gm financial"')}</fieldset>`,
    f => post("car", { ...f, id: c.id, ...(f.account_id === "new" ? { loan: { institution: f.lender, balance: f.loanBalance, apr: f.apr, payment: f.payment, due_date: f.due_date, match: f.match } } : {}) }));
  },
  editGoal(el) {
    const g = S.goals.find(x => String(x.id) === el.dataset.id) || {};
    dialog(g.id ? "Update goal" : "New goal", field("Goal", "name", g.name, "text", "required") + field("Target amount", "target", dollars(g.target_cents), "number", "required min=1") + field("Saved so far", "saved", dollars(g.saved_cents ?? 0), "number") + field("Target date", "target_date", g.target_date, "date", "required"),
    f => post("goal", { ...f, id: g.id }));
  },
  editCategory(el, txId) {
    const c = data.categories.find(x => x.name === el.dataset.name);
    const swatches = `<div class="swatches">${core.SWATCHES.map((s, i) => `<label><input type="radio" name="color" value="${s}" aria-label="Color ${i + 1}" ${s === (c?.color || core.SWATCHES[0]) ? "checked" : ""}><i style="background:${s}"></i></label>`).join("")}</div>`;
    dialog(c ? "Edit category" : "New category", field("Name", "name", c?.name, "text", `required maxlength="30" ${c?.name === "Other" ? "readonly" : ""}`) + swatches +
      field("Words that belong here (commas between)", "words", c?.words.join(", "), "text", 'placeholder="sheetz, wawa, shell"') +
      (c && c.name !== "Other" ? `<button type="button" class="link danger" data-act="removeCategory" data-name="${esc(c.name)}">Delete this category</button>` : ""),
    async f => {
      await post("category", { ...f, old: c?.name });
      if (txId) await post("categorize", { id: txId, category: f.name.trim(), remember: true });
    });
  },
  async removeCategory(el) {
    if (!confirm(`Delete ${el.dataset.name}? Its purchases move to Other.`)) return;
    await post("removeCategory", { name: el.dataset.name });
    $("#dlg").close();
    load();
  },
  async forget(el) {
    await post("forget", { match: el.dataset.match });
    load();
  },
  quick(el) { anchor = el.getBoundingClientRect(); quickMenu(el.dataset.id); },
  catMenu(el) { anchor = el.getBoundingClientRect(); catMenu(el.dataset.id); },
  bulkCat(el) { anchor = el.getBoundingClientRect(); catMenu(null); },
  bulkNone() { ui.sel.clear(); render(); },
  async whose(el) {
    const { id } = el.dataset, value = +el.dataset.share;
    if (custom(id) && !confirm("Replace the split you made on this purchase?")) return;
    await batch(() => setShare(id, value));
  },
  async bulkShare(el) {
    const value = +el.dataset.share, ids = [...ui.sel].filter(id => canShare(data.transactions.find(x => x.id === id)));
    if (!ids.length) return toast("Income and transfers cannot be shared.");
    const n = ids.filter(custom).length;
    if (n && !confirm(`Replace the split you made on ${n} of these?`)) return;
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
    dialog("Someone else paid this card", field("How much", "amount", "", "number", "required min=0.01") + field("When", "date", today(), "date", "required"),
      f => post("otherPaid", { ...f, account: el.dataset.account }));
  },
  editRecurring(el) { repeatDialog(S.recurring.find(r => r.match === el.dataset.match)); },
  async stopRecurring(el) {
    await post("stopRecurring", { match: el.dataset.match });
    await load();
    toast("Removed. You can put it back at the bottom of the page.");
  },
  async restoreRecurring(el) {
    await post("restoreRecurring", { match: el.dataset.match });
    await load();
  },
  more(el) {
    anchor = el.getBoundingClientRect();
    popup(`<div class="vmenu">${MORE.map(v => `<button data-pop="go" data-to="${v}"><span>${v}</span></button>`).join("")}</div>`, "menu");
  },
  async del(el) {
    if (!confirm("Delete this " + el.dataset.kind + "?")) return;
    await post("delete", { kind: el.dataset.kind, id: el.dataset.id });
    load();
  },
  async sync() {
    if (!data.simplefin) return;
    toast("Getting bank data…");
    // refresh() changes the data only after every reply has arrived, so edits made meanwhile are kept.
    const mine = data;
    let errors;
    try { errors = await bank.refresh(mine); }
    catch (e) {
      if (data !== mine) return;
      await save();  // requests already made still count toward the daily limit
      return toast(navigator.onLine ? e.message : "You are offline. Showing saved data.");
    }
    if (data !== mine) return toast("Something changed while refreshing. Refresh again.");
    await save();
    await load();
    toast(errors.length ? errors.join("; ") : "Up to date");
  },
  connect() {
    if (demo) return toast("Banks cannot be connected while looking at sample data.");
    dialog("Connect banks", `<ol><li>Sign up at <a href="https://beta-bridge.simplefin.org" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">SimpleFIN Bridge</a> ($15 a year) and add your banks there.</li><li>There, create a setup token for this app and copy it.</li><li>Paste it below. It works only once.</li></ol><label class="f">Setup token<input name="token" required autocomplete="off" spellcheck="false"></label>`,
      async f => {
        data.simplefin = await bank.claim(f.token);
        await save();  // the token is spent, so keep the link before doing anything else
        await actions.sync();
      });
  },
  async disconnect() {
    if (!confirm("Remove the bank connection from this device? Saved transactions stay.")) return;
    data.simplefin = null;
    await save();
    await load();
  },
  async backup() {
    if (demo) return toast("Sample data cannot be backed up.");
    const url = URL.createObjectURL(new Blob([JSON.stringify(await vault.seal(keys, data))], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `ledger-backup-${today()}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  restore() {
    dialog("Restore a backup", `<label class="f">Backup file<input type="file" name="file" accept=".json,application/json" required></label><label class="f">Passcode of that backup<input name="passcode" type="password" required></label>`,
      async (f, form) => {
        const box = JSON.parse(await form.file.files[0].text());
        const opened = await vault.open(f.passcode, box);
        await vault.saveBox(box);
        ({ keys, data } = opened);
        core.upgrade(data);
        demo = false;
      });
  },
  async erase() {
    if (!confirm("Erase everything saved on this device? Without a backup it cannot be brought back.")) return;
    await vault.eraseBox();
    await start();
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
  let el;
  if ((el = hit("[data-pop]"))) return popClick(el);
  if (e.target === $("#pop")) return closePop();  // a click outside the menu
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
  if ((el = hit("[data-boardcat]"))) { ui.boardCat = el.dataset.boardcat; return render(); }
  if ((el = hit("[data-tab]"))) { ui.view = el.dataset.tab; return render(); }
  if ((el = hit("[data-acct]"))) { ui.acct = ui.acct === el.dataset.acct ? "" : el.dataset.acct; return render(); }
  if ((el = hit("[data-sort]"))) { const k = el.dataset.sort; ui.dir = ui.sort === k ? -ui.dir : k === "date" || k === "amount" ? -1 : 1; ui.sort = k; return render(); }
  if ((el = hit("[data-act]"))) return actions[el.dataset.act](el);
  if ((el = hit("[data-month]"))) { if (el.dataset.month) { ui.month = el.dataset.month; render(); } return; }
  if ((el = hit("[data-filter]"))) { ui.cat = el.dataset.filter; return render(); }
  if ((el = hit("[data-pick]"))) { Object.assign(ui, { cat: el.dataset.pick, view: "All", acct: "", q: "" }); view = "Activity"; scrollTo(0, 0); render(); }
});
document.addEventListener("change", async e => {
  const el = e.target;
  if (el.id === "month") ui.month = el.value;
  else if (el.id === "extra") ui.extra = +el.value;
  else if (el.id === "carExtra") ui.carExtra = +el.value;
  else if (el.id === "method") ui.method = el.value;
  else if (el.id === "boardExtra") ui.boardExtra = +el.value;
  else if (el.id === "from" || el.id === "to") { if (!el.value) return; ui[el.id] = el.value; ui.bucket = ""; }
  else if (el.dataset.sel) {
    if (el.dataset.sel !== "all") el.checked ? ui.sel.add(el.dataset.sel) : ui.sel.delete(el.dataset.sel);
    else ui.sel = new Set(el.checked ? rows().map(t => t.id) : []);
    render();
    return document.querySelector(`[data-sel="${CSS.escape(el.dataset.sel)}"]`)?.focus();
  }
  else if (el.dataset.budget) { await post("budget", { category: el.dataset.budget, amount: el.value }); return load(); }
  else return;
  render();
});
document.addEventListener("input", e => {
  if (e.target.closest("#parts")) return restLine();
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
