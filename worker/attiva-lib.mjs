/**
 * Funzioni pure usate da attiva.mjs (e dai test): leggono l'output di wrangler
 * e scrivono i valori pubblici nei file di configurazione.
 */

/** Id del namespace KV dall'output di `wrangler kv namespace list` (JSON) per un titolo che finisce con il nome dato. */
export function findKvId(listJson, name) {
  /* l'elenco JSON può essere seguito da avvisi di npm: si legge solo dal primo "[" all'ultimo "]" */
  let list;
  const text = String(listJson || "");
  try { list = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)); } catch (e) { return null; }
  const hit = Array.isArray(list) && list.find((n) => typeof n.title === "string" && (n.title === name || n.title.endsWith("-" + name)));
  return hit ? hit.id : null;
}

/** Indirizzo workers.dev stampato da `wrangler deploy`. */
export function findWorkerUrl(text) {
  const m = text.match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/i);
  return m ? m[0] : null;
}

/** Riempie in wrangler.toml l'id del KV, la chiave pubblica e il contatto VAPID. */
export function patchWranglerToml(toml, { kvId, publicKey, subject }) {
  return toml
    .replace(/^VAPID_PUBLIC_KEY = ".*"$/m, `VAPID_PUBLIC_KEY = "${publicKey}"`)
    .replace(/^VAPID_SUBJECT = ".*"$/m, `VAPID_SUBJECT = "${subject}"`)
    .replace(/^id = ".*"$/m, `id = "${kvId}"`);
}

/** Inserisce in js/config.js l'indirizzo del server e la chiave pubblica. */
export function patchConfig(js, { url, publicKey }) {
  return js
    .replace(/^export const PUSH_SERVER_URL = ".*";$/m, `export const PUSH_SERVER_URL = "${url}";`)
    .replace(/^export const VAPID_PUBLIC_KEY = ".*";$/m, `export const VAPID_PUBLIC_KEY = "${publicKey}";`);
}
