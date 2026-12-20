/** Funzioni pure di attiva.mjs, provate nei test. */

/** Scrive in wrangler.toml l'id dell'archivio KV. */
export const patchAiToml = (toml, kvId) => toml.replace(/^id = ".*"$/m, `id = "${kvId}"`);

/** Scrive in js/config.js l'indirizzo del server dell'assistente (aggiunge la riga se manca). */
export function patchAiConfig(js, url) {
  const line = `export const AI_SERVER_URL = "${url}";`;
  return /^export const AI_SERVER_URL = ".*";$/m.test(js)
    ? js.replace(/^export const AI_SERVER_URL = ".*";$/m, line)
    : js.replace(/\s*$/, "\n") + line + "\n";
}

/** Perché il codice di accesso non va bene, o null. Lungo abbastanza da non essere indovinato. */
export function checkAiCodice(c) {
  if (!c) return "manca";
  if (c.length < 12) return "deve avere almeno 12 caratteri";
  if (c.length > 128) return "troppo lungo (massimo 128 caratteri)";
  if (/\s/.test(c)) return "niente spazi";
  return null;
}

/** Controllo della forma della chiave Anthropic, senza mai stamparla. */
export const looksLikeAnthropicKey = (k) => typeof k === "string" && /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k);
