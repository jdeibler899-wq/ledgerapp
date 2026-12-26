// The only code that talks to the bank service. Another provider would replace this one file.
import { DEBT, categorize, matchPayments, cents, guess, isoDay, merchantKey, upgrade } from "./core.js";

const DAY = 86400, WINDOW = 89 * DAY;
export const DAILY_LIMIT = 20;  // SimpleFIN asks for 24 or fewer a day

function checked(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" || !(u.hostname === "simplefin.org" || u.hostname.endsWith(".simplefin.org")))
    throw new Error("That is not a SimpleFIN address.");
  return u;
}

// Turns the one-time setup token into the access link. SimpleFIN allows this once per token.
export async function claim(token) {
  let url;
  try { url = checked(atob(token.replace(/\s+/g, ""))); }
  catch { throw new Error("That does not look like a SimpleFIN setup token."); }
  const r = await fetch(url, { method: "POST" });
  if (!r.ok) throw new Error("SimpleFIN refused that token. It may already have been used; if you did not use it, disable it in SimpleFIN.");
  return checked((await r.text()).trim()).href;
}

async function request(accessUrl, params) {
  const u = checked(accessUrl);
  const auth = "Basic " + btoa(decodeURIComponent(u.username) + ":" + decodeURIComponent(u.password));
  u.username = u.password = "";
  const r = await fetch(u.href.replace(/\/$/, "") + "/accounts?" + new URLSearchParams(params), { headers: { Authorization: auth } });
  if (r.status === 402) throw new Error("SimpleFIN says your subscription needs payment.");
  if (!r.ok) throw new Error(r.status === 403 ? "SimpleFIN refused the connection. Connect again with a new setup token." : "SimpleFIN error " + r.status);
  return r.json();
}

export function guessType(name, balance) {
  const n = name.toLowerCase();
  if (/student|nelnet|mohela|aidvantage|edfinancial|\bdirect (un)?sub/.test(n)) return "student";
  if (/\bauto\b|\bcar\b|vehicle/.test(n)) return "auto";
  if (/loan|mortgage/.test(n)) return "loan";
  if (/card|visa|mastercard|amex|credit(?! union)|discover|platinum|signature/.test(n)) return "credit";
  if (/saving/.test(n)) return "savings";
  if (/401|ira\b|invest|brokerage|retirement/.test(n)) return "investment";
  if (/check/.test(n)) return "checking";
  return balance < 0 ? "credit" : "checking";
}

function categoryFor(data, type, name, amount) {
  if (["auto", "student", "loan"].includes(type)) return "Transfer";  // the payment is counted where it left your bank
  let c = guess(name, amount);
  if (type === "credit" && amount < 0) {
    if (/payment|autopay|thank you/i.test(name)) c = "Transfer";
    else if (c === "Income") c = "Other";  // a refund lowers spending
  }
  return categorize(data, name, amount, c);
}

// Folds one SimpleFIN reply into the data, keeping the types, rates and categories you set.
export function merge(data, reply) {
  upgrade(data);
  const orgs = Object.fromEntries((reply.connections || []).map(c => [c.conn_id, c.name]));
  const removed = new Set(data.removed);
  for (const a of reply.accounts || []) {
    const id = `sf|${a.conn_id || a.org?.domain || ""}|${a.id}`;
    if (removed.has(id)) continue;
    const balance = cents(Number(a.balance).toFixed(2));
    let account = data.accounts.find(x => x.id === id);
    if (!account) {
      account = { id, name: a.name, institution: orgs[a.conn_id] || a.org?.name || "", type: guessType(a.name, balance), apr: null, payment_cents: null, due_date: null, linked: true };
      data.accounts.push(account);
    }
    account.balance_cents = DEBT.includes(account.type) ? Math.abs(balance) : balance;
    if (a["balance-date"]) account.balance_date = isoDay(new Date(a["balance-date"] * 1000));
    for (const t of a.transactions || []) {
      const tid = `${id}|${t.id}`;
      if (removed.has(tid)) continue;
      const amount = -cents(Number(t.amount).toFixed(2));
      const name = (t.payee || t.description || t.memo || "Unknown").trim();
      const when = t.transacted_at || t.posted;
      const fresh = { id: tid, account_id: id, date: isoDay(when ? new Date(when * 1000) : new Date()), name, amount_cents: amount, pending: !!t.pending || !t.posted };
      const i = data.transactions.findIndex(x => x.id === tid);
      if (i < 0) data.transactions.push({ ...fresh, category: categoryFor(data, account.type, name, amount), locked: false });
      else data.transactions[i] = { ...data.transactions[i], ...fresh, category: data.transactions[i].locked ? data.transactions[i].category : categoryFor(data, account.type, name, amount) };
    }
  }
}

// A charge you edited while pending can post under a new id. Move your edits to it instead of counting it twice.
function carryOver(data, held, before, seen) {
  for (const old of held.filter(t => !seen.has(t.id))) {
    const next = data.transactions.find(t => !before.has(t.id) && !t.locked && t.account_id === old.account_id && t.amount_cents === old.amount_cents &&
      merchantKey(t.name) === merchantKey(old.name) && Math.abs(new Date(t.date) - new Date(old.date)) <= 7 * DAY * 1000);
    if (!next) continue;
    Object.assign(next, { category: old.category, locked: true }, old.other ? { other: old.other } : {}, old.splits ? { splits: old.splits } : {}, old.byOther ? { byOther: true } : {}, old.reimburses ? { reimburses: old.reimburses } : {});
    for (const d of data.transactions) for (const link of d.reimburses || []) if (link.tx === old.id) link.tx = next.id;
    data.transactions = data.transactions.filter(t => t.id !== old.id);
  }
}

export const requestsLeft = (data, now = Date.now()) => DAILY_LIMIT - data.requests.filter(t => now - t < DAY * 1000).length;

// First time: about a year of history. After that: from two weeks before the last refresh.
export async function refresh(data, now = Date.now()) {
  const end = Math.floor(now / 1000) + DAY;
  const start = data.lastSync ? Math.max(Math.floor(data.lastSync / 1000) - 14 * DAY, end - 360 * DAY) : end - 360 * DAY;
  const windows = [];
  for (let from = start; from < end; from += WINDOW) windows.push([from, Math.min(from + WINDOW, end)]);
  data.requests = data.requests.filter(t => now - t < DAY * 1000);
  if (windows.length > requestsLeft(data, now)) throw new Error("Daily refresh limit reached. Try again tomorrow.");
  const errors = new Set(), replies = [];
  for (const [from, to] of windows) {
    data.requests.push(now);
    const reply = await request(data.simplefin, { version: "2", pending: "1", "start-date": from, "end-date": to });
    for (const e of reply.errlist || reply.errors || []) errors.add(e.msg || String(e));
    replies.push(reply);
  }
  // Pending charges are replaced each time: they often change id or vanish when they post.
  const held = data.transactions.filter(t => t.pending && t.locked && t.id.startsWith("sf|"));
  const before = new Set(data.transactions.map(t => t.id));
  data.transactions = data.transactions.filter(t => !(t.pending && !t.locked && t.id.startsWith("sf|")));
  replies.forEach(r => merge(data, r));
  carryOver(data, held, before, new Set(replies.flatMap(r => (r.accounts || []).flatMap(a => (a.transactions || []).map(t => `sf|${a.conn_id || a.org?.domain || ""}|${a.id}|${t.id}`)))));
  matchPayments(data);
  data.lastSync = now;
  return [...errors];
}
