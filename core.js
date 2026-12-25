// Data rules and money math. No screens or network here, so it can be tested on its own.
// Money is whole cents. A positive transaction amount is money out, negative is money in.
// An account balance is what you have (bank) or what you owe (card and loans).

export const DEBT = ["credit", "auto", "student", "loan"];
export const CATEGORIES = ["Housing", "Groceries", "Dining", "Transportation", "Car payment", "Student loans",
  "Utilities", "Shopping", "Entertainment", "Health", "Travel", "Subscriptions", "Fees & interest", "Other",
  "Income", "Transfer"];
const spending = c => c !== "Income" && c !== "Transfer";

export const emptyData = () => ({ version: 1, accounts: [], transactions: [], budgets: {}, rules: {}, goals: [], cars: [], removed: [], simplefin: null, lastSync: null, requests: [] });
export const newId = () => crypto.randomUUID();
export const today = () => isoDay(new Date());
export const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function cents(value) {
  let t = String(value ?? "").trim().replace(/[$,]/g, "");
  if (/^\(.*\)$/.test(t)) t = "-" + t.slice(1, -1);
  if (t === "") return 0;
  const m = /^([+-])?(\d*)(?:\.(\d*))?$/.exec(t);
  if (!m || !(m[2] || m[3])) throw new Error("Not a number: " + value);
  const frac = (m[3] || "") + "000";
  const n = Number(m[2] || 0) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
  if (n > 1e12) throw new Error("Number out of range: " + value);
  return m[1] === "-" ? -n : n;
}

export function parseDay(text) {
  const t = String(text).trim();
  let y, m, d, x;
  if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t))) [m, d, y] = [+x[1], +x[2], x[3].length === 2 ? 2000 + +x[3] : +x[3]];
  else throw new Error("Unrecognised date: " + text);
  const date = new Date(y, m - 1, d, 12);
  if (date.getMonth() !== m - 1 || date.getDate() !== d) throw new Error("Unrecognised date: " + text);
  return isoDay(date);
}

/* ---------- categories ---------- */
const KEYWORDS = [
  ["Transfer", ["transfer", "payment thank you", "credit card payment", "card payment", "autopay payment"]],
  ["Groceries", ["grocery", "kroger", "aldi", "trader joe", "safeway", "publix", "meijer"]],
  ["Dining", ["coffee", "starbucks", "mcdonald", "pizza", "restaurant", "doordash", "chipotle", "burger", "taco"]],
  ["Transportation", ["gas", "shell", "speedway", "uber", "lyft", "parking"]],
  ["Subscriptions", ["netflix", "spotify", "hulu", "streaming", "subscription"]],
  ["Student loans", ["student", "nelnet", "mohela", "aidvantage", "edfinancial"]],
  ["Utilities", ["electric", "water", "internet", "comcast", "verizon", "at&t", "t-mobile"]],
  ["Housing", ["rent", "mortgage"]],
  ["Shopping", ["amazon", "target", "walmart", "store"]],
];
// Words must match from their start, so "rent" never matches "current".
export function guess(name, amount) {
  const padded = " " + name.toLowerCase().replace(/[^\p{L}\p{N}&-]+/gu, " ") + " ";
  for (const [category, words] of KEYWORDS) if (words.some(w => padded.includes(" " + w))) return category;
  return amount < 0 ? "Income" : "Other";
}
export function applyRules(data, name, fallback) {
  const lower = name.toLowerCase();
  const match = Object.keys(data.rules).sort((a, b) => b.length - a.length).find(k => lower.includes(k));
  return match ? data.rules[match] : fallback;
}

/* ---------- math ---------- */
export function summary(data, month) {
  let income = 0, spent = 0;
  const by = {};
  for (const t of data.transactions) {
    if (!t.date.startsWith(month)) continue;
    if (t.category === "Income") income -= t.amount_cents;
    else if (spending(t.category)) { spent += t.amount_cents; by[t.category] = (by[t.category] || 0) + t.amount_cents; }
  }
  const categories = [...new Set([...Object.keys(by), ...Object.keys(data.budgets)])]
    .map(c => ({ category: c, spent_cents: by[c] || 0, budget_cents: data.budgets[c] ?? null }))
    .sort((a, b) => b.spent_cents - a.spent_cents);
  return { month, income_cents: income, spent_cents: spent, left_cents: income - spent, categories };
}

const latestValue = car => car.history.at(-1)?.value_cents || 0;
export function cars(data) {
  return data.cars.map(c => {
    const owed = data.accounts.find(a => a.id === c.account_id)?.balance_cents || 0, value = latestValue(c);
    return { ...c, value_cents: value, owed_cents: owed, equity_cents: value - owed };
  });
}
export function netWorth(data) {
  let assets = 0, debts = 0;
  for (const a of data.accounts) DEBT.includes(a.type) ? (debts += a.balance_cents) : (assets += a.balance_cents);
  assets += data.cars.reduce((t, c) => t + latestValue(c), 0);
  return { assets_cents: assets, debts_cents: debts, net_cents: assets - debts };
}

// Every loan gets its minimum. The extra, plus minimums freed by finished loans, goes to one target.
// Returns null when the payments never clear the debt. Monthly interest, so an estimate.
export function payoff(loans, extra = 0, method = "avalanche") {
  const L = loans.map(l => ({ bal: Math.max(0, l.balance_cents), rate: (l.apr || 0) / 1200, min: l.payment_cents || 0 }));
  const budget = L.reduce((t, l) => t + l.min, 0) + Math.max(0, extra);
  let months = 0, interest = 0;
  while (L.some(l => l.bal > 0)) {
    if (++months > 600) return null;
    for (const l of L) if (l.bal > 0) { const i = Math.round(l.bal * l.rate); l.bal += i; interest += i; }
    let pool = budget;
    for (const l of L) { const p = Math.max(0, Math.min(l.min, l.bal, pool)); l.bal -= p; pool -= p; }
    for (const l of L.filter(l => l.bal > 0).sort((a, b) => method === "avalanche" ? b.rate - a.rate : a.bal - b.bal)) {
      const p = Math.min(l.bal, pool); l.bal -= p; pool -= p;
    }
  }
  return { months, interest_cents: interest };
}
export function debtPlan(data, type, extra, method, account) {
  const loans = data.accounts.filter(a => a.type === type && a.balance_cents > 0 && (!account || a.id === account));
  return { loans, owed_cents: loans.reduce((t, l) => t + l.balance_cents, 0), minimum_only: payoff(loans, 0, method), with_extra: payoff(loans, extra, method) };
}
export function goals(data, now = today()) {
  return [...data.goals].sort((a, b) => a.target_date.localeCompare(b.target_date)).map(g => {
    const left = Math.max(0, g.target_cents - g.saved_cents), overdue = left > 0 && g.target_date < now;
    const months = Math.max(1, (+g.target_date.slice(0, 4) - +now.slice(0, 4)) * 12 + +g.target_date.slice(5, 7) - +now.slice(5, 7));
    return { ...g, left_cents: left, overdue, monthly_needed_cents: !left || overdue ? 0 : Math.ceil(left / months) };
  });
}
export const bills = (data, now = today()) => data.accounts.filter(a => a.payment_cents > 0 && a.due_date >= now).sort((a, b) => a.due_date.localeCompare(b.due_date));

/* ---------- CSV ---------- */
export function csvRows(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (s[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.length > 1 || r[0] !== "");
}
// Importing the same file twice adds nothing. Nothing is added if any row cannot be read.
export function importCSV(data, accountId, text, positiveIsSpending) {
  const [header = [], ...rows] = csvRows(text);
  const names = header.map(h => h.trim().toLowerCase());
  const column = (...n) => n.map(x => names.indexOf(x)).find(i => i >= 0);
  const date = column("date", "transaction date", "posting date", "posted date"), name = column("description", "name", "merchant", "payee", "memo");
  const amount = column("amount"), debit = column("debit"), credit = column("credit");
  if (date === undefined || name === undefined || (amount ?? debit ?? credit) === undefined)
    throw new Error("The file needs Date, Description and Amount (or Debit/Credit) columns.");
  const seen = {};
  const parsed = rows.filter(r => (r[date] || "").trim()).map(r => {
    const d = parseDay(r[date]), n = (r[name] || "").trim();
    const value = amount !== undefined ? cents(r[amount]) * (positiveIsSpending ? 1 : -1) : Math.abs(cents(r[debit])) - Math.abs(cents(r[credit]));
    const key = `${accountId}|${d}|${n}|${value}`;
    seen[key] = (seen[key] || 0) + 1;  // two identical coffees on one day both count
    return { id: `csv|${key}|${seen[key]}`, account_id: accountId, date: d, name: n, amount_cents: value, category: applyRules(data, n, guess(n, value)), pending: false, locked: false };
  });
  const known = new Set(data.transactions.map(t => t.id));
  const fresh = parsed.filter(t => !known.has(t.id));
  data.transactions.push(...fresh);
  return fresh.length;
}

/* ---------- changes ---------- */
const category = c => { if (!CATEGORIES.includes(c)) throw new Error("Unknown category"); return c; };
const upsert = (list, item) => { const i = list.findIndex(x => x.id === item.id); i < 0 ? list.push(item) : (list[i] = { ...list[i], ...item }); };

export const actions = {
  transaction(data, b) {
    data.transactions.push({ id: newId(), account_id: b.account_id || "cash", date: parseDay(b.date), name: b.name.trim(), amount_cents: cents(b.amount), category: category(b.category), pending: false, locked: true });
  },
  categorize(data, b) {
    const t = data.transactions.find(x => x.id === b.id);
    if (!t) throw new Error("No such transaction");
    t.category = category(b.category);
    t.locked = true;
    if (!b.remember) return;
    const match = t.name.toLowerCase();
    data.rules[match] = t.category;
    for (const x of data.transactions) if (!x.locked && x.name.toLowerCase() === match) x.category = t.category;
  },
  budget(data, b) {
    const value = cents(b.amount);
    value > 0 ? (data.budgets[category(b.category)] = value) : delete data.budgets[b.category];
  },
  goal(data, b) {
    upsert(data.goals, { id: b.id || newId(), name: b.name.trim(), target_cents: cents(b.target), saved_cents: cents(b.saved), target_date: parseDay(b.target_date) });
  },
  account(data, b) {
    const id = b.id || newId();
    upsert(data.accounts, { id, name: b.name.trim(), institution: (b.institution || "").trim(), type: b.type, balance_cents: cents(b.balance),
      apr: b.apr === "" || b.apr == null ? null : Number(b.apr), payment_cents: b.payment === "" || b.payment == null ? null : cents(b.payment),
      due_date: b.due_date ? parseDay(b.due_date) : null });
    return { id };
  },
  car(data, b) {
    const id = b.id || newId();
    upsert(data.cars, { id, name: b.name.trim(), account_id: b.account_id || null });
    const car = data.cars.find(c => c.id === id);
    car.history = car.history || [];
    if (b.value) car.history = [...car.history.filter(v => v.date !== today()), { date: today(), value_cents: cents(b.value) }].sort((a, z) => a.date.localeCompare(z.date));
    return { id };
  },
  delete(data, b) {
    const list = { transaction: "transactions", goal: "goals", account: "accounts", car: "cars" }[b.kind];
    const item = data[list].find(x => x.id === b.id);
    data[list] = data[list].filter(x => x.id !== b.id);
    if (item && (b.kind === "transaction" || item.linked)) data.removed.push(b.id);  // stays gone after the next refresh
  },
  import(data, b) {
    return { added: importCSV(data, b.account_id || "cash", b.text, !!b.positive_is_spending) };
  },
};
