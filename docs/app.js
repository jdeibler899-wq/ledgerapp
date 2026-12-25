import * as core from "./core.js";
import * as bank from "./simplefin.js";
import * as vault from "./vault.js";
import { sample } from "./sample.js";

let S = null;
let data = null, keys = null, demo = false;  // the decrypted data lives only in memory
let view = "Overview";
const ui = { month: null, q: "", cat: "", extra: 100, method: "avalanche", carExtra: 100 };
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (c, cents = true) => (c < 0 ? "−$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const dollars = c => (c === null || c === undefined ? "" : (c / 100).toFixed(2));
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
const day = s => new Date(s + "T12:00:00");
const today = core.today;
const fmtDay = s => day(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const monthName = (m, o = { month: "long", year: "numeric" }) => day(m + "-01").toLocaleDateString("en-US", o);
const DEBT = ["credit", "auto", "student", "loan"];
const TYPES = { checking: "Checking", savings: "Savings", cash: "Cash", investment: "Investment", credit: "Credit card", auto: "Car loan", student: "Student loan", loan: "Other loan" };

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

// The screens ask for things by name; the answers come from the data on this device.
function read(path) {
  const [name, query] = path.split("?"), q = new URLSearchParams(query);
  const reads = {
    accounts: () => [...data.accounts].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)),
    transactions: () => [...data.transactions].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)),
    summary: () => core.summary(data, q.get("month")),
    cars: () => core.cars(data),
    goals: () => core.goals(data),
    bills: () => core.bills(data),
    categories: () => core.CATEGORIES,
    networth: () => core.netWorth(data),
    debts: () => core.debtPlan(data, q.get("type") || "student", core.cents(q.get("extra")), q.get("method") || "avalanche", q.get("account")),
  };
  return reads[name]();
}
const api = async path => read(path);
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
  $("#rail").hidden = true;
  $("#dlg").close();
  $("#view").innerHTML = `<div class="panel login"><h1>My Budget</h1>${html}</div>`;
};
async function start() {
  data = keys = null;
  demo = false;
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
    await load();
    // Fetch fresh bank data when the app is opened, at most once an hour.
    if (data.simplefin && Date.now() - (data.lastSync || 0) > 3600e3) await actions.sync();
  },
};

async function load() {
  const [accounts, transactions, cars, goals, bills, categories, worth] = ["accounts", "transactions", "cars", "goals", "bills", "categories", "networth"].map(read);
  S = { accounts, transactions, cars, goals, bills, categories, worth };
  const months = allMonths();
  if (!months.includes(ui.month)) ui.month = months[0];
  $("#rail").hidden = false;
  await render();
}

/* ---------- shared ---------- */
const allMonths = () => [...new Set([today().slice(0, 7), ...S.transactions.map(t => t.date.slice(0, 7))])].sort().reverse();
const inMonth = m => S.transactions.filter(t => t.date.startsWith(m));
const spentIn = list => sum(list.filter(t => t.category !== "Income" && t.category !== "Transfer"), t => t.amount_cents);
function payoffDate(months) {
  const d = day(today());
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

/* ---------- charts ---------- */
function columns(data) {
  const max = Math.max(1, ...data.flatMap(d => [d.in, d.out])), step = 520 / data.length;
  const bar = (x, v, color, label) => `<rect x="${x}" y="${150 - Math.max(0, v) / max * 140}" width="18" height="${Math.max(0, v) / max * 140}" fill="var(${color})"><title>${label}: ${usd(v)}</title></rect>`;
  return `<svg viewBox="0 0 520 170" role="img" aria-label="Income and spending by month"><line x1="0" x2="520" y1="150" y2="150" stroke="var(--line)"/>${data.map((d, i) => {
    const x = i * step + step / 2;
    return bar(x - 20, d.in, "--accent", "Income") + bar(x + 2, d.out, "--ink", "Spending") + `<text x="${x}" y="165" text-anchor="middle">${esc(d.label)}</text>`;
  }).join("")}</svg><div class="sub"><span class="key" style="background:var(--accent)"></span>Income <span class="key" style="background:var(--ink);margin-left:8px"></span>Spending</div>`;
}
function line(points) {
  if (points.length < 2) return `<p class="sub">Add another value next month to see the trend.</p>`;
  const vals = points.map(p => p.value_cents), lo = Math.min(...vals) * 0.98, hi = Math.max(...vals) * 1.02;
  const xy = points.map((p, i) => [30 + i * 460 / (points.length - 1), 120 - (p.value_cents - lo) / (hi - lo || 1) * 110]);
  return `<svg viewBox="0 0 520 145" role="img" aria-label="Car value over time"><polyline fill="none" stroke="var(--ink)" stroke-width="2" points="${xy.join(" ")}"/>${xy.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="var(--ink)"><title>${esc(fmtDay(points[i].date))}: ${usd(points[i].value_cents, false)}</title></circle><text x="${p[0]}" y="140" text-anchor="middle">${esc(monthName(points[i].date.slice(0, 7), { month: "short" }))}</text>`).join("")}</svg>`;
}
const meter = (pct, over) => `<div class="bar"><i class="${over ? "over" : ""}" style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>`;
const figures = items => `<div class="figures">${items.map(([label, value, sub = "", cls = ""]) => `<div class="figure"><div class="label">${label}</div><div class="value ${cls}">${value}</div><div class="sub">${sub}</div></div>`).join("")}</div>`;
const head = (title, right = "") => `<div class="head"><h1>${title}</h1><div>${right}</div></div>`;
const monthPicker = () => `<select id="month" aria-label="Month">${allMonths().map(m => `<option value="${m}" ${m === ui.month ? "selected" : ""}>${monthName(m)}</option>`).join("")}</select>`;

/* ---------- views ---------- */
const views = {
  async Overview() {
    const months = allMonths().slice(0, 6).reverse();
    const [s, ...trend] = await Promise.all([ui.month, ...months].map(m => api("summary?month=" + m)));
    const spent = s.categories.filter(c => c.spent_cents > 0), top = spent[0]?.spent_cents || 1, w = S.worth;
    return head("Overview", monthPicker()) + figures([
      ["Net worth", usd(w.net_cents, false), `${usd(w.assets_cents, false)} owned, ${usd(w.debts_cents, false)} owed`],
      ["Income", usd(s.income_cents), monthName(ui.month), "pos"],
      ["Spent", usd(s.spent_cents), monthName(ui.month)],
      ["Left over", usd(s.left_cents), "Income minus spending", s.left_cents > 0 ? "pos" : ""]]) +
    `<div class="grid"><section class="panel c7"><h2>Where it went</h2>${spent.map(c => {
      const over = c.budget_cents && c.spent_cents > c.budget_cents;
      return `<div class="cat"><div><span>${esc(c.category)}</span><span>${usd(c.spent_cents)} <span class="sub">${over ? usd(c.spent_cents - c.budget_cents) + " over" : Math.round(c.spent_cents / s.spent_cents * 100) + "%"}</span></span></div>${meter(c.spent_cents / top * 100, over)}</div>`;
    }).join("") || `<p class="sub">No spending recorded yet.</p>`}</section>
    <div class="stack"><section class="panel"><h2>Income and spending</h2>${columns(trend.map(t => ({ label: monthName(t.month, { month: "short" }), in: t.income_cents, out: t.spent_cents })))}</section>
    <section class="panel"><h2>Coming up</h2>${S.bills.map(a => `<div class="row"><span>${esc(a.name)} <span class="sub">due ${fmtDay(a.due_date)}</span></span><b>${usd(a.payment_cents)}</b></div>`).join("") || `<p class="sub">No upcoming payments.</p>`}</section></div></div>`;
  },

  async Transactions() {
    const q = ui.q.toLowerCase();
    const list = inMonth(ui.month).filter(t => (!ui.cat || t.category === ui.cat) && t.name.toLowerCase().includes(q));
    const acct = Object.fromEntries(S.accounts.map(a => [a.id, a.name]));
    return head("Transactions", `<button data-act="import">Import CSV</button> <button class="primary" data-act="addTx">Add transaction</button>`) + `<section class="panel">
      <div class="tools">${monthPicker()}<select id="cat" aria-label="Category"><option value="">All categories</option>${S.categories.map(c => `<option ${c === ui.cat ? "selected" : ""}>${c}</option>`).join("")}</select><input id="q" type="search" placeholder="Search" aria-label="Search" value="${esc(ui.q)}"></div>
      <div class="sub">${list.length} transactions, ${usd(spentIn(list))} spent</div>
      <div class="scroll"><table class="tx"><tr><th>Date</th><th>Description</th><th>Account</th><th>Category</th><th class="n">Amount</th><th></th></tr>
      ${list.map(t => `<tr><td class="n" style="text-align:left">${fmtDay(t.date)}</td><td>${esc(t.name)}${t.pending ? ' <span class="sub">pending</span>' : ""}</td><td class="sub">${esc(acct[t.account_id] || "Cash")}</td>
      <td><select data-tx="${esc(t.id)}" aria-label="Category">${S.categories.map(c => `<option ${c === t.category ? "selected" : ""}>${c}</option>`).join("")}</select></td>
      <td class="n ${t.category === "Income" ? "pos" : ""}">${t.amount_cents < 0 ? "+" + usd(-t.amount_cents) : usd(t.amount_cents)}</td><td><button class="link" data-act="del" data-kind="transaction" data-id="${esc(t.id)}" aria-label="Delete">✕</button></td></tr>`).join("")}</table></div></section>`;
  },

  async Budgets() {
    const s = await api("summary?month=" + ui.month);
    const by = Object.fromEntries(s.categories.map(c => [c.category, c]));
    return head("Budgets", monthPicker()) + `<section class="panel"><h2>Monthly limits. Clear a box to remove its limit.</h2>${S.categories.filter(c => c !== "Income" && c !== "Transfer").map(c => {
      const a = by[c]?.spent_cents || 0, l = by[c]?.budget_cents, over = l && a > l;
      return `<div class="cat"><div style="align-items:center"><span style="flex:1">${c}</span><span class="${over ? "" : "sub"}">${usd(a)}${l ? (over ? `, <b>${usd(a - l)} over</b>` : `, ${usd(l - a)} left`) : " spent"}</span><input type="number" min="0" step="0.01" style="width:100px" data-budget="${c}" value="${dollars(l)}" placeholder="No limit" aria-label="${c} limit"></div>${l ? meter(a / l * 100, over) : ""}</div>`;
    }).join("")}</section>`;
  },

  async Car() {
    const extra = Math.round(ui.carExtra * 100);
    const blocks = await Promise.all(S.cars.map(async c => {
      const loan = S.accounts.find(a => a.id === c.account_id);
      const plan = loan ? await api(`debts?type=${loan.type}&account=${encodeURIComponent(loan.id)}&extra=${ui.carExtra}`) : null;
      const base = plan?.loans.length ? plan.minimum_only : null, fast = base ? plan.with_extra : null;
      return figures([[esc(c.name), usd(c.value_cents, false), "Estimated value"],
        ["Loan balance", usd(c.owed_cents, false), loan ? `${loan.apr ?? "?"}% APR` : "No loan attached"],
        ["Equity", usd(c.equity_cents, false), "Value minus loan", c.equity_cents > 0 ? "pos" : ""],
        ["Monthly payment", loan?.payment_cents ? usd(loan.payment_cents) : "None", base ? `Paid off ${payoffDate(base.months)}` : ""]]) +
      `<div class="grid" style="margin-bottom:12px"><section class="panel c7"><h2>Value over time</h2>${line(c.history)}<div class="actions"><button data-act="editCar" data-id="${c.id}">Update value or details</button></div></section>
      <section class="panel c5"><h2>Pay it off sooner</h2>${base && fast ? `<label class="f">Extra each month ($)<input type="number" min="0" id="carExtra" value="${extra / 100}"></label><div class="row"><span>Paid off</span><b>${payoffDate(fast.months)}, ${base.months - fast.months} months sooner</b></div><div class="row"><span>Interest saved</span><b class="pos">${usd(base.interest_cents - fast.interest_cents)}</b></div>` : `<p class="sub">Attach a loan with a rate and a monthly payment to see this.</p>`}</section></div>`;
    }));
    return head("Car", `<button class="primary" data-act="editCar">Add car</button>`) + (blocks.join("") || `<section class="panel">Add your car to track its value against the loan.</section>`);
  },

  async "Student loans"() {
    const loans = S.accounts.filter(a => a.type === "student");
    const plan = await api(`debts?type=student&extra=${ui.extra}&method=${ui.method}`);
    const base = plan.minimum_only, fast = plan.with_extra, total = plan.owed_cents;
    return head("Student loans", `<button class="primary" data-act="editAccount" data-type="student">Add loan</button>`) + (loans.length ? figures([["Total owed", usd(total)],
      ["Average rate", (sum(loans, l => l.balance_cents * (l.apr || 0)) / (total || 1)).toFixed(2) + "%", "Weighted by balance"],
      ["Minimum per month", usd(sum(loans, l => l.payment_cents || 0))],
      ["Debt free", fast ? payoffDate(fast.months) : "Never", fast ? "With the extra below" : "Payments do not cover interest"]]) +
    `<div class="grid"><section class="panel c7"><h2>Loans</h2>${loans.map(l => `<div class="row"><span>${esc(l.name)}<br><span class="sub">${l.apr ?? "?"}% APR, ${l.payment_cents ? usd(l.payment_cents) : "no"} minimum</span></span><span><b>${usd(l.balance_cents)}</b> <button class="link" data-act="editAccount" data-id="${esc(l.id)}">Edit</button></span></div>`).join("")}</section>
    <section class="panel c5"><h2>Payoff plan</h2><label class="f">Extra each month ($)<input type="number" min="0" id="extra" value="${ui.extra}"></label>
    <label class="f">Put the extra on<select id="method"><option value="avalanche" ${ui.method === "avalanche" ? "selected" : ""}>Highest rate first (costs least)</option><option value="snowball" ${ui.method === "snowball" ? "selected" : ""}>Smallest balance first (quicker wins)</option></select></label>
    ${base && fast ? `<div class="row"><span>Minimums, rolled forward</span><b>${payoffDate(base.months)}</b></div><div class="row"><span>With extra</span><b>${payoffDate(fast.months)}</b></div><div class="row"><span>Interest saved</span><b class="pos">${usd(base.interest_cents - fast.interest_cents)}</b></div>` : `<p class="sub">Add a rate and a payment to each loan.</p>`}
    <p class="sub">Estimates assume fixed rates and standard payments, not income-driven or forgiveness plans.</p></section></div>` : `<section class="panel">No student loans yet. Connect your servicer or add one by hand.</section>`);
  },

  async Goals() {
    return head("Goals", `<button class="primary" data-act="editGoal">New goal</button>`) + `<div class="grid">${S.goals.map(g => `<section class="panel c4"><h2>${esc(g.name)}</h2><div class="value">${usd(g.saved_cents, false)} <span class="sub">of ${usd(g.target_cents, false)}</span></div>${meter(g.saved_cents / (g.target_cents || 1) * 100)}
      <p class="sub">${g.left_cents === 0 ? "Reached" : g.overdue ? `${usd(g.left_cents, false)} to go, target date passed` : `Save ${usd(g.monthly_needed_cents, false)} a month to reach it by ${fmtDay(g.target_date)}`}</p>
      <div class="actions"><button data-act="editGoal" data-id="${g.id}">Update</button><button data-act="del" data-kind="goal" data-id="${g.id}">Delete</button></div></section>`).join("") || `<section class="panel c12">No goals yet.</section>`}</div>`;
  },

  async Accounts() {
    const linked = !!data.simplefin;
    return head("Accounts", `<button data-act="editAccount">Add by hand</button> <button class="primary" data-act="${linked ? "sync" : "connect"}">${linked ? "Refresh bank data" : "Connect banks"}</button>`) + `<section class="panel"><div class="scroll"><table class="acct"><tr><th>Account</th><th>Type</th><th class="n">Balance</th><th></th></tr>${S.accounts.map(a => `<tr><td>${esc(a.name)}<div class="sub">${esc(a.institution)}${a.linked ? ", linked" : ""}</div></td><td>${TYPES[a.type] || esc(a.type)}</td><td class="n">${DEBT.includes(a.type) ? "owe " : ""}${usd(a.balance_cents)}</td><td class="n"><button class="link" data-act="editAccount" data-id="${esc(a.id)}">Edit</button><button class="link" data-act="del" data-kind="account" data-id="${esc(a.id)}">Delete</button></td></tr>`).join("")}</table></div>
    <p class="sub">${linked ? (data.lastSync ? "Last refreshed " + esc(new Date(data.lastSync).toLocaleString("en-US")) : "Not refreshed yet") + `. ${bank.requestsLeft(data)} bank requests left today. Check each new account's type, and add loan rates and due dates with Edit.` : "No bank connection yet."}</p></section>
    <section class="panel" style="margin-top:12px"><h2>This device</h2><p class="sub">A backup is a locked file that opens with your passcode. It carries your bank connection, so it also sets up your other devices. Restoring replaces what is on that device.</p><div class="actions">${linked ? `<button data-act="disconnect">Disconnect banks</button>` : ""}<button data-act="restore">Restore a backup</button><button data-act="backup">Save a backup</button><button data-act="erase">Erase this device</button></div></section>`;
  },
};

let drawing = 0;
async function render() {
  if (!S) return;
  const name = view;
  $("#nav").innerHTML = Object.keys(views).map(v => `<button class="${v === name ? "on" : ""}" data-view="${v}">${v}</button>`).join("");
  const mine = ++drawing, html = await views[name]();
  if (mine === drawing && S) $("#view").innerHTML = (demo ? `<div class="banner"><b>Sample data.</b> Every number here is made up and nothing is saved.</div>` : "") + html;  // ignore a slower, older draw
}

/* ---------- forms ---------- */
const field = (label, name, value = "", type = "text", extra = "") => `<label class="f">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${type === "number" ? 'step="0.01"' : ""} ${extra}></label>`;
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
      field("Balance (for debts, what you owe)", "balance", dollars(a.balance_cents), "number", "required") + field("Interest rate, % APR", "apr", a.apr, "number") + field("Monthly payment", "payment", dollars(a.payment_cents), "number") + field("Next due date", "due_date", a.due_date, "date"),
    f => post("account", { ...f, id: a.id }));
  },
  editCar(el) {
    const c = S.cars.find(x => String(x.id) === el.dataset.id) || {};
    dialog(c.id ? "Update car" : "Add car", field("Car (year, make, model)", "name", c.name, "text", "required") + field("VIN (optional)", "vin", c.vin) +
      field("What it is worth today (check Kelley Blue Book or Edmunds)", "value", c.id ? dollars(c.value_cents) : "", "number") +
      select("Loan", "account_id", [["", "No loan"], ...S.accounts.filter(a => a.type === "auto" || a.type === "loan").map(a => [a.id, a.name])], c.account_id || ""),
    f => post("car", { ...f, id: c.id }));
  },
  editGoal(el) {
    const g = S.goals.find(x => String(x.id) === el.dataset.id) || {};
    dialog(g.id ? "Update goal" : "New goal", field("Goal", "name", g.name, "text", "required") + field("Target amount", "target", dollars(g.target_cents), "number", "required min=1") + field("Saved so far", "saved", dollars(g.saved_cents ?? 0), "number") + field("Target date", "target_date", g.target_date, "date", "required"),
    f => post("goal", { ...f, id: g.id }));
  },
  async del(el) {
    if (!confirm("Delete this " + el.dataset.kind + "?")) return;
    await post("delete", { kind: el.dataset.kind, id: el.dataset.id });
    await load();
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
    await load();
  },
  async lock() { await start(); },
};

document.addEventListener("click", e => {
  const tab = e.target.closest("[data-view]");
  if (tab) { view = tab.dataset.view; return render(); }
  const el = e.target.closest("[data-act]");
  if (el) actions[el.dataset.act](el);
});
document.addEventListener("change", async e => {
  const el = e.target;
  if (el.id === "month") ui.month = el.value;
  else if (el.id === "cat") ui.cat = el.value;
  else if (el.id === "extra") ui.extra = Math.max(0, +el.value || 0);
  else if (el.id === "carExtra") ui.carExtra = Math.max(0, +el.value || 0);
  else if (el.id === "method") ui.method = el.value;
  else if (el.dataset.budget) { await post("budget", { category: el.dataset.budget, amount: el.value }); return load(); }
  else if (el.dataset.tx) {
    await post("categorize", { id: el.dataset.tx, category: el.value, remember: true });
    toast("Saved. Future ones with this name will match.");
    return load();
  } else return;
  render();
});
document.addEventListener("input", async e => {
  if (e.target.id !== "q") return;
  ui.q = e.target.value;
  await render();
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

// Lock after ten minutes in the background.
let hidden = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hidden = Date.now();
  else if (hidden && data && !demo && Date.now() - hidden > 600e3) start();
});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
start();
