// Keeps devices in step through one file in a private GitHub repository. The file is compressed and locked with the
// passcode's key before it leaves the device; GitHub only ever holds that locked file.
import * as vault from "./vault.js";
import { upgrade } from "./core.js";

export const REPO = "ledger-data";
const FILE = "budget.json", API = "https://api.github.com";

/* ---------- merging two devices' changes ---------- */
// Text that is the same for equal values, whatever order their keys are in.
const stable = v => v === undefined ? "" : v === null || typeof v !== "object" ? JSON.stringify(v)
  : Array.isArray(v) ? `[${v.map(stable).join()}]` : `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ":" + stable(v[k])).join()}}`;
export const same = (a, b) => stable(a) === stable(b);

// base is what both sides last agreed on. A side that did not change gives way; if both changed, this device wins.
// With no base at all (a device joining), the synced copy wins.
function pick(base, mine, theirs, joining) {
  if (same(mine, theirs)) return mine;
  if (joining) return theirs === undefined ? mine : theirs;
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  return mine === undefined ? theirs : mine;
}
function fields(base, mine, theirs, joining) {
  const out = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const v = pick(base?.[k], mine[k], theirs[k], joining);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
// The synced copy sets the order, so a device never uploads only to reorder it. What it lacks goes in where this
// device has it.
function order(mine, theirs) {
  const out = [...theirs], seen = new Set(out);
  for (let i = mine.length - 1; i >= 0; i--) {
    if (seen.has(mine[i])) continue;
    const next = out.indexOf(mine[i + 1]);
    out.splice(next < 0 ? out.length : next, 0, mine[i]);
    seen.add(mine[i]);
  }
  return out;
}
// Lists of things with an identity: something deleted on one side stays deleted unless the other side changed it.
function list(base = [], mine = [], theirs = [], key, joining) {
  const index = l => new Map(l.map(x => [x[key], x]));
  const b = index(base), m = index(mine), t = index(theirs), out = [];
  for (const k of order([...m.keys()], [...t.keys()])) {
    const a = m.get(k), z = t.get(k), was = b.get(k);
    if (a && z) out.push(fields(was, a, z, joining));
    else if (!was || !same(a || z, was)) out.push(a || z);
  }
  return out;
}
function set(base = [], mine = [], theirs = []) {
  const b = new Set(base), m = new Set(mine), t = new Set(theirs);
  return order(mine, theirs).filter(v => (m.has(v) && t.has(v)) || !b.has(v));
}
function table(base = {}, mine = {}, theirs = {}, joining) {
  const out = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const v = pick(base[k], mine[k], theirs[k], joining);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// Everything that travels between devices. The access token stays in each device's own copy.
export const shared = data => { const { sync, ...rest } = data; return rest; };

export function merge(base, mine, theirs) {
  const joining = !base, b = base || {};
  const out = { ...theirs, ...mine };
  for (const [name, key] of [["accounts", "id"], ["transactions", "id"], ["goals", "id"], ["cars", "id"], ["recurring", "match"], ["categories", "name"]])
    out[name] = list(b[name], mine[name], theirs[name], key, joining);
  for (const name of ["rules", "budgets", "renamed"]) out[name] = table(b[name], mine[name], theirs[name], joining);
  for (const name of ["removed", "people", "notRecurring", "requests"]) out[name] = set(b[name], mine[name], theirs[name]);
  for (const name of ["board", "simplefin"]) out[name] = pick(b[name], mine[name], theirs[name], joining);
  out.lastSync = Math.max(mine.lastSync || 0, theirs.lastSync || 0) || null;
  const gone = new Set(out.removed);
  out.accounts = out.accounts.filter(a => !gone.has(a.id));
  out.transactions = out.transactions.filter(t => !gone.has(t.id));
  return out;
}

/* ---------- GitHub ---------- */
export class SyncError extends Error {}
async function github(token, path, { method = "GET", body, accept = "application/vnd.github+json", etag } = {}) {
  let r;
  try {
    r = await fetch(API + path, { method, cache: "no-store", headers: { Authorization: "Bearer " + token, Accept: accept, ...(etag ? { "If-None-Match": etag } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new SyncError("GitHub could not be reached."); }
  if (r.status === 401) throw new SyncError("GitHub refused the access token.");
  if (r.status === 403 || r.status === 429) throw new SyncError("GitHub refused the request. Check the token can write to " + REPO + ".");
  return r;
}

// Finds the storage repository this token was made for, and makes sure nobody else can read it.
export async function connect(token) {
  const me = await github(token, "/user");
  if (!me.ok) throw new SyncError("GitHub refused the access token.");
  const repo = `${(await me.json()).login}/${REPO}`;
  const r = await github(token, "/repos/" + repo);
  if (!r.ok) throw new SyncError(`The token cannot open ${REPO}. Create it, then give the token access to it.`);
  if (!(await r.json()).private) throw new SyncError(`${REPO} is public. Make it private first.`);
  return { token, repo };
}
const path = cfg => `/repos/${cfg.repo}/contents/${FILE}`;
// The synced file: null if none yet, "same" if unchanged since etag.
export async function pull(cfg, etag) {
  const r = await github(cfg.token, path(cfg), { etag });
  if (r.status === 304) return "same";
  if (r.status === 404) return null;
  if (!r.ok) throw new SyncError("GitHub error " + r.status);
  const info = await r.json();
  let text;
  if (info.content) text = atob(info.content.replace(/\s/g, ""));
  else {  // too large to come with the description
    const raw = await github(cfg.token, path(cfg), { accept: "application/vnd.github.raw+json" });
    if (!raw.ok) throw new SyncError("GitHub error " + raw.status);
    text = await raw.text();
  }
  return { sha: info.sha, etag: r.headers.get("etag"), box: JSON.parse(text) };
}
// Saves the file over the version we last saw. Returns false if another device saved first.
export async function push(cfg, box, sha) {
  const r = await github(cfg.token, path(cfg), { method: "PUT", body: { message: "Sync", content: btoa(JSON.stringify(box)), ...(sha ? { sha } : {}) } });
  if (r.status === 409 || r.status === 422) return false;
  if (!r.ok) throw new SyncError("GitHub error " + r.status);
  return true;
}

/* ---------- one round ---------- */
// device: { cfg, keys, base, seen, data() } where seen remembers the last file read.
// apply(merged) must replace the data at once: it is called with no wait between reading data() and calling it.
export async function round(device, apply) {
  for (let tries = 0; tries < 4; tries++) {
    const got = await pull(device.cfg, device.seen?.etag);
    let theirs = null, sha;
    if (got === "same") ({ theirs, sha } = device.seen);
    else if (got) {
      theirs = upgrade(await vault.openWithKey(device.keys, got.box));
      sha = got.sha;
      device.seen = { etag: got.etag, theirs, sha };
    } else device.seen = null;
    const mine = device.data();
    if (!mine) return;  // locked while waiting
    let next = shared(mine);
    if (theirs) {
      next = shared(merge(device.base, mine, theirs));
      if (!same(next, shared(mine))) await apply({ ...structuredClone(next), ...(mine.sync ? { sync: mine.sync } : {}) });
    }
    if (!theirs || !same(next, theirs)) {
      next = structuredClone(next);
      if (!await push(device.cfg, await vault.seal(device.keys, next, { zip: true }), sha)) { device.seen = null; continue; }
      device.seen = null;
    }
    device.base = structuredClone(next);
    return;
  }
  throw new SyncError("Both devices are saving at once. It will try again.");
}
