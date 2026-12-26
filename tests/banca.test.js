import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify, webcrypto } from "node:crypto";
import { readSummary, checkSummary, mergeTxs, clampSince, keyed, findMissing, daysLeft, renewDue, fetchDue, pruneDismissed, statusText, cleanBank, DEFAULT_BANK } from "../js/core/banca.js";
import { pemToPkcs8, toCents, slimTx, sameCode, cacheFresh, locked, jwtParts, b64url, ebErrorCode, redact, errorLogLine } from "../worker-banca/logic.js";
import { patchBancaConfig, patchBancaToml, checkCodice } from "../worker-banca/attiva-lib.mjs";
import { migrate } from "../js/data/migrate.js";
import { SCHEMA_VERSION } from "../js/data/schema.js";

const exp = (id, amountCents, date) => ({ id, type: "expense", amountCents, date, categoryId: "varie" });
const data = (transactions = [], o = {}) => ({ transactions, recurring: [], goals: [], ...o });
const bank = (txs, o = {}) => ({ ...DEFAULT_BANK, enabled: true, connected: true, since: "2026-12-01", txs, dismissed: [], ...o });

describe("controllo spese da Trade Republic", () => {
  test("le uscite uguali dello stesso giorno hanno chiavi diverse e stabili", () => {
    const k = keyed([{ d: "2026-12-10", c: 550, o: true }, { d: "2026-12-10", c: 550, o: true }, { d: "2026-12-10", c: 550, o: false }]);
    assert.deepEqual(k.map((t) => t.key), ["2026-12-10|-550|1", "2026-12-10|-550|2", "2026-12-10|+550|1"]);
  });

  test("i movimenti non validi non contano; quelli in attesa sì, con una chiave a parte", () => {
    assert.equal(keyed([{ d: "x", c: 1, o: true }, { d: "2026-12-10", c: 0, o: true }]).length, 0);
    assert.deepEqual(keyed([{ d: "2026-12-10", c: 550, o: true, p: true }]).map((t) => t.key), ["2026-12-10|-550|p|1"]);
  });

  test("un'uscita in attesa si segnala, e una volta registrata con la sua data non torna", () => {
    const pend = bank([{ d: "2026-12-18", c: 1250, o: true, p: true }]);
    assert.deepEqual(findMissing(data([]), pend), [{ key: "2026-12-18|-1250|p|1", d: "2026-12-18", c: 1250, p: true }]);
    const booked = bank([{ d: "2026-12-18", c: 1250, o: true }]);
    assert.deepEqual(findMissing(data([exp("x", 1250, "2026-12-18")]), booked), []);
  });

  test("riassunto del controllo", () => {
    const b = bank([{ d: "2026-12-10", c: 1000, o: true }, { d: "2026-12-11", c: 2000, o: true }, { d: "2026-12-12", c: 300, o: true }, { d: "2026-12-12", c: 9000, o: false }, { d: "2026-12-01", c: 50, o: true }], { since: "2026-12-05", dismissed: ["2026-12-12|-300|1"] });
    assert.equal(checkSummary(data([exp("a", 1000, "2026-12-10")]), b), "Dal 5 dic: 3 uscite e 1 entrate in banca · 1 uscite trovate in APEX · 1 ignorate · 1 da verificare");
  });

  test("riassunto dell'ultima lettura", () => {
    const now = new Date(2026, 11, 18, 18, 0);
    const b = bank([{ d: "2026-12-18", c: 100, o: true, p: true }, { d: "2026-12-17", c: 200, o: true }], { lastFetch: new Date(2026, 11, 18, 17, 40).getTime() });
    assert.equal(readSummary(b, now), "Ultima lettura oggi alle 17:40 · 2 movimenti, l'ultimo del 18 dic · 1 in attesa");
  });

  test("registrata solo con lo stesso importo nella stessa data", () => {
    const d = data([exp("a", 1000, "2026-12-10"), exp("f", 800, "2026-12-09"), exp("b", 550, "2026-12-08"), exp("c", 700, "2026-12-11"), exp("e", 5000, "2026-12-15")]);
    const b = bank([
      { d: "2026-12-10", c: 1000, o: true },  /* stessa data: registrata */
      { d: "2026-12-10", c: 800, o: true },   /* spesa del giorno prima: manca */
      { d: "2026-12-10", c: 550, o: true },   /* 2 giorni prima: manca */
      { d: "2026-12-10", c: 700, o: true },   /* spesa registrata il giorno dopo: manca */
      { d: "2026-12-18", c: 5000, o: true },  /* 50 € registrati 3 giorni prima: manca */
      { d: "2026-12-11", c: 10000, o: false } /* entrata: non si guarda */
    ]);
    assert.deepEqual(findMissing(d, b).map((t) => t.key), ["2026-12-18|-5000|1", "2026-12-10|-800|1", "2026-12-10|-550|1", "2026-12-10|-700|1"]);
  });

  test("una spesa registrata copre una sola uscita", () => {
    const d = data([exp("a", 500, "2026-12-05")]);
    const b = bank([{ d: "2026-12-05", c: 500, o: true }, { d: "2026-12-06", c: 500, o: true }]);
    assert.deepEqual(findMissing(d, b).map((t) => t.key), ["2026-12-06|-500|1"]);
  });

  test("niente prima dell'attivazione né ignorate; spese fisse e PAC si segnalano come le altre", () => {
    const d = data([], { recurring: [{ amountCents: 25000, active: true }], goals: [{ monthlyCents: 20000 }] });
    const b = bank([
      { d: "2026-11-30", c: 700, o: true },
      { d: "2026-12-02", c: 25000, o: true },
      { d: "2026-12-03", c: 900, o: true }
    ], { dismissed: ["2026-12-03|-900|1"] });
    assert.deepEqual(findMissing(d, b).map((t) => t.key), ["2026-12-02|-25000|1"]);
  });

  test("inizio del controllo: tra 35 giorni fa e oggi", () => {
    const now = new Date(2026, 11, 17);
    assert.equal(clampSince("2026-12-01", now), "2026-12-01");
    assert.equal(clampSince("2026-10-01", now), "2026-11-12");
    assert.equal(clampSince("2027-01-05", now), "2026-12-17");
    assert.equal(clampSince("", now), "2026-12-17");
  });

  test("le uscite da verificare restano anche quando escono dalla lettura della banca", () => {
    const saved = [{ d: "2026-11-20", c: 700, o: true }, { d: "2026-12-02", c: 300, o: true }, { d: "2026-12-05", c: 999, o: true }];
    const fresh = [{ d: "2026-12-02", c: 300, o: true }, { d: "2026-12-10", c: 450, o: true }];
    const merged = mergeTxs(saved, fresh);
    /* il 20 novembre è più vecchio della nuova lettura: resta; dal 2 dicembre vale la nuova lettura */
    assert.deepEqual(merged.map((t) => `${t.d}|${t.c}`), ["2026-12-10|450", "2026-12-02|300", "2026-11-20|700"]);
    assert.deepEqual(findMissing(data([]), bank(merged, { since: "2026-11-15" })).map((t) => t.d), ["2026-12-10", "2026-12-02", "2026-11-20"]);
    assert.deepEqual(mergeTxs(saved, []), saved);
  });

  test("le entrate registrate non coprono le uscite", () => {
    const d = data([{ id: "i", type: "income", amountCents: 1000, date: "2026-12-10" }]);
    assert.equal(findMissing(d, bank([{ d: "2026-12-10", c: 1000, o: true }])).length, 1);
  });

  test("scadenza del collegamento e avviso a 7 giorni", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    assert.equal(daysLeft("2027-03-17T14:09:00Z", now), 90);
    assert.equal(renewDue(bank([], { validUntil: "2026-12-30T00:00:00Z" }), now), false);
    assert.equal(renewDue(bank([], { validUntil: "2026-12-22T00:00:00Z" }), now), true);
    assert.equal(renewDue(bank([], { validUntil: "2026-12-22T00:00:00Z", enabled: false }), now), false);
    assert.match(statusText(bank([], { validUntil: "2027-03-17T14:09:00Z" }), now, { configured: true, hasCode: true }), /Collegato fino al 17 marzo/);
    assert.match(statusText(bank([]), now, { configured: false, hasCode: false }), /Non ancora disponibile/);
  });

  test("l'app chiede al server al massimo una volta l'ora", () => {
    const now = new Date(2026, 11, 17, 12);
    assert.equal(fetchDue({ lastFetch: null }, now), true);
    assert.equal(fetchDue({ lastFetch: now.getTime() - 50 * 60e3 }, now), false);
    assert.equal(fetchDue({ lastFetch: now.getTime() - 3600e3 }, now), true);
  });

  test("le ignorate più vecchie di 60 giorni si tolgono", () => {
    assert.deepEqual(pruneDismissed(["2026-09-01|-100|1", "2026-12-01|-100|1"], new Date(2026, 11, 17)), ["2026-12-01|-100|1"]);
  });

  test("migrazione: spento di base e ripulito", () => {
    const { data: d } = migrate({ version: 19, settings: {}, transactions: [] }, new Date(2026, 11, 17));
    assert.ok(SCHEMA_VERSION >= 21);
    assert.equal(d.settings.bank.enabled, false);
    assert.deepEqual(cleanBank({ enabled: "sì", txs: [{ d: "2026-12-01", c: 5, o: true, extra: 1 }, { d: 3 }], dismissed: [7, "k"] }),
      { enabled: false, since: null, connected: false, validUntil: null, lastFetch: null, readAt: null, txs: [{ d: "2026-12-01", c: 5, o: true }], dismissed: ["k"] });
  });
});

describe("server banca", () => {
  test("importi della banca in centesimi positivi", () => {
    assert.equal(toCents("-12.34"), 1234);
    assert.equal(toCents("1234.56"), 123456);
    assert.equal(toCents("-7.890000"), 789);
    assert.equal(toCents("-1.005"), 101);
    assert.equal(toCents("abc"), null);
  });

  test("al client arriva solo data, importo e segno", () => {
    assert.deepEqual(slimTx({ booking_date: "2026-12-17", transaction_amount: { amount: "-1.00", currency: "EUR" }, credit_debit_indicator: "DBIT", status: "BOOK", note: "x" }), { d: "2026-12-16", c: 100, o: true });
    assert.deepEqual(slimTx({ value_date: "2026-12-09", transaction_amount: { amount: "100.00" }, credit_debit_indicator: "CRDT", status: "PDNG" }), { d: "2026-12-09", c: 10000, o: false, p: true });
    assert.equal(slimTx({ transaction_amount: { amount: "1" } }), null);
    /* date con l'ora o vuote: conta il giorno, e se manca si passa alla data successiva */
    assert.equal(slimTx({ transaction_date: "2026-12-18T09:12:00Z", transaction_amount: { amount: "-10.00" } }).d, "2026-12-18");
    assert.equal(slimTx({ transaction_date: "", value_date: null, booking_date: "2026-12-18", transaction_amount: { amount: "-3.00" } }).d, "2026-12-17");
    /* senza data del pagamento: uscita contabilizzata al giorno prima; entrate e uscite in attesa restano */
    assert.equal(slimTx({ booking_date: "2027-01-01", value_date: "2027-01-01", transaction_amount: { amount: "-5.00" }, status: "BOOK" }).d, "2026-12-31");
    assert.equal(slimTx({ booking_date: "2026-12-18", transaction_amount: { amount: "1000.00" }, credit_debit_indicator: "CRDT", status: "BOOK" }).d, "2026-12-18");
    assert.equal(slimTx({ booking_date: "2026-12-18", transaction_amount: { amount: "-10.00" }, status: "PDNG" }).d, "2026-12-18");
    /* vale la data del pagamento, non quella di contabilizzazione */
    assert.equal(slimTx({ transaction_date: "2026-12-16", booking_date: "2026-12-17", transaction_amount: { amount: "-5.00" } }).d, "2026-12-16");
  });

  test("nei log niente dati bancari: solo percorso, stato e codice d'errore", () => {
    /* corpo d'errore inventato, con dentro tutto quello che non deve uscire */
    const body = { code: 422, error: "WRONG_TRANSACTIONS_PERIOD", message: "Account 3fa85f64-5717-4562-b3fc-2c963f66afa6 IT60X0542811101000000123456",
      detail: { transactions: [{ transaction_amount: { amount: "-12.34" }, remittance_information: ["Mario Rossi"] }] } };
    assert.equal(ebErrorCode(body), "WRONG_TRANSACTIONS_PERIOD");
    assert.equal(ebErrorCode({ error: "Mario Rossi -12.34" }), null);
    assert.equal(ebErrorCode({ raw: "<html>" }), null);
    const line = errorLogLine("/movimenti", { status: 422, code: ebErrorCode(body) });
    assert.equal(line, "/movimenti Enable Banking 422 WRONG_TRANSACTIONS_PERIOD");
    /* errori non di Enable Banking: il messaggio perde virgolette, cifre, email e token */
    const js = errorLogLine("/movimenti", new SyntaxError('Unexpected token \'M\', "Mario Rossi -12.34 IT60X0542811101000000123456" is not valid JSON'));
    assert.doesNotMatch(js, /Mario|Rossi|12|34|IT60/);
    assert.match(js, /^\/movimenti SyntaxError: Unexpected token/);
    assert.doesNotMatch(redact("IBAN IT60X0542811101000000123456 di mario@example.com, saldo 1234,56"), /\d|mario|IT60X/);
    assert.equal(errorLogLine("/x?iban=IT60", { status: 500 }), "/? Enable Banking 500");
  });

  test("codice di accesso: confronto esatto e blocco dopo 10 errori", () => {
    assert.equal(sameCode("abcdefghijkl", "abcdefghijkl"), true);
    assert.equal(sameCode("abcdefghijkm", "abcdefghijkl"), false);
    assert.equal(sameCode("", ""), false);
    const now = new Date();
    assert.equal(locked({ n: 10, at: now.getTime() - 60e3 }, now), true);
    assert.equal(locked({ n: 10, at: now.getTime() - 2 * 3600e3 }, now), false);
    assert.equal(locked({ n: 3, at: now.getTime() }, now), false);
    assert.equal(cacheFresh({ at: now.getTime() - 3600e3 }, now), true);
    assert.equal(cacheFresh({ at: now.getTime() - 7 * 3600e3 }, now), false);
  });

  for (const type of ["pkcs8", "pkcs1"]) {
    test(`firma RS256 con una chiave ${type.toUpperCase()} come quelle di Enable Banking`, async () => {
      const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const pem = privateKey.export({ type, format: "pem" });
      const key = await webcrypto.subtle.importKey("pkcs8", pemToPkcs8(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
      const { header, payload } = jwtParts("app-id", 1_800_000_000);
      const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
      const sig = Buffer.from(await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
      assert.equal(createVerify("RSA-SHA256").update(unsigned).verify(publicKey, sig), true);
      assert.equal(header.kid, "app-id");
      assert.equal(payload.exp - payload.iat, 3600);
    });
  }

  test("una chiave PEM con \\n letterali (incollata in un secret) funziona lo stesso", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).replace(/\n/g, "\\n");
    assert.ok(pemToPkcs8(pem).length > 100);
    assert.throws(() => pemToPkcs8("ciao"));
  });

  test("attivazione: configurazione e codice", () => {
    assert.match(patchBancaConfig('export const BANCA_SERVER_URL = "";\n', "https://apex-banca.x.workers.dev"), /BANCA_SERVER_URL = "https:\/\/apex-banca\.x\.workers\.dev";/);
    assert.match(patchBancaToml('id = ""', "abc"), /id = "abc"/);
    assert.equal(checkCodice("corto"), "deve avere almeno 12 caratteri");
    assert.equal(checkCodice("un codice con spazi"), "niente spazi");
    assert.equal(checkCodice("Abcdefgh1234"), null);
  });

  test("il server banca è di APEX e non ha segreti nel repository", async () => {
    const { readFileSync } = await import("node:fs");
    const toml = readFileSync(new URL("../worker-banca/wrangler.toml", import.meta.url), "utf8");
    assert.match(toml, /^name = "apex-banca"$/m);
    assert.match(toml, /^REDIRECT_URL = "https:\/\/emilio51-sv\.github\.io\/APEX\/"$/m);
    assert.ok(!/PRIVATE KEY|BANCA_CODICE =/.test(toml));
  });
});
