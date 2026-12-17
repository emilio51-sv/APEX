import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { chooseSource, openStorage, REV_KEY, REV_MAX_KEY } from "../js/data/persist.js";
import { STORAGE_KEY, PREMIGRATION_PREFIX } from "../js/data/schema.js";
import { Store } from "../js/data/store.js";
import { richData, NOW, memoryStorage } from "./fixtures.js";

const M = (o) => new Map(Object.entries(o));

/** IndexedDB finto: una mappa, con la possibilità di far fallire letture o scritture. */
function fakeIdb(initial = {}, { failWrite = false, corrupt = false } = {}) {
  const m = new Map(Object.entries(initial));
  return {
    m,
    async readAll() { return new Map(m); },
    async write(ops) {
      if (failWrite) throw new Error("QuotaExceededError");
      for (const [k, v] of ops) { if (v === null) m.delete(k); else m.set(k, corrupt ? v.slice(1) : v); }
    }
  };
}

describe("archivio: quale copia vince all'avvio", () => {
  test("primo avvio dopo l'aggiornamento: i dati di localStorage passano a IndexedDB", () => {
    assert.equal(chooseSource(M({ [STORAGE_KEY]: "a" }), M({})), "local");
    assert.equal(chooseSource(M({ apex2_data_v1: "a" }), M({})), "local");
  });
  test("app nuova senza dati: IndexedDB", () => assert.equal(chooseSource(M({}), M({})), "idb"));
  test("copie uguali: IndexedDB", () => assert.equal(chooseSource(M({ [STORAGE_KEY]: "a", [REV_KEY]: "3" }), M({ [STORAGE_KEY]: "a", [REV_KEY]: "3" })), "idb"));
  test("copia di riserva rimasta indietro: IndexedDB", () =>
    assert.equal(chooseSource(M({ [STORAGE_KEY]: "a", [REV_KEY]: "2" }), M({ [STORAGE_KEY]: "b", [REV_KEY]: "5" })), "idb"));
  test("avvio senza IndexedDB ha salvato dopo: localStorage", () =>
    assert.equal(chooseSource(M({ [STORAGE_KEY]: "b", [REV_KEY]: "6" }), M({ [STORAGE_KEY]: "a", [REV_KEY]: "5" })), "local"));
  test("una versione precedente dell'app ha scritto localStorage: localStorage", () =>
    assert.equal(chooseSource(M({ [STORAGE_KEY]: "b", [REV_KEY]: "5" }), M({ [STORAGE_KEY]: "a", [REV_KEY]: "5" })), "local"));
});

describe("archivio: migrazione da localStorage", () => {
  test("copia tutto, verifica, conserva una copia fissa e lascia intatto localStorage", async () => {
    const raw = JSON.stringify(richData());
    const local = memoryStorage({ [STORAGE_KEY]: raw, altro_sito: "x" });
    const idb = fakeIdb();
    const storage = await openStorage({ local, backend: idb });
    assert.equal(storage.idb, idb, "usa IndexedDB");
    assert.equal(idb.m.get(STORAGE_KEY), raw);
    assert.equal(idb.m.get(PREMIGRATION_PREFIX + "idb"), raw, "copia fissa dei dati com'erano");
    assert.equal(idb.m.has("altro_sito"), false, "solo le chiavi dell'app");
    assert.equal(local.getItem(STORAGE_KEY), raw, "localStorage non viene toccato");
    const s = new Store({ storage, now: () => NOW });
    assert.equal(s.data.transactions.length, 9);
  });

  test("scritture: memoria subito, IndexedDB e localStorage dopo flush", async () => {
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()) });
    const idb = fakeIdb();
    const storage = await openStorage({ local, backend: idb });
    const s = new Store({ storage, now: () => NOW });
    s.setSetting("quickMode", true);
    s.setSetting("maskAmounts", true);
    await s.flush();
    assert.equal(JSON.parse(idb.m.get(STORAGE_KEY)).settings.maskAmounts, true);
    assert.equal(idb.m.get(STORAGE_KEY), local.getItem(STORAGE_KEY), "la copia di riserva è uguale");
    assert.equal(idb.m.get(REV_KEY), local.getItem(REV_KEY));
    /* riapertura: stessi dati */
    const again = new Store({ storage: await openStorage({ local, backend: idb }), now: () => NOW });
    assert.equal(again.data.settings.maskAmounts, true);
  });

  test("copia non verificata: resta su localStorage e i dati ci sono tutti", async () => {
    const raw = JSON.stringify(richData());
    const local = memoryStorage({ [STORAGE_KEY]: raw });
    const storage = await openStorage({ local, backend: fakeIdb({}, { corrupt: true }) });
    assert.equal(storage.idb, null);
    assert.equal(new Store({ storage, now: () => NOW }).data.transactions.length, 9);
    assert.equal(local.getItem(PREMIGRATION_PREFIX + "3"), raw, "il documento originale resta conservato");
  });

  test("IndexedDB assente: funziona come prima su localStorage", async () => {
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()) });
    const storage = await openStorage({ local, factory: undefined });
    const s = new Store({ storage, now: () => NOW });
    s.setSetting("quickMode", true);
    assert.equal(JSON.parse(local.getItem(STORAGE_KEY)).settings.quickMode, true);
    assert.ok(Number(local.getItem(REV_KEY)) >= 1, "il contatore segue le scritture");
  });

  test("IndexedDB che non risponde: dopo il tempo massimo si usa localStorage", async () => {
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()) });
    const hang = { readAll: () => new Promise(() => {}), write: async () => {} };
    const storage = await openStorage({ local, backend: hang, timeoutMs: 20 });
    assert.equal(storage.idb, null);
    assert.equal(new Store({ storage, now: () => NOW }).data.transactions.length, 9);
  });

  test("senza IndexedDB lo spazio pieno viene segnalato", async () => {
    const local = memoryStorage();
    local.setItem = () => { throw new Error("QuotaExceededError"); };
    let reported = 0;
    const s = new Store({ storage: await openStorage({ local, factory: undefined }), now: () => NOW, onSaveError: () => reported++ });
    assert.equal(s.save(), false);
    assert.equal(reported, 1);
  });

  test("con IndexedDB la copia di riserva piena non blocca il salvataggio", async () => {
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()) });
    const idb = fakeIdb();
    const storage = await openStorage({ local, backend: idb });
    local.setItem = () => { throw new Error("QuotaExceededError"); };
    const s = new Store({ storage, now: () => NOW });
    s.setSetting("quickMode", true);
    assert.equal(s.save(), true);
    await s.flush();
    assert.equal(JSON.parse(idb.m.get(STORAGE_KEY)).settings.quickMode, true);
    /* al prossimo avvio vince IndexedDB, più recente della riserva */
    const again = new Store({ storage: await openStorage({ local, backend: idb }), now: () => NOW });
    assert.equal(again.data.settings.quickMode, true);
  });

  test("scrittura su IndexedDB fallita: viene segnalata e al riavvio vince localStorage", async () => {
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()) });
    const idb = fakeIdb();
    const storage = await openStorage({ local, backend: idb });
    let errors = 0;
    storage.onWriteError = () => errors++;
    storage.idb = fakeIdb({}, { failWrite: true });
    const s = new Store({ storage, now: () => NOW });
    s.setSetting("quickMode", true);
    await s.flush();
    assert.equal(errors, 1);
    const again = new Store({ storage: await openStorage({ local, backend: idb }), now: () => NOW });
    assert.equal(again.data.settings.quickMode, true);
  });

  test("copia di riserva rimasta indietro e IndexedDB che non si apre: sola lettura, nessuna spesa persa", async () => {
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()) });
    const idb = fakeIdb();
    const storage = await openStorage({ local, backend: idb });
    const s = new Store({ storage, now: () => NOW });
    s.setSetting("quickMode", true);
    await s.flush();
    /* da qui la riserva è piena: IndexedDB va avanti, localStorage no */
    const realSet = local.setItem.bind(local);
    local.setItem = (k, v) => { if (k === STORAGE_KEY) throw new Error("QuotaExceededError"); realSet(k, v); };
    s.setSetting("theme", "dark");
    s.setSetting("theme", "light");
    await s.flush();
    assert.ok(Number(local.getItem(REV_MAX_KEY)) > Number(local.getItem(REV_KEY)), "il contatore massimo va avanti anche senza spazio");
    /* avvio senza IndexedDB: la copia vecchia si legge ma non si scrive */
    let errors = 0;
    const hang = { readAll: () => new Promise(() => {}), write: async () => {} };
    const fallback = await openStorage({ local, backend: hang, timeoutMs: 20 });
    assert.equal(fallback.stale, true);
    const s2 = new Store({ storage: fallback, now: () => NOW, onSaveError: () => errors++ });
    assert.equal(s2.save(), false);
    assert.equal(errors, 1);
    /* al riavvio con IndexedDB tutto è come prima */
    const again = new Store({ storage: await openStorage({ local, backend: idb }), now: () => NOW });
    assert.equal(again.data.settings.theme, "light");
  });

  test("senza IndexedDB e copia aggiornata: si salva normalmente", async () => {
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()), [REV_KEY]: "4", [REV_MAX_KEY]: "4" });
    const storage = await openStorage({ local, factory: undefined });
    assert.equal(storage.stale, false);
    assert.equal(new Store({ storage, now: () => NOW }).save(), true);
  });

  test("le copie prima delle migrazioni lasciano localStorage quando sono al sicuro in IndexedDB", async () => {
    const key = PREMIGRATION_PREFIX + "9";
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()), [key]: "vecchio" });
    const idb = fakeIdb();
    await openStorage({ local, backend: idb });
    assert.equal(idb.m.get(key), "vecchio");
    assert.equal(local.getItem(key), null);
    const storage = await openStorage({ local, backend: idb });
    storage.setItem(PREMIGRATION_PREFIX + "10", "altro");
    await storage.flush();
    assert.equal(local.getItem(PREMIGRATION_PREFIX + "10"), null, "con IndexedDB la copia nuova non va in localStorage");
    assert.equal(idb.m.get(PREMIGRATION_PREFIX + "10"), "altro");
  });

  test("azzeramento: toglie i dati da entrambe le copie", async () => {
    const local = memoryStorage({ [STORAGE_KEY]: JSON.stringify(richData()) });
    const idb = fakeIdb();
    const s = new Store({ storage: await openStorage({ local, backend: idb }), now: () => NOW });
    s.clearAll();
    await s.flush();
    assert.equal(idb.m.has(STORAGE_KEY), false);
    assert.equal(idb.m.has(PREMIGRATION_PREFIX + "idb"), false);
    assert.equal(local.getItem(STORAGE_KEY), null);
    const again = new Store({ storage: await openStorage({ local, backend: idb }), now: () => NOW });
    assert.equal(again.data.transactions.length, 0);
  });
});
