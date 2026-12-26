// Everything is stored on this device only, encrypted with your passcode.
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const ITERATIONS = 600000;

export async function deriveKey(passcode, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const base = await crypto.subtle.importKey("raw", enc.encode(passcode), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return { key, salt };
}
const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
async function decrypt(key, box) {
  let plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, key, unb64(box.body)));
  if (box.zip) plain = await through(plain, new DecompressionStream("gzip"));
  return JSON.parse(dec.decode(plain));
}
export async function seal({ key, salt }, data, { zip = false } = {}) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  let plain = enc.encode(JSON.stringify(data));
  if (zip) plain = await through(plain, new CompressionStream("gzip"));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  return { app: "ledger", version: 1, salt: b64(salt), iv: b64(iv), body: b64(body), ...(zip ? { zip: 1 } : {}) };
}
// Opens with a key already in memory, which only works for a box locked with that same key.
export async function openWithKey(keys, box) {
  if (box?.app !== "ledger" || box.salt !== b64(keys.salt)) throw new Error("The synced data uses another passcode.");
  try { return await decrypt(keys.key, box); }
  catch { throw new Error("The synced data uses another passcode."); }
}
export async function open(passcode, box) {
  if (box?.app !== "ledger") throw new Error("That is not a backup from this app.");
  const keys = await deriveKey(passcode, unb64(box.salt));
  try { return { keys, data: await decrypt(keys.key, box) }; }
  catch { throw new Error("Wrong passcode."); }
}

function db() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open("ledger", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("box");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
async function run(mode, fn) {
  const d = await db();
  return new Promise((ok, fail) => {
    const tx = d.transaction("box", mode), r = fn(tx.objectStore("box"));
    tx.oncomplete = () => { d.close(); ok(r.result); };
    tx.onerror = tx.onabort = () => { d.close(); fail(tx.error); };
  });
}
export const loadBox = (name = "main") => run("readonly", s => s.get(name));
export const saveBox = (box, name = "main") => run("readwrite", s => s.put(box, name));
export const eraseBox = (name = "main") => run("readwrite", s => s.delete(name));
