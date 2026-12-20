/**
 * APEX · server banca (Cloudflare Worker, piano gratuito). Istruzioni in LEGGIMI.md.
 *
 * Fa da ponte tra l'app e Enable Banking per leggere le uscite del conto Trade Republic.
 * La chiave privata di Enable Banking sta solo qui, come secret: mai nell'app né nel repository.
 * Ogni richiesta dell'app porta il codice di accesso scelto da te (secret BANCA_CODICE).
 *
 *   POST /start      { codice }          link per autorizzare l'accesso da Trade Republic
 *   POST /finish     { state, code }     chiude l'autorizzazione (lo state vale 30 minuti e una volta sola)
 *   POST /stato      { codice }          collegato? fino a quando?
 *   POST /movimenti  { codice }          uscite ed entrate degli ultimi 35 giorni (al massimo una lettura ogni 6 ore)
 *   POST /scollega   { codice }          chiude la sessione e cancella tutto
 *
 * Variabili: ALLOWED_ORIGIN, EB_APP_ID, REDIRECT_URL, BANK_NAME, BANK_COUNTRY
 * Secret:    EB_PRIVATE_KEY (il file .pem), BANCA_CODICE
 * Archivio:  KV legato come BANCA (sessione, ultima lettura, tentativi sbagliati)
 */
import { b64url, pemToPkcs8, jwtParts, slimTx, sameCode, daysAgo, cacheFresh, locked, ebErrorCode, errorLogLine } from "./logic.js";
/* nome nuovo quando cambia il formato dei movimenti: la cache vecchia non si usa più */
const CACHE_KEY = "cache-v4";
const OLD_CACHE_KEY = "cache-v3";
const CACHE_TTL_S = 3 * 86400;

const API = "https://api.enablebanking.com";
const MAX_BODY = 2048;

function cors(env, res) {
  res.headers.set("Access-Control-Allow-Origin", env.ALLOWED_ORIGIN);
  res.headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Content-Type");
  res.headers.set("Vary", "Origin");
  res.headers.set("Cache-Control", "no-store");
  return res;
}
const json = (env, status, data) => cors(env, new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }));

let keyPromise = null;
async function jwt(env) {
  keyPromise ||= crypto.subtle.importKey("pkcs8", pemToPkcs8(env.EB_PRIVATE_KEY), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const { header, payload } = jwtParts(env.EB_APP_ID, Math.floor(Date.now() / 1000));
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await keyPromise, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(sig)}`;
}

async function eb(env, method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${await jwt(env)}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  /* il testo grezzo di Enable Banking non si tiene: può contenere movimenti o identificativi */
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = {}; }
  if (!res.ok) {
    /* dell'errore si tiene solo lo stato e il codice (es. EXPIRED_SESSION), mai il corpo */
    const err = new Error(`Enable Banking ${res.status}`);
    err.status = res.status;
    err.code = ebErrorCode(data);
    throw err;
  }
  return data;
}

async function checkCode(env, body, now) {
  const fails = await env.BANCA.get("fails", "json");
  if (locked(fails, now)) return "bloccato";
  if (sameCode(body.codice, env.BANCA_CODICE)) {
    if (fails) await env.BANCA.delete("fails");
    return null;
  }
  await env.BANCA.put("fails", JSON.stringify({ n: (fails?.n || 0) + 1, at: now.getTime() }), { expirationTtl: 3600 });
  return "codice";
}

async function start(env, now) {
  const { aspsps = [] } = await eb(env, "GET", `/aspsps?country=${env.BANK_COUNTRY}&psu_type=personal`);
  const bank = aspsps.find((a) => a.name === env.BANK_NAME) || aspsps.find((a) => a.name.toLowerCase().includes(env.BANK_NAME.toLowerCase()));
  if (!bank) return { error: "banca non disponibile" };
  const maxSec = Number(bank.maximum_consent_validity) || 90 * 86400;
  const state = crypto.randomUUID();
  const auth = await eb(env, "POST", "/auth", {
    access: { valid_until: new Date(now.getTime() + (maxSec - 3600) * 1000).toISOString() },
    aspsp: { name: bank.name, country: env.BANK_COUNTRY },
    state, redirect_url: env.REDIRECT_URL, psu_type: "personal"
  });
  await env.BANCA.put(`state:${state}`, "1", { expirationTtl: 1800 });
  return { url: auth.url };
}

async function finish(env, body) {
  if (typeof body.state !== "string" || typeof body.code !== "string" || body.code.length > 200) return { error: "richiesta non valida", status: 400 };
  const key = `state:${body.state}`;
  if (!(await env.BANCA.get(key))) return { error: "collegamento scaduto: riparti dall'app", status: 410 };
  await env.BANCA.delete(key);
  const s = await eb(env, "POST", "/sessions", { code: body.code });
  const old = await env.BANCA.get("session", "json");
  const session = {
    id: s.session_id,
    accounts: (s.accounts || []).map((a) => (typeof a === "string" ? a : a.uid)).filter(Boolean),
    validUntil: s.access?.valid_until || null
  };
  await env.BANCA.put("session", JSON.stringify(session));
  await env.BANCA.delete(CACHE_KEY);
  if (old?.id && old.id !== session.id) await eb(env, "DELETE", `/sessions/${old.id}`).catch(() => {});
  return { validUntil: session.validUntil };
}

async function movimenti(env, body, now) {
  const session = await env.BANCA.get("session", "json");
  if (!session) return { connected: false };
  const cache = await env.BANCA.get(CACHE_KEY, "json");
  if (cacheFresh(cache, now)) return { connected: true, validUntil: session.validUntil, fetchedAt: cache.at, txs: cache.txs, cached: true };
  const from = daysAgo(now, 35);
  const txs = [];
  try {
    for (const uid of session.accounts) {
      let cont, pages = 0;
      do {
        const q = `date_from=${from}` + (cont ? `&continuation_key=${encodeURIComponent(cont)}` : "");
        const page = await eb(env, "GET", `/accounts/${uid}/transactions?${q}`);
        for (const t of page.transactions || []) { const x = slimTx(t); if (x && x.d >= from) txs.push(x); }
        cont = page.continuation_key;
      } while (cont && ++pages < 10);
    }
  } catch (e) {
    /* consenso scaduto o revocato da Trade Republic */
    if (e.status === 401 || e.status === 403 || e.status === 422) return { connected: false, expired: true, validUntil: session.validUntil };
    /* limite di letture: si torna l'ultima copia, se c'è */
    if (e.status === 429) {
      const last = cache || (await env.BANCA.get(OLD_CACHE_KEY, "json"));
      if (last) return { connected: true, validUntil: session.validUntil, fetchedAt: last.at, txs: last.txs, cached: true };
    }
    throw e;
  }
  /* l'ultima lettura (solo data, importo e segno) sparisce da sola dopo 3 giorni senza letture nuove */
  await env.BANCA.put(CACHE_KEY, JSON.stringify({ at: now.getTime(), txs }), { expirationTtl: CACHE_TTL_S });
  return { connected: true, validUntil: session.validUntil, fetchedAt: now.getTime(), txs };
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return cors(env, new Response(null, { status: 204 }));
    if (req.method !== "POST") return json(env, 405, { error: "metodo non ammesso" });
    if (req.headers.get("Origin") !== env.ALLOWED_ORIGIN) return json(env, 403, { error: "origine non ammessa" });
    const text = await req.text();
    if (text.length > MAX_BODY) return json(env, 413, { error: "richiesta troppo grande" });
    let body;
    try { body = JSON.parse(text); } catch (e) { return json(env, 400, { error: "richiesta non valida" }); }
    if (!body || typeof body !== "object") return json(env, 400, { error: "richiesta non valida" });
    const path = new URL(req.url).pathname;
    const now = new Date();

    try {
      if (path === "/finish") {
        const r = await finish(env, body);
        return json(env, r.status || 200, r);
      }
      const bad = await checkCode(env, body, now);
      if (bad === "bloccato") return json(env, 429, { error: "troppi tentativi: riprova tra un'ora" });
      if (bad) return json(env, 401, { error: "codice di accesso sbagliato" });

      if (path === "/start") return json(env, 200, await start(env, now));
      if (path === "/movimenti") return json(env, 200, await movimenti(env, body, now));
      if (path === "/stato") {
        const s = await env.BANCA.get("session", "json");
        return json(env, 200, { connected: Boolean(s), validUntil: s?.validUntil || null });
      }
      if (path === "/scollega") {
        const s = await env.BANCA.get("session", "json");
        if (s?.id) await eb(env, "DELETE", `/sessions/${s.id}`).catch(() => {});
        await Promise.all(["session", CACHE_KEY, OLD_CACHE_KEY].map((k) => env.BANCA.delete(k)));
        return json(env, 200, { connected: false });
      }
      return json(env, 404, { error: "percorso sconosciuto" });
    } catch (e) {
      /* nei log solo percorso, stato e codice d'errore: niente importi, conti, sessioni o token */
      console.error(errorLogLine(path, e));
      return json(env, 502, { error: "Enable Banking non risponde", status: e.status || null });
    }
  }
};
