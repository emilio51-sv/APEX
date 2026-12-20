/**
 * Funzioni pure del server banca (usate da worker.js e dai test, senza rete).
 */

/** Base64url di byte o di una stringa. */
export const b64url = (data) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

function derLength(n) {
  if (n < 0x80) return [n];
  const out = [];
  while (n > 0) { out.unshift(n & 0xff); n >>= 8; }
  return [0x80 | out.length, ...out];
}

/**
 * Chiave privata PEM → byte PKCS#8, il formato che WebCrypto sa importare.
 * Enable Banking può dare "BEGIN PRIVATE KEY" (già PKCS#8) o "BEGIN RSA PRIVATE KEY" (PKCS#1):
 * la seconda viene avvolta nella struttura PKCS#8 con l'identificativo rsaEncryption.
 */
export function pemToPkcs8(pem) {
  const text = String(pem || "").replace(/\\n/g, "\n");
  const m = text.match(/-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (RSA )?PRIVATE KEY-----/);
  if (!m) throw new Error("chiave PEM non valida");
  const raw = Uint8Array.from(atob(m[2].replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  if (!m[1]) return raw;
  const algo = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLength(raw.length)];
  const body = [0x02, 0x01, 0x00, ...algo, ...octet];
  const total = body.length + raw.length;
  const out = new Uint8Array(1 + derLength(total).length + total);
  out.set([0x30, ...derLength(total), ...body], 0);
  out.set(raw, out.length - raw.length);
  return out;
}

/** Testata e contenuto del JWT che Enable Banking chiede a ogni richiesta (firmato RS256, al massimo 24 ore). */
export function jwtParts(appId, nowSec) {
  return {
    header: { typ: "JWT", alg: "RS256", kid: appId },
    payload: { iss: "enablebanking.com", aud: "api.enablebanking.com", iat: nowSec, exp: nowSec + 3600 }
  };
}

/** Importo testuale della banca ("-12.50", "63.27") → centesimi interi positivi. */
export function toCents(amount) {
  const s = String(amount ?? "").trim().replace(/^[+-]/, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [int, dec = ""] = s.split(".");
  const cents = Number(int) * 100 + Number((dec + "00").slice(0, 2)) + (Number(dec.charAt(2) || 0) >= 5 ? 1 : 0);
  return Number.isSafeInteger(cents) ? cents : null;
}

/**
 * Movimento di Enable Banking → forma minima che arriva all'app: data, centesimi, uscita sì/no.
 * Trade Republic oggi non manda nome del negozio né identificativo: l'app non riceve altro.
 */
export function slimTx(t) {
  const c = toCents(t?.transaction_amount?.amount);
  const day = (x) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}/.test(x) ? x.slice(0, 10) : "");
  const o = t?.credit_debit_indicator ? t.credit_debit_indicator === "DBIT" : String(t?.transaction_amount?.amount).trim().startsWith("-");
  const pending = Boolean(t?.status && t.status !== "BOOK");
  /*
   * La data del pagamento, come la mostra l'app Trade Republic. Se la banca non la manda,
   * un'uscita contabilizzata si data al giorno prima: Trade Republic contabilizza i pagamenti
   * con carta il giorno dopo (scelta di Emilio, 18 dicembre). Entrate e uscite in attesa restano come sono.
   */
  let d = day(t?.transaction_date);
  if (!d) {
    const booked = day(t?.booking_date) || day(t?.value_date);
    d = booked && o && !pending ? dayBefore(booked) : booked;
  }
  if (!d || !c) return null;
  const out = { d, c, o };
  if (pending) out.p = true; /* in attesa di contabilizzazione */
  return out;
}

/** Giorno prima di una data YYYY-MM-DD (in UTC: conta solo il giorno). */
export function dayBefore(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** Confronto a tempo costante del codice di accesso. */
export function sameCode(a, b) {
  const x = String(a || ""), y = String(b || "");
  if (!y || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

/** Data YYYY-MM-DD di `days` giorni fa (UTC: al server basta il giorno). */
export function daysAgo(now, days) {
  return new Date(now.getTime() - days * 86400000).toISOString().slice(0, 10);
}

/** Letture automatiche: Trade Republic ne concede circa 4 al giorno, quindi al massimo una ogni 6 ore. */
export const CACHE_MS = 6 * 3600 * 1000;
export const cacheFresh = (cache, now) => Boolean(cache && Number.isFinite(cache.at) && now.getTime() - cache.at < CACHE_MS);

/** Troppi codici sbagliati: blocco di un'ora dopo 10 tentativi. */
export const MAX_FAILS = 10;
export const locked = (fails, now) => Boolean(fails && fails.n >= MAX_FAILS && now.getTime() - fails.at < 3600 * 1000);

/*
 * Log senza dati bancari. I log del server (Cloudflare: "wrangler tail" o la pagina Logs) li vede
 * chiunque abbia accesso all'account o riceva un copia-incolla per controllare un errore: lì non devono
 * finire importi, date dei movimenti, descrizioni, IBAN, nomi, identificativi di conto o di sessione, token.
 * Restano solo il percorso, lo stato HTTP e il codice d'errore di Enable Banking (es. EXPIRED_SESSION).
 */

/** Codice d'errore di Enable Banking, solo se ha la forma di un'etichetta (MAIUSCOLE_E_TRATTINI). */
export function ebErrorCode(data) {
  const c = data && typeof data === "object" ? data.error ?? data.code : null;
  return typeof c === "string" && /^[A-Z][A-Z0-9_]{1,59}$/.test(c) ? c : null;
}

/**
 * Testo libero (messaggi d'errore) ripulito: via tutto ciò che sta tra virgolette, ogni cifra
 * diventa # (importi, date, IBAN, numeri di carta), via indirizzi email e parole lunghe tipo token.
 */
export function redact(text) {
  return String(text ?? "")
    .replace(/(["'`])(?:(?!\1)[\s\S])*\1?/g, "…")
    .replace(/[^\s@]+@[^\s@]+/g, "…")
    .replace(/[A-Za-z0-9_\-+/=.]{25,}/g, "…")
    .replace(/\d+/g, "#")
    .slice(0, 120);
}

/** Riga di log per un errore: percorso, stato, codice di Enable Banking o tipo d'errore. Niente altro. */
export function errorLogLine(path, e) {
  const where = /^\/[a-z]{1,20}$/.test(path) ? path : "/?";
  if (Number.isInteger(e?.status)) return `${where} Enable Banking ${e.status}${e.code ? ` ${e.code}` : ""}`;
  return `${where} ${redact(e?.name || "Error")}: ${redact(e?.message)}`;
}
