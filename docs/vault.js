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
export async function seal({ key, salt }, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(data))));
  return { app: "ledger", version: 1, salt: b64(salt), iv: b64(iv), body: b64(body) };
}
export async function open(passcode, box) {
  if (box?.app !== "ledger") throw new Error("That is not a backup from this app.");
  const keys = await deriveKey(passcode, unb64(box.salt));
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, keys.key, unb64(box.body));
    return { keys, data: JSON.parse(dec.decode(plain)) };
  } catch { throw new Error("Wrong passcode."); }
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
export const loadBox = () => run("readonly", s => s.get("main"));
export const saveBox = box => run("readwrite", s => s.put(box, "main"));
export const eraseBox = () => run("readwrite", s => s.delete("main"));
