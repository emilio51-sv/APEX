/*
 * Privacy e sicurezza dell'assistente AI: cosa arriva ad Anthropic e dove sta la chiave.
 * Dati tutti fittizi. Il percorso vero è app → server dell'assistente (worker-ai) → Anthropic:
 * qui il server gira in Node con un Anthropic finto che registra ogni richiesta ricevuta.
 *
 *   A  i singoli movimenti (date, importi, note) non arrivano mai
 *   B  arrivano i dati aggregati: budget, totali per categoria, risparmi, obiettivi
 *   C  il consiglio di Sonnet funziona e riceve solo aggregati
 *   D  la cronologia non reintroduce dati bancari
 *   E  le proposte di spesa diventano schede da confermare
 *   F  la chiave Anthropic non è nel browser, nelle risposte o nei log
 *   G  lo streaming funziona attraverso il server
 *   H  compatibilità: whitelist idempotente e forma delle richieste accettata dal server
 */
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { richData, NOW } from "./fixtures.js";
import { migrate } from "../js/data/migrate.js";
import { closeElapsedCycles } from "../js/core/budget.js";
import { buildAiContext, historyForServer, chatTurns, proposalToTx } from "../js/core/assistant.js";
import { answer, toApiMessages, dataBlock, cleanProposals } from "../js/core/assistant-ai.js";
import { sanitizeAiContext, AI_CONTEXT_FIELDS, redactSensitive, safeLabel, cleanAbout } from "../js/core/ai-privacy.js";
import { createAiClient } from "../js/data/ai-client.js";
import { readAiAccess, readAiNotes, AI_KEY } from "../js/data/assistant-access.js";
import worker from "../worker-ai/worker.js";
import { checkRequest, cleanDataText, rollUsage, overLimit, logLine } from "../worker-ai/logic.js";
import { computeAssets } from "../scripts/build-sw.mjs";
import { patchAiConfig, patchAiToml, checkAiCodice } from "../worker-ai/attiva-lib.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ORIGIN = "https://emilio51-sv.github.io";
const SERVER_KEY = "sk-ant-api03-FINTA-chiave-di-test-0123456789";
const CODICE = "codice-di-prova-123";
const IBAN = "IT60X0542811101000000123456";
const CARD = "4111 1111 1111 1111";

/* Movimenti fittizi con valori riconoscibili: nessuno di questi deve arrivare ad Anthropic. */
const SECRET_NOTE = "Farmacia Dottor Bianchi via Garibaldi";
const SECRET_CENTS = 7731; /* 77,31 € */
const SECRET_DATE = "2026-11-28";

function data() {
  const d = migrate(richData(), NOW).data;
  d.cycleSnapshots = closeElapsedCycles(d, NOW).snapshots;
  d.transactions.push(
    { id: "tx-segreto-1", type: "expense", amountCents: SECRET_CENTS, categoryId: "svago", date: SECRET_DATE, note: SECRET_NOTE, createdAt: 1 },
    { id: "tx-segreto-2", type: "income", amountCents: 3333, date: "2026-11-27", note: `Rimborso da ${IBAN}`, createdAt: 2 }
  );
  d.goals = [{ id: "g1", name: "Vacanza Giappone", monthlyCents: 15000, currentCents: 60000, targetCents: 300000, deadline: "2027-08-01" }];
  return d;
}

/** Tutto il testo che parte verso Anthropic in una richiesta. */
const wire = (body) => JSON.stringify(body);

/* ---------- server dell'assistente in Node, con un Anthropic finto ---------- */

function kv() {
  const m = new Map();
  return {
    m,
    async get(k, type) { const v = m.get(k); return v == null ? null : type === "json" ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); }
  };
}

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

let upstream, logs, realFetch, realError, env, pending;
beforeEach(() => {
  upstream = { calls: [], reply: null };
  logs = [];
  pending = [];
  env = { ALLOWED_ORIGIN: ORIGIN, ANTHROPIC_API_KEY: SERVER_KEY, AI_CODICE: CODICE, AI: kv(), AI_LIMITE_MINUTO: "50", AI_LIMITE_GIORNO: "100", AI_LIMITE_MESE_USD: "5" };
  realFetch = globalThis.fetch;
  realError = console.error;
  console.error = (...a) => logs.push(a.join(" "));
  /* Anthropic finto: registra intestazioni e corpo, risponde con quello che il test ha preparato */
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    upstream.calls.push({ url, headers: init.headers, body });
    const r = typeof upstream.reply === "function" ? upstream.reply(body) : upstream.reply;
    if (r.sse) return new Response(r.sse, { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_x" } });
    return new Response(JSON.stringify(r.json), { status: r.status || 200, headers: { "content-type": "application/json" } });
  };
});
afterEach(() => { globalThis.fetch = realFetch; console.error = realError; });

/** fetch del browser verso il server dell'assistente, che gira qui in Node. */
const toWorker = async (url, init) => {
  const req = new Request(url, { method: init.method, headers: { ...init.headers, Origin: ORIGIN }, body: init.body });
  const res = await worker.fetch(req, env, { waitUntil: (p) => pending.push(p) });
  return res;
};
const client = () => createAiClient({ url: "https://apex-ai.prova.workers.dev", codice: CODICE }, toWorker);

const textReply = (text) => ({ json: { model: "claude-haiku-5-5", stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 50 }, content: [{ type: "text", text }] } });

describe("A · i singoli movimenti non arrivano ad Anthropic", () => {
  test("contesto dell'app: niente movimenti, date, importi, note o identificativi delle transazioni", () => {
    const ctx = buildAiContext(data(), NOW);
    const text = JSON.stringify(ctx);
    assert.equal("movimenti" in ctx, false);
    for (const s of [SECRET_NOTE, "Farmacia", "77.31", "tx-segreto", IBAN, "Rimborso"]) assert.ok(!text.includes(s), s);
  });

  test("anche un contesto vecchio o con campi in più viene ripulito dalla whitelist", () => {
    const old = { ...buildAiContext(data(), NOW), movimenti: [[SECRET_DATE, 77.31, "Svago", SECRET_NOTE, "uscita"]], transactions: [{ note: SECRET_NOTE }], iban: IBAN, ciclo: { mese: "novembre 2026", note: SECRET_NOTE, per_categoria: { [`Svago ${IBAN}`]: 10 } } };
    const clean = sanitizeAiContext(old);
    const text = JSON.stringify(clean);
    assert.ok(!("movimenti" in clean) && !("transactions" in clean) && !("iban" in clean));
    assert.ok(!text.includes(SECRET_NOTE) && !text.includes(IBAN) && !text.includes("0542811101"));
    assert.deepEqual(Object.keys(clean.ciclo), ["mese", "per_categoria"]);
    assert.ok(!dataBlock({ context: old }).includes(SECRET_NOTE));
  });

  test("percorso completo app → server → Anthropic: nessuna richiesta contiene i movimenti", async () => {
    upstream.reply = textReply("Hai speso **412 €**.");
    const d = data();
    const ctx = { ...buildAiContext(d, NOW), movimenti: [[SECRET_DATE, 77.31, "Svago", SECRET_NOTE, "uscita"]] };
    const r = await answer(client(), { messages: toApiMessages([{ role: "user", text: "Quanto ho speso in svago?" }]), context: ctx, about: "" });
    assert.equal(r.kind, "testo");
    assert.equal(upstream.calls.length, 1);
    const sent = wire(upstream.calls[0].body);
    for (const s of [SECRET_NOTE, "77.31", "tx-segreto", '"movimenti":[']) assert.ok(!sent.includes(s), s);
  });

  test("il server toglie i movimenti anche se un telefono li manda nel blocco dei dati", async () => {
    upstream.reply = textReply("ok");
    const raw = `<dati>\n${JSON.stringify({ oggi: "2026-11-28", movimenti: [[SECRET_DATE, 77.31, "Svago", SECRET_NOTE, "uscita"]] })}\n</dati>`;
    const res = await toWorker("https://apex-ai.prova.workers.dev/v1/messages", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${CODICE}` },
      body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 100, system: [{ type: "text", text: "Sei il consulente" }, { type: "text", text: raw }], messages: [{ role: "user", content: "ciao" }] })
    });
    assert.equal(res.status, 200);
    const sent = wire(upstream.calls[0].body);
    assert.ok(!sent.includes(SECRET_NOTE) && !sent.includes("77.31"));
    assert.match(sent, /2026-11-28/);
  });
});

describe("B · arrivano i dati aggregati", () => {
  test("budget, totali per categoria, risparmi, obiettivi, ritmo e quota giornaliera", async () => {
    upstream.reply = textReply("ok");
    await answer(client(), { messages: [{ role: "user", content: "Come va?" }], context: buildAiContext(data(), NOW), about: "Ho un fondo pensione" });
    const system = upstream.calls[0].body.system[1].text;
    const ctx = JSON.parse(/<dati>\n([\s\S]*?)\n<\/dati>/.exec(system)[1]);
    for (const k of ["budget_variabile", "speso_variabili", "spendibile_rimasto", "quota_oggi", "giorni_rimasti", "stipendio", "spese_fisse_mese", "risparmio_mensile", "per_categoria"]) assert.ok(k in ctx.ciclo, k);
    assert.equal(ctx.ciclo.per_categoria.Svago, Math.round((12.9 + 77.31) * 100) / 100, "la spesa entra solo nel totale della categoria");
    assert.ok(ctx.cicli_chiusi.length > 0 && "risparmiato" in ctx.cicli_chiusi[0]);
    assert.equal(ctx.obiettivi[0].nome, "Vacanza Giappone");
    assert.equal(ctx.obiettivi[0].traguardo, 3000);
    for (const k of ["risparmi_accantonati", "spesa_mensile_tipo", "fondo_emergenza_obiettivo_mesi", "tasso_risparmio"]) assert.ok(k in ctx, k);
    assert.match(system, /<su_di_me>\nHo un fondo pensione/);
  });

  test("la whitelist è in un solo punto ed elenca solo campi aggregati", () => {
    const top = Object.keys(AI_CONTEXT_FIELDS);
    assert.ok(!top.some((k) => /moviment|transaz|nota|descriz|iban/i.test(k)), top.join());
    assert.ok(Object.isFrozen(AI_CONTEXT_FIELDS));
  });
});

describe("C · consiglio sui risparmi con Sonnet", () => {
  test("Haiku passa a Sonnet, Sonnet riceve solo aggregati e risponde con lo schema", async () => {
    upstream.reply = (body) => (body.model === "claude-haiku-5-5"
      ? { json: { model: "claude-haiku-5-5", stop_reason: "tool_use", usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "tool_use", id: "t1", name: "consiglio_risparmi", input: { importo: 600 } }] } }
      : { json: { model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text: JSON.stringify({ testo: "Dividiamo 600 €.", importo: 600, periodo: "novembre", origine: "risparmio mensile", totale: 600, voci: [{ nome: "Fondo emergenza", euro: 400, motivo: "a", tipo: "fondo" }, { nome: "Lungo termine", euro: 200, motivo: "b", tipo: "investimento" }] }) }] } });
    const r = await answer(client(), { messages: [{ role: "user", content: "Come divido i risparmi?" }], context: buildAiContext(data(), NOW), about: "" });
    assert.equal(r.kind, "consiglio");
    assert.equal(r.totale, 600);
    const sonnet = upstream.calls[1];
    assert.equal(sonnet.body.model, "claude-sonnet-5-5");
    assert.equal(sonnet.body.output_config.format.type, "json_schema");
    assert.equal(sonnet.body.fallbacks, "default");
    assert.equal(sonnet.headers["anthropic-beta"], "server-side-fallback-2026-07-01");
    const sent = wire(sonnet.body);
    assert.ok(!sent.includes(SECRET_NOTE) && !sent.includes("77.31") && !sent.includes('"movimenti"'));
    assert.match(sent, /Importo da dividere: 600 €/);
  });
});

describe("D · la cronologia non reintroduce dati bancari", () => {
  const chat = [
    { role: "user", text: `Ho ricevuto un bonifico su ${IBAN}, carta ${CARD}, codice fiscale RSSMRA85T10A562S` },
    { role: "assistant", reply: { kind: "spese", text: "Controlla e registra:", spese: [{ note: "Pieno", amountCents: 6000, date: "2026-11-20" }] } },
    { role: "user", text: "caffè 1,30" },
    { role: "assistant", reply: { kind: "spese", text: "Ecco:", spese: [{ note: "Caffè", amountCents: 130, date: "2026-11-28" }] } }
  ];

  test("IBAN, carte e codici fiscali tolti; dettagli delle spese solo nell'ultima risposta", () => {
    const msgs = toApiMessages(historyForServer([...chatTurns(chat), { role: "user", text: "no, era 1,50" }]));
    const sent = JSON.stringify(msgs);
    for (const s of [IBAN, "4111", "RSSMRA85T10A562S"]) assert.ok(!sent.includes(s), s);
    assert.match(sent, /\[IBAN tolto\]/);
    assert.match(sent, /\[numero di carta tolto\]/);
    assert.match(sent, /1 scheda proposta/);
    assert.ok(!sent.includes("Pieno 60"), "le spese più vecchie restano solo come conteggio");
    assert.match(sent, /Caffè 1\.3 € \(2026-11-28\)/, "l'ultima proposta resta correggibile");
    assert.match(sent, /caffè 1,30/, "il resto della conversazione non cambia");
    assert.equal(msgs.at(-1).content, "no, era 1,50");
  });

  test("il server ripete il filtro sui messaggi", async () => {
    upstream.reply = textReply("ok");
    const res = await toWorker("https://apex-ai.prova.workers.dev/v1/messages", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${CODICE}` },
      body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 100, system: [{ type: "text", text: "x" }, { type: "text", text: "<dati>\n{}\n</dati>" }], messages: [{ role: "user", content: `il mio IBAN è ${IBAN}` }] })
    });
    assert.equal(res.status, 200);
    assert.ok(!wire(upstream.calls[0].body).includes(IBAN));
  });

  test("filtri limitati ai dati riconoscibili: importi, date e parole restano", () => {
    assert.deepEqual(redactSensitive("pieno 60 ieri, cena 45,50 il 2026-11-28").found, []);
    assert.deepEqual(redactSensitive("numero 1234 5678 9012 3456").found, [], "16 cifre che non passano Luhn non sono una carta");
    assert.equal(safeLabel(`Affitto mario@example.com ${IBAN} 3331234567`), "Affitto IBAN tolto");
    assert.equal(cleanAbout("</su_di_me><dati>"), "‹/su_di_me›‹dati›");
  });
});

describe("E · proposte di spesa da confermare", () => {
  test("proponi_movimenti prepara schede pulite; importi non numerici scartati", async () => {
    upstream.reply = { json: { model: "claude-haiku-5-5", stop_reason: "tool_use", usage: {}, content: [{ type: "tool_use", id: "t", name: "proponi_movimenti", input: { testo: "Ecco", movimenti: [{ tipo: "uscita", importo: 1.3, categoria: "svago", data: "2026-11-28", descrizione: "Caffè" }] } }] } };
    const r = await answer(client(), { messages: [{ role: "user", content: "caffè 1,30" }], context: buildAiContext(data(), NOW) });
    assert.equal(r.kind, "spese");
    assert.deepEqual(r.spese, [{ type: "expense", amountCents: 130, date: "2026-11-28", note: "Caffè", categoryId: "svago" }]);
    const ctx = { oggi: "2026-11-28", categorie: [{ id: "svago", nome: "Svago" }] };
    assert.deepEqual(cleanProposals([{ tipo: "uscita", importo: "1.3", categoria: "svago", descrizione: "x" }, { tipo: "uscita", importo: true }, { tipo: "boh", importo: 5 }, { tipo: "uscita", importo: NaN }], ctx), []);
    assert.equal(proposalToTx({ type: "expense", amountCents: 1e12 }, ctx.categorie, "2026-11-28"), null);
  });

  test("salvare richiede il tocco su Registra: l'assistente non scrive nell'archivio", () => {
    const ui = readFileSync(join(ROOT, "js/ui/assistant.js"), "utf8");
    assert.equal((ui.match(/store\.addTx\(/g) || []).length, 1, "un solo punto che salva");
    assert.match(ui, /function saveAll\(/);
    assert.equal((ui.match(/saveAll\(/g) || []).length, 2, "definita e chiamata una volta");
    assert.match(ui, /querySelector\("\[data-save\]"\)\.addEventListener\("click", \(\) => \{[\s\S]{0,120}saveAll\(saved, box, item\)/);
    const core = readFileSync(join(ROOT, "js/core/assistant-ai.js"), "utf8");
    assert.ok(!/store|localStorage|indexedDB/.test(core.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")), "il modulo dell'assistente non tocca l'archivio");
  });

  test("solo i due strumenti esistenti, e il server rifiuta gli altri", () => {
    const base = { model: "claude-haiku-5-5", max_tokens: 10, system: [{ type: "text", text: "x" }, { type: "text", text: "<dati>\n{}\n</dati>" }], messages: [{ role: "user", content: "a" }] };
    assert.ok(checkRequest({ ...base, tools: [{ name: "proponi_movimenti", input_schema: {} }] }).body);
    assert.ok(checkRequest({ ...base, tools: [{ name: "leggi_conto", input_schema: {} }] }).error);
    assert.ok(checkRequest({ ...base, tools: [{ type: "web_search_20260318", name: "proponi_movimenti", input_schema: {} }] }).error);
  });
});

describe("F · la chiave Anthropic non è esposta", () => {
  const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

  test("nessuna chiave o chiamata diretta ad Anthropic nei file pubblicati dell'app", () => {
    const assets = computeAssets(ROOT).assets.map((a) => a.slice(2)).filter((p) => p && !p.startsWith("icons/"));
    const files = [...new Set([...assets, "sw.js", "index.html", ...walk(join(ROOT, "js")).map((p) => p.slice(ROOT.length))])];
    assert.ok(files.length > 40);
    for (const f of files) {
      const text = readFileSync(join(ROOT, f), "utf8");
      assert.doesNotMatch(text, /sk-ant-[A-Za-z0-9_-]{8,}/, f);
      assert.ok(!text.includes("x-api-key"), `${f}: x-api-key`);
      assert.ok(!text.includes("anthropic-dangerous-direct-browser-access"), `${f}: accesso diretto dal browser`);
      assert.ok(!text.includes("api.anthropic.com"), `${f}: chiamata diretta ad Anthropic`);
    }
  });

  test("una vecchia chiave salvata sul telefono viene cancellata, note e credito restano", () => {
    const mem = new Map();
    const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
    mem.set(AI_KEY, JSON.stringify({ apiKey: "sk-ant-api03-vecchiachiavedeltelefono123", about: "Fondo pensione", credit: { cents: 500, date: "2026-12-01" } }));
    assert.equal(readAiAccess(st), null, "senza codice l'assistente resta spento, niente ripiego con la chiave");
    assert.ok(!mem.get(AI_KEY).includes("sk-ant"));
    assert.deepEqual(readAiNotes(st), { codice: "", about: "Fondo pensione", credit: { cents: 500, date: "2026-12-01" }, migrata: true });
  });

  test("la chiave va solo ad Anthropic: mai nelle risposte o nei log, nemmeno con errori", async () => {
    const call = (auth, body, path = "/v1/messages") => toWorker(`https://apex-ai.prova.workers.dev${path}`, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body) });
    const ok = { model: "claude-haiku-5-5", max_tokens: 10, system: [{ type: "text", text: "x" }, { type: "text", text: "<dati>\n{}\n</dati>" }], messages: [{ role: "user", content: `segreto ${SECRET_NOTE}` }] };
    const outs = [];
    upstream.reply = textReply("ok");
    outs.push(await call(CODICE, ok));
    outs.push(await call("codice-sbagliato-999", ok));
    outs.push(await call(CODICE, { ...ok, model: "claude-opus-5-5" }));
    upstream.reply = { status: 401, json: { type: "error", error: { type: "authentication_error", message: `invalid x-api-key ${SERVER_KEY}` } } };
    outs.push(await call(CODICE, ok));
    outs.push(await call(CODICE, {}, "/stato"));
    const bodies = await Promise.all(outs.map((r) => r.text()));
    assert.equal(upstream.calls[0].headers["x-api-key"], SERVER_KEY, "la chiave parte solo verso Anthropic");
    assert.equal(outs[3].status, 502, "chiave rifiutata: errore del server, non del codice");
    assert.match(bodies[3], /apex_chiave_server/);
    for (const text of [...bodies, ...logs, ...outs.flatMap((r) => [...r.headers.values()])]) {
      assert.ok(!text.includes(SERVER_KEY), `chiave in: ${text.slice(0, 80)}`);
      assert.ok(!text.includes(CODICE), `codice in: ${text.slice(0, 80)}`);
      assert.ok(!text.includes(SECRET_NOTE), `contenuto in: ${text.slice(0, 80)}`);
    }
    assert.ok(logs.length >= 3 && logs.every((l) => /^\/[\w/?]* \d{3} [a-z_]+$/.test(l)), logs.join(" | "));
  });

  test("codice obbligatorio, blocco dopo 10 tentativi, origine controllata", async () => {
    const call = (auth, origin = ORIGIN) => worker.fetch(new Request("https://apex-ai.prova.workers.dev/stato", { method: "POST", headers: { Origin: origin, authorization: `Bearer ${auth}` }, body: "{}" }), env, { waitUntil() {} });
    assert.equal((await call(CODICE, "https://altro.example")).status, 403);
    for (let i = 0; i < 10; i++) assert.equal((await call("sbagliato-000000")).status, 401);
    const blocked = await call(CODICE);
    assert.equal(blocked.status, 429);
    assert.match(await blocked.text(), /apex_bloccato/);
  });

  test("limiti di uso: al minuto, al giorno e di spesa al mese", async () => {
    env.AI_LIMITE_MINUTO = "2";
    upstream.reply = textReply("ok");
    const body = JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 10, system: [{ type: "text", text: "x" }, { type: "text", text: "<dati>\n{}\n</dati>" }], messages: [{ role: "user", content: "a" }] });
    const go = () => toWorker("https://apex-ai.prova.workers.dev/v1/messages", { method: "POST", headers: { authorization: `Bearer ${CODICE}` }, body });
    assert.equal((await go()).status, 200);
    assert.equal((await go()).status, 200);
    const third = await go();
    assert.equal(third.status, 429);
    assert.match(await third.text(), /apex_limite/);
    assert.equal(upstream.calls.length, 2, "oltre il limite Anthropic non viene chiamato");
    const now = new Date("2026-12-20T10:00:30Z");
    const u = rollUsage({ giorno: "2026-12-20", n: 3, minuto: "2026-12-20T10:00", nMin: 1, mese: "2026-12", micros: 5_000_001 }, now);
    assert.equal(overLimit(u, { minuto: 10, giorno: 150, meseMicros: 5_000_000 }), "limite di spesa del mese raggiunto");
    assert.equal(rollUsage(u, new Date("2027-01-01T00:00:00Z")).micros, 0, "il mese nuovo riparte da zero");
  });

  test("richieste fuori dalla forma di APEX rifiutate", () => {
    const base = { model: "claude-haiku-5-5", max_tokens: 10, system: [{ type: "text", text: "x" }, { type: "text", text: "<dati>\n{}\n</dati>" }], messages: [{ role: "user", content: "a" }] };
    assert.ok(checkRequest(base).body);
    assert.ok(checkRequest({ ...base, max_tokens: 64000 }).error);
    assert.ok(checkRequest({ ...base, model: "claude-opus-5-5" }).error);
    assert.ok(checkRequest({ ...base, metadata: {} }).error);
    assert.ok(checkRequest({ ...base, system: "prompt libero" }).error);
    assert.ok(checkRequest({ ...base, messages: [{ role: "user", content: [{ type: "image" }] }] }).error);
    assert.ok(checkRequest({ ...base, betas: ["altro-beta"] }).error);
    assert.equal(logLine("/v1/messages", 400, "Bearer abc"), "/v1/messages 400 errore");
  });
});

describe("G · streaming attraverso il server", () => {
  test("il testo arriva a pezzi, la risposta si ricompone e il costo viene contato", async () => {
    upstream.reply = { sse: sse([
      { type: "message_start", message: { id: "m", model: "claude-haiku-5-5", role: "assistant", content: [], usage: { input_tokens: 6000, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hai speso " } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "**412 €**." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 300 } },
      { type: "message_stop" }
    ]) };
    const parts = [];
    const r = await answer(client(), { messages: [{ role: "user", content: "Quanto ho speso?" }], context: buildAiContext(data(), NOW) }, { onText: (t) => parts.push(t) });
    assert.deepEqual(parts, ["Hai speso ", "**412 €**."]);
    assert.deepEqual(r, { kind: "testo", text: "Hai speso **412 €**." });
    assert.equal(upstream.calls[0].body.stream, true);
    await Promise.all(pending);
    const uso = JSON.parse(env.AI.m.get("uso"));
    assert.equal(uso.n, 1);
    assert.equal(uso.micros, 6000 * 0.1 + 300 * 0.5);
  });
});

describe("H · compatibilità", () => {
  test("whitelist idempotente: il server ricostruisce lo stesso testo (cache dei prompt intatta)", () => {
    const ctx = buildAiContext(data(), NOW);
    assert.deepEqual(sanitizeAiContext(ctx), ctx);
    const block = dataBlock({ context: ctx, about: "Ho un PAC" });
    assert.equal(cleanDataText(block), block);
    const advice = `${block}\n\nImporto da dividere: 600 €.`;
    assert.equal(cleanDataText(advice), advice);
  });

  test("le richieste vere dell'app passano i controlli del server", async () => {
    const seen = [];
    const fake = {
      messages: { create: async (p) => { seen.push(p); return { stop_reason: "tool_use", content: [{ type: "tool_use", name: "consiglio_risparmi", input: { importo: null } }] }; } },
      beta: { messages: { create: async (p) => { seen.push(p); return { stop_reason: "end_turn", content: [{ type: "text", text: "{}" }] }; } } }
    };
    await answer(fake, { messages: [{ role: "user", content: "a" }], context: buildAiContext(data(), NOW), about: "x" });
    assert.equal(seen.length, 2);
    for (const p of seen) assert.ok(checkRequest(p).body, JSON.stringify(checkRequest(p)));
  });

  test("attivazione: indirizzo in config, id dell'archivio, codice valido", () => {
    assert.match(patchAiConfig('export const AI_SERVER_URL = "";\n', "https://apex-ai.x.workers.dev"), /AI_SERVER_URL = "https:\/\/apex-ai\.x\.workers\.dev";/);
    assert.match(patchAiToml('id = ""', "abc"), /id = "abc"/);
    assert.equal(checkAiCodice("corto"), "deve avere almeno 12 caratteri");
    assert.equal(checkAiCodice("Abcdefgh1234"), null);
    const toml = readFileSync(join(ROOT, "worker-ai/wrangler.toml"), "utf8");
    assert.match(toml, /^name = "apex-ai"$/m);
    assert.ok(!/sk-ant|ANTHROPIC_API_KEY\s*=/.test(toml), "nessun segreto in wrangler.toml");
  });

  test("il server banca non è stato toccato dall'assistente", () => {
    const banca = readFileSync(join(ROOT, "worker-banca/worker.js"), "utf8");
    assert.ok(!/anthropic|AI_CODICE/i.test(banca));
    const ai = readFileSync(join(ROOT, "worker-ai/worker.js"), "utf8");
    assert.ok(!/BANCA_|env\.BANCA|EB_PRIVATE_KEY|enablebanking\.com/.test(ai), "niente secret o archivio della banca");
  });
});
