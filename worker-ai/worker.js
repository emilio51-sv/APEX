/**
 * APEX · server dell'assistente AI (Cloudflare Worker, piano gratuito). Istruzioni in LEGGIMI.md.
 *
 * Tiene la chiave API di Anthropic come secret e inoltra ad Anthropic le richieste dell'app:
 * la chiave non sta mai nel browser, nel repository, nei log o nelle risposte.
 * È un server separato da quello della banca: chiave, codice e archivio sono suoi.
 *
 *   POST /stato         controlla il codice; risponde con limiti e uso (non chiama il modello)
 *   POST /v1/messages   richiesta Messages di APEX (anche in streaming), controllata e inoltrata
 *
 * Ogni richiesta porta "Authorization: Bearer <codice>" (secret AI_CODICE; dopo 10 codici sbagliati
 * si blocca per un'ora) e passa i limiti di uso: al minuto, al giorno e di spesa al mese.
 *
 * Variabili: ALLOWED_ORIGIN, AI_LIMITE_MINUTO, AI_LIMITE_GIORNO, AI_LIMITE_MESE_USD
 * Secret:    ANTHROPIC_API_KEY, AI_CODICE
 * Archivio:  KV legato come AI (tentativi sbagliati e contatori di uso, niente contenuti)
 */
import {
  API_URL, MAX_BODY, checkRequest, anthropicHeaders, bearer, sameCode, locked, limitsFrom,
  rollUsage, overLimit, costMicros, usageFromSse, apiError, errorType, upstreamError, logLine
} from "./logic.js";

/** Attesa massima per l'inizio della risposta di Anthropic. */
const UPSTREAM_TIMEOUT_MS = 55_000;

function cors(env, res) {
  res.headers.set("Access-Control-Allow-Origin", env.ALLOWED_ORIGIN);
  res.headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.headers.set("Access-Control-Max-Age", "600");
  res.headers.set("Vary", "Origin");
  res.headers.set("Cache-Control", "no-store");
  return res;
}
const json = (env, status, data) => cors(env, new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }));
const fail = (env, path, status, type, message) => {
  console.error(logLine(path, status, type));
  return json(env, status, apiError(type, message));
};

async function checkCode(env, req, now) {
  const fails = await env.AI.get("fails", "json");
  if (locked(fails, now)) return "bloccato";
  if (sameCode(bearer(req.headers.get("Authorization")), env.AI_CODICE)) {
    if (fails) await env.AI.delete("fails");
    return null;
  }
  await env.AI.put("fails", JSON.stringify({ n: (fails?.n || 0) + 1, at: now.getTime() }), { expirationTtl: 3600 });
  return "codice";
}

async function addCost(env, micros) {
  if (!(micros > 0)) return;
  const u = rollUsage(await env.AI.get("uso", "json"), new Date());
  u.micros += micros;
  await env.AI.put("uso", JSON.stringify(u));
}

async function messages(env, ctx, input, path) {
  const checked = checkRequest(input);
  if (checked.error) return fail(env, path, 400, "invalid_request_error", checked.error);

  const now = new Date();
  const limits = limitsFrom(env);
  const usage = rollUsage(await env.AI.get("uso", "json"), now);
  const over = overLimit(usage, limits);
  if (over) return fail(env, path, 429, "apex_limite", over);
  usage.n += 1; usage.nMin += 1;
  await env.AI.put("uso", JSON.stringify(usage));

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), UPSTREAM_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(API_URL + "/v1/messages", {
      method: "POST", headers: anthropicHeaders(env.ANTHROPIC_API_KEY, checked.betas), body: JSON.stringify(checked.body), signal: ctl.signal
    });
  } catch (e) {
    clearTimeout(timer);
    return ctl.signal.aborted ? fail(env, path, 504, "timeout", "Anthropic non ha risposto in tempo") : fail(env, path, 502, "rete", "Anthropic non raggiungibile");
  }
  clearTimeout(timer);

  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    const out = upstreamError(res.status, data);
    console.error(logLine(path, res.status, errorType(data)));
    return json(env, out.status, out.body);
  }

  if (checked.body.stream) {
    if (!res.body) return fail(env, path, 502, "risposta_non_valida", "risposta vuota da Anthropic");
    /* i byte passano così come arrivano; una copia del testo serve solo a contare i token alla fine */
    const dec = new TextDecoder();
    let seen = "";
    let finish;
    ctx.waitUntil(new Promise((r) => { finish = r; }));
    const tap = new TransformStream({
      transform(chunk, c) { seen += dec.decode(chunk, { stream: true }); c.enqueue(chunk); },
      async flush() {
        try { const { model, usage: u } = usageFromSse(seen); await addCost(env, costMicros(model || checked.body.model, u)); } catch (e) { console.error(logLine(path, 200, "conteggio")); }
        seen = "";
        finish();
      },
      /* l'app ha chiuso prima della fine: niente conteggio, ma il server non resta in attesa */
      cancel() { seen = ""; finish(); }
    });
    return cors(env, new Response(res.body.pipeThrough(tap), { status: 200, headers: { "Content-Type": "text/event-stream" } }));
  }

  let data;
  try { data = await res.json(); } catch (e) { return fail(env, path, 502, "risposta_non_valida", "risposta non valida da Anthropic"); }
  ctx.waitUntil(addCost(env, costMicros(data?.model || checked.body.model, data?.usage)).catch(() => console.error(logLine(path, 200, "conteggio"))));
  return json(env, 200, data);
}

export default {
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    if (req.method === "OPTIONS") return cors(env, new Response(null, { status: 204 }));
    if (req.method !== "POST") return json(env, 405, apiError("metodo", "metodo non ammesso"));
    if (req.headers.get("Origin") !== env.ALLOWED_ORIGIN) return fail(env, path, 403, "origine", "origine non ammessa");
    if (!env.ANTHROPIC_API_KEY || !env.AI_CODICE) return fail(env, path, 503, "apex_chiave_server", "server non configurato");

    const now = new Date();
    try {
      const bad = await checkCode(env, req, now);
      if (bad === "bloccato") return fail(env, path, 429, "apex_bloccato", "troppi codici sbagliati: riprova tra un'ora");
      if (bad) return fail(env, path, 401, "apex_codice", "codice di accesso sbagliato");

      const text = await req.text();
      if (text.length > MAX_BODY) return fail(env, path, 413, "invalid_request_error", "richiesta troppo grande");
      let input;
      try { input = JSON.parse(text || "{}"); } catch (e) { return fail(env, path, 400, "invalid_request_error", "richiesta non valida"); }

      if (path === "/stato") {
        const limits = limitsFrom(env);
        const u = rollUsage(await env.AI.get("uso", "json"), now);
        return json(env, 200, { ok: true, limiti: { minuto: limits.minuto, giorno: limits.giorno, mese_usd: limits.meseMicros / 1e6 }, uso: { oggi: u.n, mese_usd: Math.round(u.micros / 1e4) / 100 } });
      }
      if (path === "/v1/messages") return await messages(env, ctx, input, path);
      return fail(env, path, 404, "not_found_error", "percorso sconosciuto");
    } catch (e) {
      /* nei log solo percorso, stato e tipo: mai il testo dell'errore, che potrebbe contenere dati */
      return fail(env, path, 500, "api_error", "errore del server");
    }
  }
};
