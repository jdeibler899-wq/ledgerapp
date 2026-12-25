// Data rules and money math. No screens or network here, so it can be tested on its own.
// Money is whole cents. A positive transaction amount is money out, negative is money in.
// An account balance is what you have (bank) or what you owe (card and loans).

export const DEBT = ["credit", "auto", "student", "loan"];
export const CATEGORIES = ["Housing", "Groceries", "Dining", "Transportation", "Car payment", "Student loans",
  "Utilities", "Shopping", "Entertainment", "Health", "Travel", "Subscriptions", "Fees & interest", "Other",
  "Income", "Transfer"];
export const SYSTEM = ["Income", "Transfer"];  // not spending, cannot be renamed or removed
export const spending = c => !SYSTEM.includes(c);
export const SWATCHES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647", "#8d8272"];
const COLOR = { Housing: 0, Dining: 1, Utilities: 2, Transportation: 3, "Student loans": 4, Groceries: 5, "Car payment": 6, Shopping: 7, Entertainment: 6, Health: 2, Travel: 0, Subscriptions: 4, "Fees & interest": 7, Other: 8, Income: 5, Transfer: 8 };
const defaultCategories = () => CATEGORIES.map(name => ({ name, color: SWATCHES[COLOR[name]], words: [] }));

export const emptyData = () => ({ version: 1, accounts: [], transactions: [], categories: defaultCategories(), renamed: {}, people: [], budgets: {}, rules: {}, goals: [], cars: [], removed: [], simplefin: null, lastSync: null, requests: [] });

// Data saved by an earlier version gains the new lists. Nothing already there is changed.
export function upgrade(data) {
  data.categories ||= defaultCategories();
  data.renamed ||= {};
  data.people ||= [];
  return data;
}
export const categoryNames = data => data.categories.map(c => c.name);
// Follows renames, so the built-in guesses still land after you rename or remove a category.
export function resolve(data, name) {
  for (let i = 0; i < 20 && Object.hasOwn(data.renamed, name); i++) name = data.renamed[name];
  return data.categories.some(c => c.name === name) ? name : "Other";
}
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
  ["Transportation", ["gas", "shell", "speedway", "sheetz", "wawa", "sunoco", "exxon", "uber", "lyft", "parking"]],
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
const plain = text => " " + String(text).toLowerCase().replace(/[^\p{L}\p{N}&]+/gu, " ").trim() + " ";

// "SQ *SHEETZ #0123 ALTOONA PA" and "Sheetz 00456" are the same place.
export function merchantKey(name) {
  const words = String(name).toLowerCase()
    .replace(/^(pos |debit |credit |card |checkcard |purchase |authorized |recurring |ach )+(on \d\d\/\d\d )?/, "")
    .replace(/^(sq|tst|sp|py|dd) ?\*/, "").split(/[\s*]+/).filter(Boolean);
  const stop = words.findIndex((w, i) => i > 0 && /[#\d]/.test(w));
  return plain((stop < 0 ? words : words.slice(0, stop)).join(" ")).trim() || plain(name).trim();
}
// Your saved merchants win, longest first, then words you gave a category, then the built-in guess.
export function categorize(data, name, amount, fallback = guess(name, amount)) {
  const text = plain(name);
  const rule = Object.keys(data.rules).sort((a, b) => b.length - a.length).find(k => plain(k).trim() && text.includes(plain(k)));
  if (rule) return resolve(data, data.rules[rule]);
  if (amount > 0 && fallback !== "Transfer") {
    const own = data.categories.find(c => [c.name, ...c.words].some(w => plain(w).trim() && !CATEGORIES.includes(w) && text.includes(plain(w))));
    if (own) return own.name;
  }
  return resolve(data, fallback);
}

/* ---------- shared purchases ---------- */
// A purchase can be someone else's (t.other), or be split (t.splits). Those amounts never count as yours.
export function parts(t) {
  if (t.other) return [{ category: t.category, cents: t.amount_cents, mine: false, who: t.other }];
  let rest = t.amount_cents;
  const sign = Math.sign(rest), out = [];
  for (const p of t.splits || []) {
    const cents = sign * Math.min(Math.abs(rest), p.cents);  // a posted amount can differ from the pending one
    if (!cents) continue;
    rest -= cents;
    out.push({ category: p.who ? t.category : p.category, cents, mine: !p.who, who: p.who || null });
  }
  if (rest || !out.length) out.unshift({ category: t.category, cents: rest, mine: true, who: null });
  return out;
}
export const mineCents = t => parts(t).reduce((n, p) => n + (p.mine ? p.cents : 0), 0);

/* ---------- math ---------- */
export function summary(data, month) {
  let income = 0, spent = 0;
  const by = {}, others = {}, days = Array(31).fill(0);
  for (const t of data.transactions) {
    if (!t.date.startsWith(month)) continue;
    for (const p of parts(t)) {
      if (!p.mine) { others[p.who] = (others[p.who] || 0) + p.cents; continue; }
      if (p.category === "Income") income -= p.cents;
      else if (spending(p.category)) { spent += p.cents; by[p.category] = (by[p.category] || 0) + p.cents; days[+t.date.slice(8) - 1] += p.cents; }
    }
  }
  const categories = [...new Set([...Object.keys(by), ...Object.keys(data.budgets)])]
    .map(c => ({ category: c, spent_cents: by[c] || 0, budget_cents: data.budgets[c] ?? null }))
    .sort((a, b) => b.spent_cents - a.spent_cents);
  return { month, income_cents: income, spent_cents: spent, left_cents: income - spent, categories, others, days };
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
  const balances = [L.reduce((t, l) => t + l.bal, 0)];
  while (L.some(l => l.bal > 0)) {
    if (++months > 600) return null;
    for (const l of L) if (l.bal > 0) { const i = Math.round(l.bal * l.rate); l.bal += i; interest += i; }
    let pool = budget;
    for (const l of L) { const p = Math.max(0, Math.min(l.min, l.bal, pool)); l.bal -= p; pool -= p; }
    for (const l of L.filter(l => l.bal > 0).sort((a, b) => method === "avalanche" ? b.rate - a.rate : a.bal - b.bal)) {
      const p = Math.min(l.bal, pool); l.bal -= p; pool -= p;
    }
    balances.push(L.reduce((t, l) => t + l.bal, 0));
  }
  return { months, interest_cents: interest, balances };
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
    return { id: `csv|${key}|${seen[key]}`, account_id: accountId, date: d, name: n, amount_cents: value, category: categorize(data, n, value), pending: false, locked: false };
  });
  const known = new Set(data.transactions.map(t => t.id));
  const fresh = parsed.filter(t => !known.has(t.id));
  data.transactions.push(...fresh);
  return fresh.length;
}

/* ---------- changes ---------- */
const known = (data, c) => { if (!data.categories.some(x => x.name === c)) throw new Error("Unknown category"); return c; };
const upsert = (list, item) => { const i = list.findIndex(x => x.id === item.id); i < 0 ? list.push(item) : (list[i] = { ...list[i], ...item }); };
const find = (data, id) => { const t = data.transactions.find(x => x.id === id); if (!t) throw new Error("No such transaction"); return t; };
const person = (data, name) => {
  const who = String(name || "").trim().slice(0, 40) || "Someone else";
  if (!data.people.includes(who)) data.people.push(who);
  return who;
};
// Re-sorts everything you have not set by hand, after a category or merchant changes.
function resort(data, test) {
  for (const t of data.transactions) if (!t.locked && test(t)) t.category = categorize(data, t.name, t.amount_cents, t.category === "Transfer" ? "Transfer" : undefined);
}

function moveCategory(data, from, to) {
  for (const t of data.transactions) {
    if (t.category === from) t.category = to;
    for (const p of t.splits || []) if (p.category === from) p.category = to;
  }
  for (const k in data.rules) if (data.rules[k] === from) data.rules[k] = to;
  if (from in data.budgets) { data.budgets[to] = (data.budgets[to] || 0) + data.budgets[from]; delete data.budgets[from]; }
  delete data.renamed[to];
  data.renamed[from] = to;
}
export const actions = {
  transaction(data, b) {
    data.transactions.push({ id: newId(), account_id: b.account_id || "cash", date: parseDay(b.date), name: b.name.trim(), amount_cents: cents(b.amount), category: known(data, b.category), pending: false, locked: true });
  },
  // remember: also use this category for this merchant from now on. match: the merchant words to look for.
  categorize(data, b) {
    const t = find(data, b.id);
    t.category = known(data, b.category);
    t.locked = true;
    if (!b.remember) return { changed: 0 };
    const match = plain(b.match || merchantKey(t.name)).trim();
    if (!match) return { changed: 0 };
    for (const k of Object.keys(data.rules)) if (plain(k).includes(plain(match))) delete data.rules[k];  // older, narrower choices
    data.rules[match] = t.category;
    const same = data.transactions.filter(x => x !== t && !x.locked && plain(x.name).includes(plain(match)) && x.category !== t.category);
    for (const x of same) x.category = t.category;
    return { changed: same.length, match };
  },
  forget(data, b) {
    delete data.rules[b.match];
  },
  owner(data, b) {
    const t = find(data, b.id);
    if (b.who === null) delete t.other;
    else { t.other = person(data, b.who); delete t.splits; }
    t.locked = true;
  },
  split(data, b) {
    const t = find(data, b.id);
    const list = b.parts.map(p => ({ cents: Math.abs(cents(p.amount)), ...(p.who != null ? { who: person(data, p.who) } : { category: known(data, p.category) }) })).filter(p => p.cents);
    if (list.reduce((n, p) => n + p.cents, 0) > Math.abs(t.amount_cents)) throw new Error("The parts add up to more than the purchase.");
    delete t.other;
    list.length ? (t.splits = list) : delete t.splits;
    t.locked = true;
  },
  category(data, b) {
    const name = String(b.name || "").trim().slice(0, 30), old = b.old || null;
    if (!name) throw new Error("Give the category a name.");
    if (SYSTEM.includes(old) || (SYSTEM.includes(name) && name !== old)) throw new Error("Income and Transfer cannot be changed.");
    if (data.categories.some(c => c.name.toLowerCase() === name.toLowerCase() && c.name !== old)) throw new Error("You already have that category.");
    if (old === "Other" && name !== old) throw new Error("Other cannot be renamed.");
    const words = String(b.words || "").split(",").map(w => w.trim()).filter(Boolean);
    const color = SWATCHES.includes(b.color) ? b.color : SWATCHES[8];
    if (!old) data.categories.splice(data.categories.length - 2, 0, { name, color, words });
    else {
      Object.assign(data.categories.find(c => c.name === known(data, old)), { name, color, words });
      if (name !== old) moveCategory(data, old, name);
    }
    delete data.renamed[name];
    resort(data, t => t.category === "Other" || t.category === name);
  },
  removeCategory(data, b) {
    if (SYSTEM.includes(b.name) || b.name === "Other") throw new Error("That category stays.");
    known(data, b.name);
    data.categories = data.categories.filter(c => c.name !== b.name);
    delete data.budgets[b.name];
    moveCategory(data, b.name, "Other");
  },
  budget(data, b) {
    const value = cents(b.amount);
    value > 0 ? (data.budgets[known(data, b.category)] = value) : delete data.budgets[b.category];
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
