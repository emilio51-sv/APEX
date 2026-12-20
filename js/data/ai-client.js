/**
 * Client dell'assistente per il browser: parla con il server dell'assistente (worker-ai/), non con Anthropic.
 *
 * La chiave API di Anthropic sta solo sul server, come secret: qui non c'è e non passa mai.
 * Il telefono si presenta con il codice di accesso scelto da chi ha attivato il server
 * (intestazione Authorization); il server controlla il codice, i limiti di uso e la forma della
 * richiesta, poi la inoltra ad Anthropic. L'app non ha dipendenze né bundler, quindi niente SDK:
 * una fetch con gli stessi campi dell'API Messages.
 * Espone la stessa forma usata da core/assistant-ai.js: messages.create e beta.messages.create,
 * più messages.stream che riceve il testo mentre viene scritto (eventi SSE dell'API, passati dal server).
 */

/** Il codice di accesso al server dell'assistente: almeno 12 caratteri, niente spazi. */
export const looksLikeCode = (code) => typeof code === "string" && /^\S{12,128}$/.test(code.trim());

/** Senza risposta entro questo tempo la richiesta si interrompe (per lo streaming conta l'inizio della risposta). */
export const TIMEOUT_MS = 60_000;

export class AiError extends Error {
  constructor(status, type, message) {
    super(message || type || `errore ${status}`);
    this.status = status;
    this.type = type || "";
  }
  /** Credito finito sull'account Anthropic del server. */
  get noCredit() { return this.status === 400 && /credit balance/i.test(this.message); }
  /** Codice di accesso sbagliato. */
  get badCode() { return this.status === 401; }
  /** Troppi codici sbagliati: server bloccato per un'ora. */
  get locked() { return this.status === 429 && this.type === "apex_bloccato"; }
  /** Limite di uso del server (al minuto, al giorno o di spesa al mese). */
  get limit() { return this.status === 429 && this.type === "apex_limite"; }
  /** La chiave Anthropic sul server manca o non è valida. */
  get serverKey() { return this.type === "apex_chiave_server"; }
  /** Il server non ha avuto risposta in tempo. */
  get timeout() { return this.type === "timeout"; }
}

/** fetch con un limite di attesa per l'inizio della risposta. */
async function send(fetchImpl, url, init) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
  try {
    return await fetchImpl(url, { ...init, ...(ctl ? { signal: ctl.signal } : {}) });
  } catch (e) {
    if (ctl && ctl.signal.aborted) throw new AiError(0, "timeout", "il server non risponde");
    throw new AiError(0, "network", "rete non raggiungibile");
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const headers = (code) => ({ "content-type": "application/json", authorization: `Bearer ${String(code || "").trim()}` });

async function readError(res) {
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  return new AiError(res.status, data?.error?.type, data?.error?.message);
}

async function call(fetchImpl, server, path, body) {
  const res = await send(fetchImpl, server.url.replace(/\/+$/, "") + path, { method: "POST", headers: headers(server.codice), body: JSON.stringify(body || {}) });
  if (!res.ok) throw await readError(res);
  try { return await res.json(); } catch (e) { throw new AiError(502, "risposta_non_valida", "risposta non valida dal server"); }
}

/**
 * Ricompone un messaggio dagli eventi SSE dell'API, come lo darebbe messages.create.
 * feed riceve un evento alla volta (righe "event:" e "data:"); onText riceve i pezzi di testo appena arrivano.
 */
export function sseMessage() {
  let msg = null;
  const blocks = [];
  const json = [];
  return {
    feed(chunk, onText) {
      const data = chunk.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (!data) return;
      let ev;
      try { ev = JSON.parse(data); } catch (e) { return; }
      switch (ev.type) {
        case "message_start":
          msg = { ...ev.message, content: [] };
          break;
        case "content_block_start":
          blocks[ev.index] = { ...ev.content_block };
          if (ev.content_block?.type === "tool_use") json[ev.index] = "";
          break;
        case "content_block_delta": {
          const b = blocks[ev.index];
          const d = ev.delta || {};
          if (!b) break;
          if (d.type === "text_delta") { b.text = (b.text || "") + d.text; if (onText && d.text) onText(d.text); }
          else if (d.type === "input_json_delta") json[ev.index] += d.partial_json || "";
          break;
        }
        case "content_block_stop": {
          const b = blocks[ev.index];
          if (b && b.type === "tool_use") { try { b.input = json[ev.index] ? JSON.parse(json[ev.index]) : (b.input || {}); } catch (e) { b.input = {}; } }
          break;
        }
        case "message_delta":
          if (msg) { Object.assign(msg, ev.delta || {}); msg.usage = { ...(msg.usage || {}), ...(ev.usage || {}) }; }
          break;
        case "error":
          throw new AiError(ev.error?.type === "overloaded_error" ? 529 : 500, ev.error?.type, ev.error?.message);
        default:
          break;
      }
    },
    message() {
      if (!msg) throw new AiError(0, "network", "risposta incompleta");
      msg.content = blocks.filter(Boolean);
      return msg;
    }
  };
}

async function stream(fetchImpl, server, body, onText) {
  const res = await send(fetchImpl, server.url.replace(/\/+$/, "") + "/v1/messages", { method: "POST", headers: headers(server.codice), body: JSON.stringify({ ...body, stream: true }) });
  if (!res.ok) throw await readError(res);
  if (!res.body || typeof res.body.getReader !== "function") throw new AiError(502, "risposta_non_valida", "risposta non valida dal server");
  const acc = sseMessage();
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf = (buf + dec.decode(value, { stream: true })).replace(/\r\n/g, "\n");
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) { acc.feed(buf.slice(0, i), onText); buf = buf.slice(i + 2); }
    }
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError(0, "network", "connessione interrotta");
  }
  if (buf.trim()) acc.feed(buf, onText);
  return acc.message();
}

/**
 * @param {{ url: string, codice: string }} server indirizzo del server dell'assistente e codice di accesso
 */
export function createAiClient(server, fetchImpl = globalThis.fetch.bind(globalThis)) {
  if (!server || typeof server.url !== "string" || !/^https:\/\//.test(server.url)) throw new AiError(0, "non_configurato", "server dell'assistente non configurato");
  return {
    messages: {
      create: (p) => call(fetchImpl, server, "/v1/messages", p),
      stream: (p, onText) => stream(fetchImpl, server, p, onText)
    },
    beta: {
      /* le beta viaggiano nel corpo: il server le controlla e le mette nell'intestazione per Anthropic */
      messages: { create: (p) => call(fetchImpl, server, "/v1/messages", p) }
    },
    /** Controlla codice e server senza chiamare il modello (non costa niente). */
    check: () => call(fetchImpl, server, "/stato", {})
  };
}
