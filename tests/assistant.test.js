import { test, describe } from "node:test";
const sys = (call) => (Array.isArray(call.system) ? call.system.map((b) => b.text).join("\n") : call.system);
import assert from "node:assert/strict";
import { richData, NOW } from "./fixtures.js";
import { migrate } from "../js/data/migrate.js";
import { closeElapsedCycles } from "../js/core/budget.js";
import { buildAiContext, historyForServer, proposalToTx, describeReply, richText, MAX_HISTORY } from "../js/core/assistant.js";
import { readAiAccess, writeAiAccess, readSpend, addSpend, AI_KEY, SPEND_KEY } from "../js/data/assistant-access.js";
import { createAiClient, looksLikeCode, AiError } from "../js/data/ai-client.js";
import {
  toApiMessages, cleanProposals, cleanAdvice, answer, fastTools, MODEL_FAST, MODEL_ADVICE, MAX_TEXT, costMicros
} from "../js/core/assistant-ai.js";

const data = () => {
  const d = migrate(richData(), NOW).data;
  d.cycleSnapshots = closeElapsedCycles(d, NOW).snapshots;
  return d;
};

describe("contesto per l'assistente", () => {
  test("numeri del ciclo in euro, categorie e totali per categoria", () => {
    const c = buildAiContext(data(), NOW);
    assert.equal(c.oggi, "2026-11-28");
    assert.equal(c.ciclo.inizio, "2026-11-27");
    assert.equal(c.ciclo.stipendio, 1700);
    assert.equal(c.ciclo.speso_variabili, Math.round((45.5 + 12.9 + 8.99) * 100) / 100);
    assert.deepEqual(c.ciclo.per_categoria, { Benzina: 45.5, Svago: 12.9, Servizi: 8.99 });
    assert.ok(c.categorie.some((k) => k.id === "carburante" && k.nome === "Benzina"));
  });

  test("niente singoli movimenti: solo i totali per categoria degli ultimi tre cicli chiusi", () => {
    const c = buildAiContext(data(), NOW);
    assert.equal("movimenti" in c, false);
    assert.equal(c.cicli_chiusi.length, 3);
    assert.deepEqual(c.cicli_chiusi[0].per_categoria, { Auto: 900, Acquisti: 450 });
  });

  test("niente foto, impostazioni o iscrizioni push", () => {
    const d = data();
    d.settings.profilePhoto = "data:image/png;base64,AAAA";
    const text = JSON.stringify(buildAiContext(d, NOW));
    assert.ok(!text.includes("base64"));
    assert.ok(!text.includes("endpoint"));
  });

  test("soldi sul conto e mesi coperti quando ci sono", () => {
    const d = data();
    d.settings.liquidity = { cents: 420000, date: "2026-11-27" };
    const c = buildAiContext(d, NOW);
    assert.equal(typeof c.conto, "number");
    assert.ok(c.mesi_coperti > 0);
    assert.equal(buildAiContext(data(), NOW).conto, null);
  });
});

describe("conversazione e risposte nell'app", () => {
  test("storia: solo testo, gli ultimi turni, si parte da una domanda", () => {
    const turns = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `t${i}` }));
    const h = historyForServer(turns);
    assert.ok(h.length <= MAX_HISTORY);
    assert.equal(h[0].role, "user");
    assert.deepEqual(Object.keys(h[0]), ["role", "text"]);
  });

  test("una proposta diventa un movimento valido, mai nel futuro", () => {
    const cats = data().categories;
    assert.deepEqual(proposalToTx({ type: "expense", amountCents: 130, categoryId: "svago", date: "2026-11-28", note: "Caffè" }, cats, "2026-11-28"),
      { type: "expense", amountCents: 130, categoryId: "svago", date: "2026-11-28", note: "Caffè" });
    assert.equal(proposalToTx({ type: "expense", amountCents: 500, categoryId: "boh", date: "2027-01-01" }, cats, "2026-11-28").date, "2026-11-28");
    assert.equal(proposalToTx({ type: "expense", amountCents: 500, categoryId: "boh" }, cats, "2026-11-28").categoryId, "varie");
    assert.equal(proposalToTx({ type: "income", amountCents: 3000, categoryId: "svago", date: "2026-11-27" }, cats, "2026-11-28").categoryId, undefined);
    assert.equal(proposalToTx({ type: "expense", amountCents: -5 }, cats, "2026-11-28"), null);
    assert.equal(proposalToTx({ type: "expense", amountCents: 1.5 }, cats, "2026-11-28").amountCents, 2);
  });

  test("testo con grassetto e paragrafi, senza HTML dal modello", () => {
    assert.equal(richText("Hai speso **86 €**.\n\nBene"), "<p>Hai speso <b>86 €</b>.</p><p>Bene</p>");
    assert.ok(!richText("<img src=x onerror=alert(1)>").includes("<img"));
  });

  test("riassunto della risposta per il turno successivo", () => {
    assert.match(describeReply({ kind: "spese", text: "Ecco:", spese: [{ note: "Caffè", amountCents: 130, date: "2026-11-28" }] }), /Caffè 1.3 €/);
    assert.match(describeReply({ kind: "consiglio", text: "Proposta.", voci: [{ nome: "Fondo", euro: 250 }] }), /Fondo: 250 €/);
  });

  test("codice solo su questo telefono, fuori dai dati e dai backup", () => {
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
    mem.set("apex2_assistente_v1", JSON.stringify({ code: "vecchio" }));
    assert.equal(readAiAccess(storage), null);
    writeAiAccess({ codice: "codice-di-prova-123", about: "Fondo pensione", credit: { cents: 500, date: "2026-12-01" } }, storage);
    assert.deepEqual(readAiAccess(storage), { codice: "codice-di-prova-123", about: "Fondo pensione", credit: { cents: 500, date: "2026-12-01" } });
    assert.ok(mem.has(AI_KEY) && !mem.has("apex2_master_v1") && !mem.has("apex2_assistente_v1"));
    addSpend("2026-12-08", 1500, storage);
    addSpend("2026-12-08", 500, storage);
    addSpend("2026-12-08", 0, storage);
    assert.deepEqual(readSpend(storage), { "2026-12-08": 2000 });
    writeAiAccess(null, storage);
    assert.equal(readAiAccess(storage), null);
    assert.ok(!mem.has(SPEND_KEY), "spegnere cancella anche la spesa");
  });
});

describe("server: richieste all'assistente", () => {
  const ctx = { oggi: "2026-11-28", categorie: [{ id: "svago", nome: "Svago" }, { id: "carburante", nome: "Benzina" }, { id: "varie", nome: "Varie" }] };

  test("storico per l'API: ruoli alternati, inizia e finisce con una domanda", () => {
    assert.deepEqual(toApiMessages([{ role: "assistant", text: "ciao" }, { role: "user", text: " caffè 1,30 " }]), [{ role: "user", content: "caffè 1,30" }]);
    assert.deepEqual(toApiMessages([{ role: "user", text: "a" }, { role: "user", text: "b" }]), [{ role: "user", content: "a\nb" }]);
    assert.equal(toApiMessages([{ role: "user", text: "a" }, { role: "assistant", text: "b" }]), null);
    assert.equal(toApiMessages([]), null);
    assert.equal(toApiMessages([{ role: "user", text: "x".repeat(MAX_TEXT + 50) }])[0].content.length, MAX_TEXT);
  });

  test("movimenti proposti: centesimi interi, categorie note, date valide", () => {
    const out = cleanProposals([
      { tipo: "uscita", importo: 1.3, categoria: "svago", data: "2026-11-28", descrizione: "Caffè" },
      { tipo: "uscita", importo: 60, categoria: "inventata", data: "ieri", descrizione: "Pieno" },
      { tipo: "entrata", importo: 30, categoria: "svago", data: "2026-11-27", descrizione: "Rimborso" },
      { tipo: "uscita", importo: 0, categoria: "svago", data: "2026-11-28", descrizione: "x" }
    ], ctx);
    assert.deepEqual(out, [
      { type: "expense", amountCents: 130, date: "2026-11-28", note: "Caffè", categoryId: "svago" },
      { type: "expense", amountCents: 6000, date: "2026-11-28", note: "Pieno", categoryId: "varie" },
      { type: "income", amountCents: 3000, date: "2026-11-27", note: "Rimborso" }
    ]);
  });

  test("consiglio: voci positive e totale che torna", () => {
    const a = cleanAdvice({ testo: "Ok", totale: 999, voci: [{ nome: "Fondo", euro: 250, motivo: "m" }, { nome: "ETF", euro: 350.4, motivo: "m" }, { nome: "x", euro: -3, motivo: "" }] });
    assert.equal(a.totale, 600);
    assert.equal(a.voci.length, 2);
    assert.equal(cleanAdvice({ voci: [] }), null);
  });

  test("strumenti con schema rigido e categorie dell'app", () => {
    const [spese, consiglio] = fastTools(ctx);
    assert.equal(spese.strict, true);
    assert.deepEqual(spese.input_schema.properties.movimenti.items.properties.categoria.enum, ["svago", "carburante", "varie"]);
    assert.equal(consiglio.name, "consiglio_risparmi");
  });

  /** Client finto: registra le chiamate e restituisce le risposte preparate. */
  const fake = (fast, advice) => {
    const calls = [];
    return {
      calls,
      messages: { create: async (p) => { calls.push(p); return fast; } },
      beta: { messages: { create: async (p) => { calls.push(p); return advice; } } }
    };
  };
  const req = { messages: [{ role: "user", content: "domanda" }], context: ctx, about: "Ho un fondo pensione" };

  test("spese: Haiku propone, l'app conferma", async () => {
    const c = fake({ stop_reason: "tool_use", content: [{ type: "tool_use", name: "proponi_movimenti", input: { testo: "Ecco", movimenti: [{ tipo: "uscita", importo: 1.3, categoria: "svago", data: "2026-11-28", descrizione: "Caffè" }] } }] });
    const r = await answer(c, req);
    assert.equal(r.kind, "spese");
    assert.equal(r.spese[0].amountCents, 130);
    assert.equal(c.calls.length, 1);
    assert.equal(c.calls[0].model, MODEL_FAST);
    assert.match(sys(c.calls[0]), /<dati>/);
    assert.deepEqual(c.calls[0].thinking, { type: "disabled" });
    assert.ok(c.calls[0].system.every((b) => b.cache_control?.type === "ephemeral"), "prompt e dati in cache");
    assert.match(sys(c.calls[0]), /Ho un fondo pensione/);
  });

  test("domande: risponde Haiku con testo", async () => {
    const c = fake({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Hai speso **86 €**." }] });
    assert.deepEqual(await answer(c, req), { kind: "testo", text: "Hai speso **86 €**." });
  });

  test("risparmi: Haiku passa a Sonnet, che risponde con le voci", async () => {
    const c = fake(
      { stop_reason: "tool_use", content: [{ type: "tool_use", name: "consiglio_risparmi", input: { importo: 600 } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ testo: "Sul conto hai 3,6 mesi.", totale: 600, voci: [{ nome: "Fondo di emergenza", euro: 250, motivo: "a" }, { nome: "Lungo termine", euro: 350, motivo: "b" }] }) }] }
    );
    const r = await answer(c, req);
    assert.equal(r.kind, "consiglio");
    assert.equal(r.totale, 600);
    assert.equal(c.calls[1].model, MODEL_ADVICE);
    assert.equal(c.calls[1].output_config.format.type, "json_schema");
    assert.equal(c.calls[1].fallbacks, "default");
    assert.match(sys(c.calls[1]), /Importo da dividere: 600 €/);
    assert.doesNotMatch(sys(c.calls[1]), /"movimenti"/, "il consiglio usa i totali, non i movimenti");
    assert.doesNotMatch(sys(c.calls[0]), /"movimenti"/, "neanche Haiku riceve i movimenti");
    assert.equal(c.calls[1].output_config.effort, "low");
  });

  test("rifiuto del modello: messaggio semplice, nessun errore", async () => {
    const c = fake({ stop_reason: "refusal", content: [] });
    assert.equal((await answer(c, req)).kind, "testo");
  });
});

import { readChats, writeChats, chatTitle, CHATS_KEY, MAX_CHATS } from "../js/data/assistant-chats.js";
import { spendSummary, formatDollars } from "../js/core/assistant.js";

const memStorage = (quota = Infinity) => {
  const mem = new Map();
  return { mem, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { if (v.length > quota) throw new Error("pieno"); mem.set(k, v); }, removeItem: (k) => mem.delete(k) };
};

describe("più chat sul telefono", () => {
  test("salva, rilegge in ordine di aggiornamento e scarta le righe rotte", () => {
    const st = memStorage();
    writeChats([
      { id: "a", title: "Vecchia", updatedAt: 1, items: [{ role: "user", text: "ciao" }] },
      { id: "b", title: "Nuova", updatedAt: 5, items: [{ role: "user", text: "caffè" }, { role: "assistant", reply: { kind: "testo", text: "ok" } }, { role: "boh" }] }
    ], st);
    const list = readChats(st);
    assert.deepEqual(list.map((c) => c.id), ["b", "a"]);
    assert.equal(list[0].items.length, 2);
    assert.ok(st.mem.has(CHATS_KEY) && !st.mem.has("apex2_master_v1"));
  });

  test("al massimo MAX_CHATS; se lo spazio finisce toglie le più vecchie", () => {
    const st = memStorage();
    writeChats(Array.from({ length: MAX_CHATS + 5 }, (_, i) => ({ id: `c${i}`, title: "t", updatedAt: i, items: [] })), st);
    assert.equal(readChats(st).length, MAX_CHATS);
    const small = memStorage(300);
    assert.equal(writeChats(Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, title: "titolo abbastanza lungo", updatedAt: i, items: [] })), small), true);
    assert.ok(readChats(small).length < 10 && readChats(small)[0].id === "c9");
  });

  test("titolo dalla prima domanda, corto", () => {
    assert.equal(chatTitle("  quanto   ho speso? "), "quanto ho speso?");
    assert.ok(chatTitle("a".repeat(80)).length <= 48);
    assert.equal(chatTitle(""), "Chat");
  });
});

describe("credito dell'API", () => {
  test("costo di una risposta dai token, per modello", () => {
    assert.equal(costMicros("claude-haiku-5-5", { input_tokens: 10000, output_tokens: 1000 }), 1500);
    assert.equal(costMicros("claude-sonnet-5-5", { input_tokens: 10000, output_tokens: 1000 }), 30000);
    assert.equal(costMicros("claude-sonnet-5-5", null), 0);
  });

  test("spesa del mese e residuo dal credito caricato", () => {
    const days = { "2026-11-30": 500000, "2026-12-01": 20000, "2026-12-08": 30000, rotto: 5 };
    const s = spendSummary(days, { cents: 1000, date: "2026-12-01" }, "2026-12-08");
    assert.equal(s.monthCents, 5);
    assert.equal(s.sinceCents, 5);
    assert.equal(s.residualCents, 995);
    assert.equal(spendSummary(days, null, "2026-12-08").residualCents, null);
  });

  test("dollari leggibili, anche le frazioni di centesimo", () => {
    assert.equal(formatDollars(995), "9,95 $");
    assert.equal(formatDollars(4.2), "0,042 $");
  });

});

describe("chiamate al server dell'assistente", () => {
  const SERVER = { url: "https://apex-ai.prova.workers.dev", codice: "codice-di-prova-123" };
  const fakeFetch = (status, body) => {
    const calls = [];
    const f = async (url, init) => { calls.push({ url, init }); return { ok: status < 400, status, json: async () => body }; };
    f.calls = calls;
    return f;
  };

  test("forma del codice di accesso", () => {
    assert.equal(looksLikeCode("codice-di-prova-123"), true);
    assert.equal(looksLikeCode(" codice-di-prova-123 "), true);
    assert.equal(looksLikeCode("corto"), false);
    assert.equal(looksLikeCode("con degli spazi dentro"), false);
    assert.equal(looksLikeCode(undefined), false);
  });

  test("al server, con il codice; mai chiave Anthropic né accesso diretto dal browser", async () => {
    const f = fakeFetch(200, { content: [] });
    const c = createAiClient(SERVER, f);
    await c.messages.create({ model: MODEL_FAST, max_tokens: 10 });
    await c.beta.messages.create({ betas: ["uno"], model: MODEL_ADVICE });
    await c.check();
    const [a, b, k] = f.calls;
    assert.equal(a.url, "https://apex-ai.prova.workers.dev/v1/messages");
    assert.equal(a.init.headers.authorization, "Bearer codice-di-prova-123");
    for (const call of f.calls) {
      assert.equal(call.init.headers["x-api-key"], undefined);
      assert.equal(call.init.headers["anthropic-dangerous-direct-browser-access"], undefined);
      assert.ok(!call.url.includes("api.anthropic.com"));
    }
    assert.deepEqual(JSON.parse(b.init.body), { betas: ["uno"], model: MODEL_ADVICE }, "le beta vanno al server, che le controlla");
    assert.ok(k.url.endsWith("/stato"));
    assert.throws(() => createAiClient({ url: "", codice: "x" }, f), (e) => e.type === "non_configurato");
  });

  test("errori leggibili: credito finito, codice sbagliato, limiti, chiave del server, rete, tempo scaduto", async () => {
    const noCredit = createAiClient(SERVER, fakeFetch(400, { error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }));
    await assert.rejects(noCredit.messages.create({}), (e) => e instanceof AiError && e.noCredit);
    await assert.rejects(createAiClient(SERVER, fakeFetch(401, { error: { type: "apex_codice" } })).check(), (e) => e.badCode && !e.noCredit);
    await assert.rejects(createAiClient(SERVER, fakeFetch(429, { error: { type: "apex_limite" } })).check(), (e) => e.limit && !e.locked);
    await assert.rejects(createAiClient(SERVER, fakeFetch(429, { error: { type: "apex_bloccato" } })).check(), (e) => e.locked);
    await assert.rejects(createAiClient(SERVER, fakeFetch(502, { error: { type: "apex_chiave_server" } })).check(), (e) => e.serverKey);
    const off = createAiClient(SERVER, async () => { throw new TypeError("Failed to fetch"); });
    await assert.rejects(off.messages.create({}), (e) => e.status === 0 && e.type === "network");
  });
});

describe("prompt del consulente", () => {
  test("ruolo, ordine delle priorità e limiti approvati", async () => {
    const { FAST_SYSTEM, ADVICE_SYSTEM } = await import("../js/core/assistant-ai.js");
    assert.match(FAST_SYSTEM, /consulente di finanza personale/);
    assert.match(FAST_SYSTEM, /commercialista o CAF/);
    assert.match(FAST_SYSTEM, /non dici quando comprare o vendere/);
    const order = ["1. Debiti", "2. Fondo emergenza", "3. Spese note e obiettivi", "4. Fondo pensione", "5. Investimento a lungo termine"].map((s) => ADVICE_SYSTEM.indexOf(s));
    assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), "ordine delle priorità");
    assert.match(ADVICE_SYSTEM, /Non nominare prodotti/);
  });
});

describe("risposte che si scrivono mentre arrivano", () => {
  const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  const textEvents = [
    { type: "message_start", message: { id: "m", model: "claude-haiku-5-5", role: "assistant", content: [], usage: { input_tokens: 6000, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hai speso " } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "**412 €**." } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 300 } },
    { type: "message_stop" }
  ];

  test("ricompone testo e strumenti dagli eventi", async () => {
    const { sseMessage } = await import("../js/data/ai-client.js");
    const acc = sseMessage();
    const seen = [];
    sse(textEvents).split("\n\n").forEach((c) => acc.feed(c, (t) => seen.push(t)));
    const m = acc.message();
    assert.deepEqual(seen, ["Hai speso ", "**412 €**."]);
    assert.equal(m.content[0].text, "Hai speso **412 €**.");
    assert.equal(m.stop_reason, "end_turn");
    assert.deepEqual(m.usage, { input_tokens: 6000, output_tokens: 300 });

    const tool = sseMessage();
    sse([
      { type: "message_start", message: { model: "claude-haiku-5-5", content: [], usage: { input_tokens: 10 } } },
      { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: "proponi_movimenti", input: {} } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"testo":"Ecco","movi' } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: 'menti":[]}' } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 20 } }
    ]).split("\n\n").forEach((c) => tool.feed(c));
    assert.deepEqual(tool.message().content[0].input, { testo: "Ecco", movimenti: [] });
  });

  test("errore a metà flusso e flusso spezzato in pezzi qualsiasi", async () => {
    const { sseMessage, createAiClient, AiError } = await import("../js/data/ai-client.js");
    const acc = sseMessage();
    assert.throws(() => acc.feed(`data: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}`), (e) => e instanceof AiError && e.status === 529);
    const raw = new TextEncoder().encode(sse(textEvents).replace(/\n/g, "\r\n"));
    const body = new ReadableStream({ start(c) { for (let i = 0; i < raw.length; i += 7) c.enqueue(raw.slice(i, i + 7)); c.close(); } });
    let sent = null;
    const client = createAiClient({ url: "https://apex-ai.prova.workers.dev", codice: "codice-di-prova-123" }, async (url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, body }; });
    const parts = [];
    const m = await client.messages.stream({ model: "claude-haiku-5-5" }, (t) => parts.push(t));
    assert.equal(sent.stream, true);
    assert.equal(parts.join(""), "Hai speso **412 €**.");
    assert.equal(m.content[0].text, "Hai speso **412 €**.");
  });

  test("answer usa lo streaming solo se c'è chi ascolta", async () => {
    const calls = [];
    const msg = { model: "claude-haiku-5-5", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: "ok" }] };
    const client = { messages: { create: async () => { calls.push("create"); return msg; }, stream: async (p, on) => { calls.push("stream"); on("ok"); return msg; } } };
    const req = { messages: [{ role: "user", content: "a" }], context: { oggi: "2026-12-08", categorie: [] } };
    const got = [];
    assert.equal((await answer(client, req, { onText: (t) => got.push(t) })).text, "ok");
    await answer(client, req);
    assert.deepEqual(calls, ["stream", "create"]);
    assert.deepEqual(got, ["ok"]);
  });

  test("testo a metà: niente asterischi a vista", async () => {
    const { partialRichText } = await import("../js/core/assistant.js");
    assert.equal(partialRichText("Hai speso **41"), "<p>Hai speso <b>41</b></p>");
    assert.equal(partialRichText("Hai speso **"), "<p>Hai speso</p>");
    assert.equal(partialRichText("Hai speso *"), "<p>Hai speso</p>");
    assert.equal(partialRichText("**412 €** ok"), "<p><b>412 €</b> ok</p>");
  });
});

describe("il consulente conosce le regole di APEX", () => {
  test("cicli col nome del mese dello stipendio e quanto si è risparmiato", async () => {
    const { cycleMonthLabel } = await import("../js/core/assistant.js");
    assert.equal(cycleMonthLabel("2026-10-27"), "ottobre 2026");
    const c = buildAiContext(data(), NOW);
    assert.equal(c.ciclo.mese, "novembre 2026");
    const ott = c.cicli_chiusi.find((x) => x.mese === "ottobre 2026");
    assert.equal(ott.inizio, "2026-10-27");
    assert.equal(ott.risparmiato, ott.risparmio_mensile + ott.avanzo);
    assert.equal(ott.obiettivi, 200);
    assert.ok("gia_messo_da_parte" in c.obiettivi[0] && !("accantonato" in c.obiettivi[0]));
    assert.equal(c.spesa_mensile_tipo, Math.round((c.spesa_mensile_tipo_fisse + c.spesa_mensile_tipo_variabili) * 100) / 100);
  });

  test("regole nei due prompt, importo e periodo dichiarati, niente affermazioni su ciò che manca", async () => {
    const { FAST_SYSTEM, ADVICE_SYSTEM } = await import("../js/core/assistant-ai.js");
    for (const p of [FAST_SYSTEM, ADVICE_SYSTEM]) {
      assert.match(p, /<come_funziona_apex>/);
      assert.match(p, /risparmio mensile \+ avanzo/);
      assert.doesNotMatch(p, /Fonchim/);
    }
    assert.match(ADVICE_SYSTEM, /<importo_da_dividere>/);
    assert.match(ADVICE_SYSTEM, /non dire che non ce l'ha/);
    assert.match(FAST_SYSTEM, /non dire mai che una cosa non c'è/);
  });
});

describe("consiglio chiaro su somma e periodo", () => {
  test("lo schema chiede somma, periodo e origine; la pulizia li tiene senza tag", async () => {
    const { ADVICE_SCHEMA, cleanAdvice, ADVICE_SYSTEM, FAST_SYSTEM } = await import("../js/core/assistant-ai.js");
    for (const k of ["importo", "periodo", "origine"]) assert.ok(ADVICE_SCHEMA.required.includes(k), k);
    const a = cleanAdvice({ testo: "x", importo: 620, periodo: "ottobre · 27 ott – 26 nov", origine: "<b>600 €</b> risparmio mensile + 20 € avanzo", voci: [{ nome: "Fondo emergenza", euro: 620, motivo: "m" }] });
    assert.equal(a.periodo, "ottobre · 27 ott – 26 nov");
    assert.equal(a.origine, "600 € risparmio mensile + 20 € avanzo");
    assert.match(ADVICE_SYSTEM, /non metterla mai tra le voci/);
    for (const p of [ADVICE_SYSTEM, FAST_SYSTEM]) assert.match(p, /non scrivere mai i nomi dei blocchi/);
  });
});

test("costo: letture dalla cache di Sonnet a 0,05 volte l'input", () => {
  assert.equal(costMicros("claude-sonnet-5-5", { input_tokens: 0, cache_read_input_tokens: 1_000_000, output_tokens: 0 }), 100_000);
  assert.equal(costMicros("claude-haiku-5-5", { input_tokens: 0, cache_read_input_tokens: 1_000_000, output_tokens: 0 }), 10_000);
});

describe("costi dell'assistente nell'app", () => {
  test("media misurata o stima, e quante risposte ci stanno nel credito", async () => {
    const { costProfile, formatMicroDollars, COST_ESTIMATE_MICROS } = await import("../js/core/assistant.js");
    assert.deepEqual(costProfile({ n: 0, micros: 0 }, "consiglio"), { micros: COST_ESTIMATE_MICROS.consiglio, measured: 0, perCredit: null });
    const p = costProfile({ n: 4, micros: 1600 }, "domanda", 500);
    assert.equal(p.micros, 400);
    assert.equal(p.perCredit, 12500);
    assert.equal(formatMicroDollars(400), "0,0004 $");
    assert.equal(formatMicroDollars(12000), "0,012 $");
    assert.equal(formatMicroDollars(1250000), "1,25 $");
    const { formatCost } = await import("../js/core/assistant.js");
    assert.equal(formatCost(400, true), "meno di 0,01 $");
    assert.equal(formatCost(12000, true), "circa 0,012 $");
    assert.equal(formatCost(12000), "0,012 $");
  });

  test("statistiche per tipo sul telefono, cancellate quando si spegne l'assistente", async () => {
    const { readCostStats, addCostStat, COST_KEY } = await import("../js/data/assistant-access.js");
    const st = memStorage();
    addCostStat("domanda", 300, st); addCostStat("domanda", 500, st); addCostStat("consiglio", 9000, st); addCostStat("altro", 5, st); addCostStat("domanda", 0, st);
    assert.deepEqual(readCostStats(st), { domanda: { n: 2, micros: 800 }, consiglio: { n: 1, micros: 9000 } });
    writeAiAccess(null, st);
    assert.ok(!st.mem.has(COST_KEY));
  });
});
