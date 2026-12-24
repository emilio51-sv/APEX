import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { netWorth, moveEndpoints, checkMove, savingsFlow, guessGoalKind, cleanAccount } from "../js/core/patrimonio.js";
import { savingsLedger, cleanMove } from "../js/core/cassa.js";
import { isDateString } from "../js/core/dates.js";
import { isValidCents } from "../js/core/money.js";
import { migrate } from "../js/data/migrate.js";
import { SCHEMA_VERSION } from "../js/data/schema.js";
import { Store } from "../js/data/store.js";
import { NOW } from "./fixtures.js";

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } }; };
const LIQ = { totalCents: 500000, parts: [{ key: "spendibile", cents: 30000 }, { key: "cassa", cents: 450000 }, { key: "impegnati", cents: 20000 }] };
const GOALS = [
  { id: "g1", name: "PAC ETF", kind: "investimento", currentCents: 240000, monthlyCents: 20000 },
  { id: "g2", name: "Vacanza", kind: "obiettivo", currentCents: 60000, targetCents: 120000, monthlyCents: 10000, fromSaving: true }
];

describe("Patrimonio", () => {
  test("le voci finiscono nella classe giusta e i debiti si tolgono dal totale", () => {
    const accounts = [
      { id: "a1", name: "Conto titoli", kind: "titoli", cents: 800000, date: "2026-12-01" },
      { id: "a2", name: "Carta", kind: "carta", cents: 40000, date: "2026-12-01" },
      { id: "a3", name: "Buoni", kind: "buoni", cents: 8000, date: "2026-12-01" }
    ];
    const nw = netWorth({ liquidity: LIQ, ledger: { investedCents: 10000 }, goals: GOALS, accounts });
    const by = Object.fromEntries(nw.classes.map((c) => [c.key, c.cents]));
    assert.equal(by.liq, 500000);
    assert.equal(by.prot, 60000);
    assert.equal(by.inv, 240000 + 10000 + 800000);
    assert.equal(by.altro, 8000);
    assert.equal(by.debt, 40000);
    assert.equal(nw.assetsCents, 500000 + 60000 + 1050000 + 8000);
    assert.equal(nw.netCents, nw.assetsCents - 40000);
    assert.equal(nw.known, true);
  });

  test("senza soldi scritti né conti il patrimonio non è noto", () => {
    assert.equal(netWorth({ liquidity: null, ledger: null, goals: [], accounts: [] }).known, false);
  });

  test("si sposta solo tra Cassa e obiettivi, e mai più di quanto c'è", () => {
    const eps = moveEndpoints(LIQ, GOALS);
    assert.deepEqual(eps.map((e) => e.ref), ["cassa", "goal:g2"]);
    assert.equal(checkMove(eps, "cassa", "goal:g2", 100000), null);
    assert.match(checkMove(eps, "cassa", "goal:g2", 460000), /solo 4\.500,00\s€/);
    assert.ok(checkMove(eps, "cassa", "fondo", 100));
    assert.ok(checkMove(eps, "cassa", "cassa", 100));
    assert.ok(checkMove(eps, "cassa", "goal:g1", 100));
  });

  test("lo spostamento cambia la Cassa nel registro", () => {
    const liq = { cents: 400000, date: "2026-11-01" };
    const moves = [{ id: "m1", kind: "sposta", date: "2026-12-02", from: "goal:g2", to: "cassa", amountCents: 50000 }, { id: "m2", kind: "sposta", date: "2026-12-03", from: "cassa", to: "goal:g2", amountCents: 20000 }];
    const l = savingsLedger(liq, [], moves);
    assert.equal(l.cassaCents, 430000);
    assert.equal(cleanMove({ ...moves[0], to: "goal:g2" }, isDateString, isValidCents), null);
    assert.equal(cleanMove({ ...moves[0], to: "fondo" }, isDateString, isValidCents), null);
    assert.equal(cleanMove({ ...moves[0], to: "goal:<x>" }, isDateString, isValidCents), null);
    assert.equal(cleanMove(moves[1], isDateString, isValidCents).to, "goal:g2");
  });

  test("flusso del Piano: quote degli obiettivi, risparmio libero e avanzo previsto", () => {
    const f = savingsFlow({ monthlySavingCents: 30000 }, GOALS, 12345);
    assert.deepEqual(f.rows.map((r) => [r.key, r.cents]), [["goal:g1", 20000], ["goal:g2", 10000], ["saving", 20000], ["avanzo", 12345]]);
    assert.equal(savingsFlow({ monthlySavingCents: 0 }, [], -500).totalCents, 0);
  });

  test("tipo di piano dal nome e conti ben formati", () => {
    assert.equal(guessGoalKind("PAC ETF"), "investimento");
    assert.equal(guessGoalKind("Vacanza Giappone"), "obiettivo");
    assert.equal(cleanAccount({ id: "a", kind: "boh", cents: 1, date: "2026-01-01" }, isDateString, isValidCents), null);
    assert.equal(cleanAccount({ id: "a", kind: "crypto", cents: 1, date: "2026-01-01", name: "" }, isDateString, isValidCents).name, "Crypto");
  });
});

describe("Schema v22", () => {
  test("i piani esistenti diventano obiettivi o investimenti, palette Bicolore, nessun conto", () => {
    const { data } = migrate({ version: 21, settings: { payrollPayments: [] }, goals: [{ id: "g", name: "PAC", currentCents: 0, monthlyCents: 0, targetCents: 0 }, { id: "h", name: "Auto nuova" }], categories: [{ id: "x", nome: "Casa", key: "custom", icon: "casa", tone: 3, hidden: true }, { id: "y", nome: "Y", key: "custom", icon: "<b>", tone: 99 }] }, NOW);
    assert.equal(data.version, SCHEMA_VERSION);
    assert.deepEqual(data.goals.map((g) => g.kind), ["investimento", "obiettivo"]);
    assert.equal(data.settings.palette, "bicolore");
    assert.deepEqual(data.accounts, []);
    assert.deepEqual([data.categories[0].icon, data.categories[0].tone, data.categories[0].hidden], ["casa", 3, true]);
    assert.deepEqual([data.categories[1].icon, data.categories[1].tone, data.categories[1].hidden], [undefined, undefined, undefined]);
  });

  test("un conto non valido va in quarantena", () => {
    const { data } = migrate({ version: 22, settings: { payrollPayments: [] }, accounts: [{ id: "a", kind: "conto", cents: 100, date: "2026-12-01" }, { id: "b", kind: "x" }] }, NOW);
    assert.equal(data.accounts.length, 1);
    assert.equal(data.quarantine.at(-1).kind, "accounts");
  });
});

describe("Store", () => {
  test("spostare in un obiettivo e annullare", () => {
    const s = new Store({ storage: mem(), now: () => NOW });
    s.data.goals = [{ id: "g", name: "Vacanza", kind: "obiettivo", currentCents: 1000, monthlyCents: 0, targetCents: 0 }];
    const m = s.moveSavings({ from: "cassa", to: "goal:g", amountCents: 5000 });
    assert.equal(s.data.goals[0].currentCents, 6000);
    assert.equal(s.data.savingsMoves.length, 1);
    assert.ok(s.undoMove(m.id));
    assert.equal(s.data.goals[0].currentCents, 1000);
    assert.equal(s.data.savingsMoves.length, 0);
  });

  test("eliminare una categoria sposta i suoi movimenti", () => {
    const s = new Store({ storage: mem(), now: () => NOW });
    s.saveCategory({ id: "cat_casa", nome: "Casa", key: "custom", icon: "casa", tone: 2 });
    s.data.transactions = [{ id: "t", categoryId: "cat_casa", type: "expense", amountCents: 100, date: "2026-12-01" }];
    assert.equal(s.removeCategory("cat_casa", "varie").moved, 1);
    assert.equal(s.data.transactions[0].categoryId, "varie");
    assert.ok(!s.data.categories.some((c) => c.id === "cat_casa"));
  });
});
