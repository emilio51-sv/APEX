/** Funzioni pure di attiva.mjs, provate nei test. */

/** Scrive in wrangler.toml l'id dell'archivio KV. */
export const patchBancaToml = (toml, kvId) => toml.replace(/^id = ".*"$/m, `id = "${kvId}"`);

/** Scrive in js/config.js l'indirizzo del server banca (aggiunge la riga se manca). */
export function patchBancaConfig(js, url) {
  const line = `export const BANCA_SERVER_URL = "${url}";`;
  return /^export const BANCA_SERVER_URL = ".*";$/m.test(js)
    ? js.replace(/^export const BANCA_SERVER_URL = ".*";$/m, line)
    : js.replace(/\s*$/, "\n") + line + "\n";
}

/** Perché il codice di accesso non va bene, o null. Lungo abbastanza da non essere indovinato. */
export function checkCodice(c) {
  if (!c) return "manca";
  if (c.length < 12) return "deve avere almeno 12 caratteri";
  if (c.length > 128) return "troppo lungo (massimo 128 caratteri)";
  if (/\s/.test(c)) return "niente spazi";
  return null;
}
