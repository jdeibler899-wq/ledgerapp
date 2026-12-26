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

export const emptyData = () => ({ version: 1, accounts: [], transactions: [], categories: defaultCategories(), renamed: {}, people: [], recurring: [], notRecurring: [], budgets: {}, rules: {}, goals: [], cars: [], removed: [], simplefin: null, lastSync: null, requests: [] });

// Data saved by an earlier version gains the new lists. Nothing already there is changed.
export function upgrade(data) {
  data.categories ||= defaultCategories();
  data.renamed ||= {};
  data.people ||= [];
  data.recurring ||= [];
  data.notRecurring ||= [];
  // Balances typed in before this version count payments from today on.
  for (const a of data.accounts) if (!a.linked && !a.as_of) a.as_of = today();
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
// off: cents paid back, taken out of your own share in order.
export function parts(t, off = 0) {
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
  for (const p of out) {
    if (!off) break;
    if (!p.mine || (p.cents > 0 && !spending(p.category))) continue;
    const take = Math.min(off, Math.abs(p.cents));
    p.cents -= Math.sign(p.cents) * take;
    off -= take;
  }
  return out;
}
export const mineCents = (t, off) => parts(t, off).reduce((n, p) => n + (p.mine ? p.cents : 0), 0);

/* ---------- reimbursements ---------- */
// Money in can pay you back for purchases: deposit.reimburses = [{ tx, amount }]. Bank figures never change.
// The purchase counts that much less spending, and that much of the deposit is not income.
const ownSpending = t => (t.amount_cents > 0 ? parts(t).reduce((n, p) => n + (p.mine && spending(p.category) ? p.cents : 0), 0) : 0);
export const canRepay = (data, t) => {
  const a = data.accounts.find(x => x.id === t.account_id);
  if (t.amount_cents >= 0 || t.byOther) return false;
  if (!a) return t.account_id === "cash";
  // A card takes credits, such as a statement credit, but never a payment toward it.
  if (a.type === "credit") return t.category !== "Transfer" && !/payment|autopay|thank you|pymt|epay/i.test(t.name);
  return !DEBT.includes(a.type);
};

// back: transaction id -> cents taken out of it (purchases and deposits). links: deposit id -> [{tx, cents}].
export function reimbursements(data) {
  const back = new Map(), links = new Map();
  const deposits = data.transactions.filter(t => t.reimburses?.length && canRepay(data, t))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  if (!deposits.length) return { back, links };
  const byId = new Map(data.transactions.map(t => [t.id, t]));
  for (const d of deposits) {
    for (const link of d.reimburses) {
      const t = byId.get(link.tx);
      if (!t) continue;
      const cents = Math.min(link.amount, -d.amount_cents - (back.get(d.id) || 0), ownSpending(t) - (back.get(t.id) || 0));
      if (!(cents > 0)) continue;
      back.set(d.id, (back.get(d.id) || 0) + cents);
      back.set(t.id, (back.get(t.id) || 0) + cents);
      (links.get(d.id) || links.set(d.id, []).get(d.id)).push({ tx: t.id, cents });
    }
  }
  return { back, links };
}
// How much of this deposit is still free to use, and of this purchase is still yours.
export const unused = (data, t, back = reimbursements(data).back) => (t.amount_cents < 0 ? -t.amount_cents : ownSpending(t)) - (back.get(t.id) || 0);

/* ---------- payments ---------- */
const OWN = ["checking", "savings", "cash"];
const LOANS = ["auto", "student", "loan"];
// How card payments read on the bank side.
const CARD_PAYMENT = /(amex|american express|chase|citi|discover|capital one|barclay|synchrony|apple ?card).*(pmt|pymt|payment|epay|e-payment|autopay|ach)|credit cr?d|card (payment|pymt|pmt)|applecard/i;
const LOOKS_PAID = /pay|pmt|pymt|transfer|amex|american express|card|chase|citi|discover|capital one|barclay|synchrony/i;
export const daysBetween = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5);
export const addDays = (date, n) => { const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() + n); return isoDay(d); };
const daysApart = (a, b) => Math.abs(new Date(a + "T12:00:00") - new Date(b + "T12:00:00")) / 864e5;

// Marks both sides of a card payment as a transfer, so it is never counted as spending.
export function matchPayments(data) {
  const type = Object.fromEntries(data.accounts.map(a => [a.id, a.type])), cards = data.accounts.some(a => a.type === "credit");
  const fromBank = t => t.amount_cents > 0 && !t.other && !t.splits && (t.account_id === "cash" || OWN.includes(type[t.account_id]));
  const byId = new Map(data.transactions.map(t => [t.id, t]));
  for (const t of data.transactions) if (t.pair && !byId.has(t.pair)) delete t.pair;
  const transfer = t => { if (!t.locked) t.category = "Transfer"; };
  for (const arrived of data.transactions) {
    if (arrived.byOther) { arrived.category = "Transfer"; continue; }
    if (type[arrived.account_id] !== "credit" || arrived.amount_cents >= 0 || !/payment|autopay|thank you|pymt|epay/i.test(arrived.name)) continue;
    let sent = byId.get(arrived.pair);
    if (!sent) sent = data.transactions.filter(t => !t.pair && fromBank(t) && t.amount_cents === -arrived.amount_cents && LOOKS_PAID.test(t.name) && daysApart(t.date, arrived.date) <= 5)
      .sort((a, b) => daysApart(a.date, arrived.date) - daysApart(b.date, arrived.date))[0];
    transfer(arrived);
    if (!sent) continue;
    arrived.pair = sent.id;
    sent.pair = arrived.id;
    transfer(sent);
  }
  // The bank side often shows a day or two before the card side does.
  if (cards) for (const t of data.transactions) if (fromBank(t) && CARD_PAYMENT.test(t.name) && !/loan|mortgage|auto(?!pay)/i.test(t.name)) transfer(t);
}

// Words that show a payment went to this account: your own, or else the lender's name.
const paysWords = a => (a.match || "").split(",").map(w => plain(w)).filter(w => w.trim());
const lenderWords = a => [a.institution].map(w => plain(w || "")).filter(w => w.trim().length >= 4);

// Payments from your bank toward debts you typed in by hand: account id -> [{date, cents}].
function paymentsTo(data) {
  const manual = data.accounts.filter(a => !a.linked && DEBT.includes(a.type)), out = new Map(manual.map(a => [a.id, []]));
  if (!manual.length) return out;
  const type = Object.fromEntries(data.accounts.map(a => [a.id, a.type]));
  const autoName = resolve(data, "Car payment"), studentName = resolve(data, "Student loans");
  // A category alone only points at a typed-in loan when no connected loan of that kind could be the one paid.
  const only = kind => (data.accounts.some(a => a.linked && a.type === kind) ? [] : manual.filter(a => a.type === kind));
  for (const t of data.transactions) {
    if (t.amount_cents <= 0 || t.other || !(t.account_id === "cash" || OWN.includes(type[t.account_id]))) continue;
    const text = plain(t.name), has = words => words.some(w => text.includes(w));
    let to;
    if (t.pays) to = manual.filter(a => a.id === t.pays);
    else {
      to = manual.filter(a => has(paysWords(a)));
      if (!to.length && [ "Transfer", "Other", autoName, studentName ].includes(t.category)) to = manual.filter(a => has(lenderWords(a)));
      if (!to.length && t.category === studentName && studentName !== "Other") to = only("student");
      if (!to.length && t.category === autoName && autoName !== "Other") to = only("auto");
    }
    if (!to.length) continue;
    // One payment can cover several loans at a servicer: share it by their monthly payments.
    const weight = a => a.payment_cents || Math.max(1, a.balance_cents), total = to.reduce((n, a) => n + weight(a), 0);
    let left = t.amount_cents;
    to.forEach((a, i) => {
      const cents = i === to.length - 1 ? left : Math.round(t.amount_cents * weight(a) / total);
      left -= cents;
      out.get(a.id).push({ date: t.date, cents, amount: t.amount_cents });
    });
  }
  return out;
}

// Balances as they stand now. Connected accounts are whatever the bank says, which already includes your payments.
// Typed-in accounts start from what you entered and move with what has happened since. Loans add daily interest.
export function accounts(data) {
  const paid = paymentsTo(data);
  return data.accounts.map(a => {
    if (a.linked || !a.as_of) return { ...a };
    const debt = DEBT.includes(a.type), own = data.transactions.filter(t => t.account_id === a.id && (t.date > a.as_of || (t.byOther && t.recorded && t.date >= a.as_of)));
    const events = own.map(t => ({ date: t.date, cents: debt ? t.amount_cents : -t.amount_cents }));
    for (const p of paid.get(a.id) || []) if (p.date > a.as_of && !own.some(t => t.amount_cents === -p.amount && daysApart(t.date, p.date) <= 5)) events.push({ date: p.date, cents: -p.cents });
    if (!events.length) return { ...a };
    let balance = a.balance_cents, last = a.as_of;
    for (const e of events.sort((x, y) => x.date.localeCompare(y.date))) {
      if (LOANS.includes(a.type) && a.apr && e.cents < 0) { balance += Math.round(balance * a.apr / 36500 * daysApart(last, e.date)); last = e.date; }
      balance += e.cents;
      if (debt) balance = Math.max(0, balance);
    }
    return { ...a, balance_cents: balance, entered_cents: a.balance_cents, moved: true };
  });
}

/* ---------- someone else paid a card ---------- */
// Money arriving on a card: a payment, not a refund.
export const isCardPayment = (data, t) => t.amount_cents < 0 && t.category === "Transfer" && data.accounts.some(a => a.id === t.account_id && a.type === "credit");

/* ---------- recurring expenses ---------- */
export const EVERY = { week: "Every week", fortnight: "Every 2 weeks", month: "Every month", quarter: "Every 3 months", year: "Every year" };
const PERIOD = { week: [7, 6, 8], fortnight: [14, 13, 16], month: [30.4, 26, 35], quarter: [91, 84, 99], year: [365, 350, 380] };
export const PER_MONTH = { week: 52 / 12, fortnight: 26 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 };
const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
// The day `steps` periods after a date. Months keep the day, or the month's last day when it is shorter.
export function step(date, every, steps = 1) {
  const [y, m, d] = date.split("-").map(Number);
  if (every === "week" || every === "fortnight") return isoDay(new Date(y, m - 1, d + steps * (every === "week" ? 7 : 14), 12));
  const month = m - 1 + steps * { month: 1, quarter: 3, year: 12 }[every];
  return isoDay(new Date(y, month, Math.min(d, new Date(y, month + 1, 0).getDate()), 12));
}

// Charges from one place, for a steady amount, at a steady interval.
function detect(data, now) {
  const groups = new Map();
  for (const t of data.transactions) {
    if (t.amount_cents <= 0 || t.other || !spending(t.category)) continue;
    const key = merchantKey(t.name);
    (groups.get(key) || groups.set(key, []).get(key)).push(t);
  }
  const found = [];
  for (const [match, list] of groups) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.date.localeCompare(b.date));
    const gaps = list.slice(1).map((t, i) => Math.round(daysApart(t.date, list[i].date)));
    const typical = median(gaps), every = Object.keys(PERIOD).find(k => typical >= PERIOD[k][1] && typical <= PERIOD[k][2]);
    if (!every || list.length < (every === "quarter" || every === "year" ? 2 : 3)) continue;
    const [days, low, high] = PERIOD[every], steady = every === "month" ? 0.35 : 0.12;
    const recent = list.slice(-6), usual = median(recent.map(t => t.amount_cents)), last = list.at(-1);
    if (gaps.slice(-5).filter(g => g >= low && g <= high).length < Math.ceil(Math.min(5, gaps.length) * 0.7)) continue;
    if (recent.filter(t => Math.abs(t.amount_cents - usual) <= usual * steady).length < Math.ceil(recent.length * 0.7)) continue;
    if (daysApart(now, last.date) > days * 1.6) continue;  // it has stopped
    const before = list.at(-2).amount_cents;
    found.push({ match, name: last.name, category: last.category, every, cents: last.amount_cents, next: step(last.date, every), last: last.date,
      change: Math.abs(last.amount_cents - before) > before * 0.02 ? last.amount_cents - before : 0 });
  }
  return found;
}

// Found bills plus yours. Yours replace a found one for the same merchant; removed ones stay removed.
export function recurring(data, now = today()) {
  const mine = data.recurring || [], hidden = new Set(data.notRecurring || []);
  const found = detect(data, now), byMatch = new Map(found.map(f => [f.match, f]));
  const list = [
    ...found.filter(f => !hidden.has(f.match) && !mine.some(m => m.match === f.match)),
    ...mine.map(m => {
      const seen = byMatch.get(m.match), paid = m.match && data.transactions.filter(t => t.amount_cents > 0 && merchantKey(t.name) === m.match).map(t => t.date).sort().at(-1);
      let next = m.next;
      for (let i = 1; paid && next <= paid && i < 600; i++) next = step(m.next, m.every, i);
      return { ...m, category: seen?.category || m.category, last: paid || null, change: 0 };
    }),
  ];
  return list.map(r => {
    let next = r.next;
    // Move a date that has passed forward, allowing a few days for a late charge.
    for (let i = 1; daysApart(now, next) > 4 && next < now && i < 600; i++) next = step(r.next, r.every, i);
    return { ...r, next, monthly_cents: Math.round(r.cents * PER_MONTH[r.every]), days: Math.round((new Date(next + "T12:00:00") - new Date(now + "T12:00:00")) / 864e5) };
  }).sort((a, b) => a.next.localeCompare(b.next) || b.cents - a.cents);
}

/* ---------- trends ---------- */
// What you spent and earned between two days, in weeks or months, by category and by merchant.
export function trends(data, from, to, unit) {
  const startOf = date => {
    if (unit === "month") return date.slice(0, 7) + "-01";
    const d = new Date(date + "T12:00:00");
    d.setDate(d.getDate() - (d.getDay() + 6) % 7);  // weeks start on Monday
    return isoDay(d);
  };
  const buckets = new Map();
  for (let at = startOf(from); at <= to && buckets.size < 1000; at = step(at, unit === "month" ? "month" : "week")) buckets.set(at, { start: at, spent: 0, income: 0, by: {} });
  const categories = {}, merchants = {};
  let spent = 0, income = 0;
  const { back } = reimbursements(data);
  for (const t of data.transactions) {
    if (t.date < from || t.date > to) continue;
    const b = buckets.get(startOf(t.date));
    for (const p of parts(t, back.get(t.id))) {
      if (!p.mine) continue;
      if (p.category === "Income") { income -= p.cents; b.income -= p.cents; }
      else if (spending(p.category)) {
        spent += p.cents; b.spent += p.cents;
        b.by[p.category] = (b.by[p.category] || 0) + p.cents;
        categories[p.category] = (categories[p.category] || 0) + p.cents;
        const m = merchants[merchantKey(t.name)] ||= { name: t.name, cents: 0, count: 0 };
        if (!p.cents) continue;
        m.cents += p.cents; m.count++;
      }
    }
  }
  return { buckets: [...buckets.values()], spent, income, categories, merchants: Object.values(merchants).sort((a, b) => b.cents - a.cents) };
}

/* ---------- math ---------- */
export function summary(data, month) {
  let income = 0, spent = 0;
  const by = {}, others = {}, days = Array(31).fill(0);
  const { back } = reimbursements(data);
  for (const t of data.transactions) {
    if (!t.date.startsWith(month)) continue;
    for (const p of parts(t, back.get(t.id))) {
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
    const owed = accounts(data).find(a => a.id === c.account_id)?.balance_cents || 0, value = latestValue(c);
    return { ...c, value_cents: value, owed_cents: owed, equity_cents: value - owed };
  });
}
export function netWorth(data) {
  let assets = 0, debts = 0;
  for (const a of accounts(data)) DEBT.includes(a.type) ? (debts += a.balance_cents) : (assets += a.balance_cents);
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
  const loans = accounts(data).filter(a => a.type === type && a.balance_cents > 0 && (!account || a.id === account));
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
  matchPayments(data);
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
    if (t.category !== "Transfer") delete t.byOther;
    if (!b.remember) return { changed: 0 };
    const match = plain(b.match || merchantKey(t.name)).trim();
    if (!match) return { changed: 0 };
    for (const k of Object.keys(data.rules)) if (plain(k).includes(plain(match))) delete data.rules[k];  // older, narrower choices
    data.rules[match] = t.category;
    const same = data.transactions.filter(x => x !== t && !x.locked && plain(x.name).includes(plain(match)) && x.category !== t.category);
    for (const x of same) x.category = t.category;
    return { changed: same.length, match };
  },
  // Says which typed-in loan or card a payment was for.
  pays(data, b) {
    const t = find(data, b.id), a = data.accounts.find(x => x.id === b.account);
    if (!a) { delete t.pays; return; }
    t.pays = a.id;
    const c = a.type === "credit" ? "Transfer" : a.type === "auto" ? resolve(data, "Car payment") : a.type === "student" ? resolve(data, "Student loans") : t.category;
    t.category = c;
    t.locked = true;
  },
  // Someone else paid this: nothing is expected to leave your accounts, and it is neither income nor spending.
  paidByOther(data, b) {
    const t = find(data, b.id);
    if (b.on) {
      const sent = data.transactions.find(x => x.id === t.pair);
      if (sent) {
        delete sent.pair;
        if (!sent.locked) sent.category = categorize(data, sent.name, sent.amount_cents);
      }
      delete t.pair;
      Object.assign(t, { byOther: true, category: "Transfer", locked: true });
    } else {
      delete t.byOther;
      t.locked = false;
      t.category = categorize(data, t.name, t.amount_cents, "Transfer");
    }
    matchPayments(data);
  },
  // Records a payment someone else made on a card you type in by hand.
  otherPaid(data, b) {
    const a = data.accounts.find(x => x.id === b.account), amount = Math.abs(cents(b.amount));
    if (!a || a.type !== "credit" || a.linked) throw new Error("Pick a card you typed in. Connected cards show the payment themselves.");
    if (!amount) throw new Error("Enter the amount that was paid.");
    data.transactions.push({ id: newId(), account_id: a.id, date: parseDay(b.date), name: "Paid by someone else", amount_cents: -amount, category: "Transfer", pending: false, locked: true, byOther: true, recorded: true });
  },
  recurring(data, b) {
    const name = String(b.name || "").trim().slice(0, 60), amount = Math.abs(cents(b.amount));
    if (!name || !amount) throw new Error("Give it a name and an amount.");
    if (!EVERY[b.every]) throw new Error("Pick how often it repeats.");
    const match = b.match || merchantKey(name);
    const old = data.recurring.find(r => r.id === b.id || r.match === match);
    upsert(data.recurring, { id: old?.id || newId(), match, name, cents: amount, every: b.every, next: parseDay(b.next), category: b.category ? known(data, b.category) : old?.category || "Other" });
    data.notRecurring = data.notRecurring.filter(m => m !== match);
  },
  stopRecurring(data, b) {
    data.recurring = data.recurring.filter(r => r.match !== b.match);
    if (!data.notRecurring.includes(b.match)) data.notRecurring.push(b.match);
  },
  restoreRecurring(data, b) {
    data.notRecurring = data.notRecurring.filter(m => m !== b.match);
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
  // Uses as much of the deposit as the purchase still has. Both are kept through a pending charge posting.
  reimburse(data, b) {
    const d = find(data, b.id), t = find(data, b.tx), { back } = reimbursements(data);
    if (!canRepay(data, d)) throw new Error("Only money in can pay you back.");
    const amount = Math.min(unused(data, d, back), unused(data, t, back));
    if (!(amount > 0)) throw new Error("Nothing left to pay back.");
    d.reimburses = [...(d.reimburses || []).filter(l => l.tx !== t.id), { tx: t.id, amount: amount + (d.reimburses?.find(l => l.tx === t.id)?.amount || 0) }];
    d.locked = t.locked = true;
  },
  unreimburse(data, b) {
    const d = find(data, b.id), rest = (d.reimburses || []).filter(l => l.tx !== b.tx);
    rest.length ? (d.reimburses = rest) : delete d.reimburses;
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
    const id = b.id || newId(), old = data.accounts.find(a => a.id === id), now = old && accounts(data).find(a => a.id === id);
    // Keeping the shown balance keeps its history; typing a new one starts over from today.
    const fresh = !old || (!old.linked && cents(b.balance) !== now.balance_cents);
    upsert(data.accounts, { id, name: b.name.trim(), institution: (b.institution || "").trim(), type: b.type,
      balance_cents: fresh || old.linked ? cents(b.balance) : old.balance_cents, ...(fresh ? { as_of: today() } : {}), match: String(b.match ?? old?.match ?? "").trim(),
      apr: b.apr === "" || b.apr == null ? null : Number(b.apr), payment_cents: b.payment === "" || b.payment == null ? null : cents(b.payment),
      due_date: b.due_date ? parseDay(b.due_date) : null });
    return { id };
  },
  // account_id "new" creates the loan from b.loan. A connected account of another type becomes a car loan.
  car(data, b) {
    const id = b.id || newId();
    let account = b.account_id || null;
    if (account === "new") account = actions.account(data, { ...b.loan, name: b.loan.name || b.name.trim() + " loan", type: "auto" }).id;
    else if (account) {
      const a = data.accounts.find(x => x.id === account);
      if (a && !DEBT.includes(a.type)) Object.assign(a, { type: "auto", balance_cents: Math.abs(a.balance_cents) });
    }
    upsert(data.cars, { id, name: b.name.trim(), account_id: account });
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
