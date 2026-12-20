/**
 * Funzioni pure del server dell'assistente (usate da worker.js e dai test, senza rete).
 *
 * Il server accetta solo richieste con la forma che usa APEX: due modelli, gli strumenti di APEX,
 * messaggi di solo testo, un tetto ai token. Tutto il resto si rifiuta, così chi avesse il codice
 * non può usare la chiave per altro. I dati del prompt passano di nuovo dalla whitelist dell'app.
 */
import { sanitizeAiContext, redact } from "../js/core/ai-privacy.js";

export const API_URL = "https://api.anthropic.com";
export const API_VERSION = "2026-10-21";

/** Modelli che APEX usa (core/assistant-ai.js): Haiku per le domande, Sonnet per i consigli. */
export const ALLOWED_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"];
export const ALLOWED_TOOLS = ["proponi_movimenti", "consiglio_risparmi"];
export const ALLOWED_BETAS = ["server-side-fallback-2026-07-01"];
export const MAX_TOKENS = 4000;
export const MAX_BODY = 200_000;
export const MAX_MESSAGES = 30;
export const MAX_MESSAGE_CHARS = 20_000;
export const MAX_SYSTEM_CHARS = 60_000;
const TOP_LEVEL = ["model", "max_tokens", "thinking", "system", "tools", "messages", "stream", "output_config", "betas", "fallbacks"];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const bad = (message) => ({ error: message });

/**
 * Blocco dei dati del prompt (<dati>...</dati>, poi note e importo): il JSON ripassa dalla whitelist,
 * il resto perde i dati bancari identificativi. Stesso testo se l'app l'ha già ripulito (cache intatta).
 */
export function cleanDataText(text) {
  const m = /^<dati>\n([\s\S]*?)\n<\/dati>([\s\S]*)$/.exec(text);
  if (!m) return null;
  let ctx;
  try { ctx = JSON.parse(m[1]); } catch (e) { return null; }
  return `<dati>\n${JSON.stringify(sanitizeAiContext(ctx))}\n</dati>${redact(m[2]).slice(0, 2000)}`;
}

/**
 * Controlla e ricostruisce il corpo per Anthropic.
 * @returns {{ body: object, betas: string[] } | { error: string }}
 */
export function checkRequest(input) {
  if (!isObj(input)) return bad("richiesta non valida");
  for (const k of Object.keys(input)) if (!TOP_LEVEL.includes(k)) return bad(`campo non ammesso: ${k.slice(0, 30)}`);
  if (!ALLOWED_MODELS.includes(input.model)) return bad("modello non ammesso");
  if (!Number.isInteger(input.max_tokens) || input.max_tokens < 1 || input.max_tokens > MAX_TOKENS) return bad("max_tokens non ammesso");
  const body = { model: input.model, max_tokens: input.max_tokens };

  if (input.thinking !== undefined) {
    if (!isObj(input.thinking) || !["disabled", "adaptive"].includes(input.thinking.type) || Object.keys(input.thinking).length !== 1) return bad("thinking non ammesso");
    body.thinking = { type: input.thinking.type };
  }

  /* prompt: due blocchi di testo, il secondo sono i dati */
  if (!Array.isArray(input.system) || input.system.length !== 2) return bad("prompt non valido");
  const system = [];
  for (const [i, b] of input.system.entries()) {
    if (!isObj(b) || b.type !== "text" || typeof b.text !== "string" || b.text.length > MAX_SYSTEM_CHARS) return bad("prompt non valido");
    const text = i === 1 ? cleanDataText(b.text) : b.text;
    if (text == null) return bad("dati non validi");
    const block = { type: "text", text };
    if (b.cache_control !== undefined) {
      if (!isObj(b.cache_control) || b.cache_control.type !== "ephemeral" || Object.keys(b.cache_control).length !== 1) return bad("cache non ammessa");
      block.cache_control = { type: "ephemeral" };
    }
    system.push(block);
  }
  body.system = system;

  if (input.tools !== undefined) {
    if (!Array.isArray(input.tools) || input.tools.length > ALLOWED_TOOLS.length) return bad("strumenti non ammessi");
    for (const t of input.tools) {
      if (!isObj(t) || !ALLOWED_TOOLS.includes(t.name) || "type" in t || !isObj(t.input_schema)) return bad("strumento non ammesso");
    }
    body.tools = input.tools;
  }

  if (!Array.isArray(input.messages) || !input.messages.length || input.messages.length > MAX_MESSAGES) return bad("messaggi non validi");
  const messages = [];
  for (const msg of input.messages) {
    if (!isObj(msg) || (msg.role !== "user" && msg.role !== "assistant") || typeof msg.content !== "string" || msg.content.length > MAX_MESSAGE_CHARS) return bad("messaggi non validi");
    messages.push({ role: msg.role, content: redact(msg.content) });
  }
  if (messages[0].role !== "user") return bad("messaggi non validi");
  body.messages = messages;

  if (input.stream !== undefined) {
    if (typeof input.stream !== "boolean") return bad("stream non valido");
    body.stream = input.stream;
  }
  if (input.output_config !== undefined) {
    const oc = input.output_config;
    if (!isObj(oc) || Object.keys(oc).some((k) => k !== "effort" && k !== "format")) return bad("output_config non ammesso");
    if (oc.effort !== undefined && !["low", "medium", "high"].includes(oc.effort)) return bad("effort non ammesso");
    if (oc.format !== undefined && !(isObj(oc.format) && oc.format.type === "json_schema" && isObj(oc.format.schema))) return bad("formato non ammesso");
    body.output_config = oc;
  }
  let betas = [];
  if (input.betas !== undefined) {
    if (!Array.isArray(input.betas) || input.betas.some((b) => !ALLOWED_BETAS.includes(b))) return bad("beta non ammessa");
    betas = [...new Set(input.betas)];
  }
  if (input.fallbacks !== undefined) {
    if (input.fallbacks !== "default" || !betas.length) return bad("fallbacks non ammesso");
    body.fallbacks = "default";
  }
  return { body, betas };
}

/** Intestazioni verso Anthropic: la chiave sta solo qui, dentro il server. */
export function anthropicHeaders(apiKey, betas) {
  const h = { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": API_VERSION };
  if (betas && betas.length) h["anthropic-beta"] = betas.join(",");
  return h;
}

/* ---------- accesso e limiti ---------- */

/** Codice dall'intestazione Authorization: Bearer <codice>. */
export function bearer(header) {
  const m = /^Bearer (\S{1,128})$/.exec(String(header || ""));
  return m ? m[1] : "";
}

/** Confronto a tempo costante del codice di accesso. */
export function sameCode(a, b) {
  const x = String(a || ""), y = String(b || "");
  if (!y || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

/** Troppi codici sbagliati: blocco di un'ora dopo 10 tentativi. */
export const MAX_FAILS = 10;
export const locked = (fails, now) => Boolean(fails && fails.n >= MAX_FAILS && now.getTime() - fails.at < 3600 * 1000);

/** Limiti dalle variabili del server (wrangler.toml), con valori prudenti se mancano. */
export function limitsFrom(env) {
  const n = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  return { minuto: n(env.AI_LIMITE_MINUTO, 10), giorno: n(env.AI_LIMITE_GIORNO, 150), meseMicros: Math.round(n(env.AI_LIMITE_MESE_USD, 5) * 1e6) };
}

/**
 * Conteggio dell'uso, in un solo valore KV (una scrittura per richiesta, il piano gratuito ne concede 1000 al giorno).
 * Le date sono in UTC: al server basta sapere minuto, giorno e mese.
 */
export function rollUsage(u, now) {
  const iso = now.toISOString();
  const day = iso.slice(0, 10), month = iso.slice(0, 7), minute = iso.slice(0, 16);
  const v = isObj(u) ? u : {};
  return {
    giorno: day, n: v.giorno === day ? v.n || 0 : 0,
    minuto: minute, nMin: v.minuto === minute ? v.nMin || 0 : 0,
    mese: month, micros: v.mese === month ? v.micros || 0 : 0
  };
}

/** Perché la richiesta supera i limiti, o null. */
export function overLimit(u, limits) {
  if (u.nMin >= limits.minuto) return "troppe richieste in un minuto";
  if (u.n >= limits.giorno) return "limite di richieste del giorno raggiunto";
  if (u.micros >= limits.meseMicros) return "limite di spesa del mese raggiunto";
  return null;
}

/* Prezzi come in core/assistant-ai.js (dollari per milione di token: input, output; letture cache). */
const PRICES = { "claude-haiku-5-5": [0.1, 0.5, 0.1], "claude-sonnet-5-5": [2, 10, 0.05] };

/** Costo di una risposta in milionesimi di dollaro, per il limite di spesa del mese. */
export function costMicros(model, usage) {
  if (!isObj(usage)) return 0;
  const key = Object.keys(PRICES).find((k) => String(model || "").startsWith(k)) || "claude-sonnet-5-5";
  const [pin, pout, read] = PRICES[key];
  const inTok = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25 + (usage.cache_read_input_tokens || 0) * read;
  return Math.round(inTok * pin + (usage.output_tokens || 0) * pout);
}

/** Modello e token usati, letti dagli eventi SSE di una risposta in streaming. */
export function usageFromSse(text) {
  let model = "", usage = {};
  for (const line of String(text).split("\n")) {
    if (!line.startsWith("data:")) continue;
    let ev;
    try { ev = JSON.parse(line.slice(5).trim()); } catch (e) { continue; }
    if (ev.type === "message_start" && isObj(ev.message)) { model = ev.message.model || model; usage = { ...usage, ...(ev.message.usage || {}) }; }
    if (ev.type === "message_delta" && isObj(ev.usage)) usage = { ...usage, ...ev.usage };
  }
  return { model, usage };
}

/* ---------- risposte e log ---------- */

/** Errore nel formato dell'API, che il client già sa leggere. */
export const apiError = (type, message) => ({ type: "error", error: { type, message } });

/** Tipo d'errore di Anthropic, solo se ha la forma di un'etichetta. */
export function errorType(data) {
  const t = isObj(data) && isObj(data.error) ? data.error.type : null;
  return typeof t === "string" && /^[a-z_]{1,40}$/.test(t) ? t : "errore";
}

/**
 * Errore di Anthropic da passare all'app. Una chiave rifiutata (401/403) diventa un errore del server,
 * così l'app non lo confonde con il codice di accesso sbagliato. Il messaggio resta solo se è quello
 * del credito finito; altrimenti un testo fisso.
 */
export function upstreamError(status, data) {
  const type = errorType(data);
  if (status === 401 || status === 403) return { status: 502, body: apiError("apex_chiave_server", "la chiave Anthropic del server non è valida") };
  const msg = isObj(data) && isObj(data.error) && typeof data.error.message === "string" && /credit balance/i.test(data.error.message)
    ? "Your credit balance is too low to access the Anthropic API." : `errore ${status}`;
  return { status, body: apiError(type, msg) };
}

/** Riga di log: percorso, stato e tipo d'errore. Mai codici, chiavi, prompt, messaggi o importi. */
export function logLine(path, status, type) {
  const where = /^\/[a-z0-9/]{1,20}$/.test(path) ? path : "/?";
  const t = typeof type === "string" && /^[a-z_]{1,40}$/.test(type) ? type : "errore";
  return `${where} ${status} ${t}`;
}
