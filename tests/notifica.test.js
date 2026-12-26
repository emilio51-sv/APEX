import { test, describe } from "node:test";
import assert from "node:assert/strict";
import "../js/core/notifica.js";
import { computeFinancials, computeTodayQuota } from "../js/core/budget.js";
import { migrate } from "../js/data/migrate.js";
import { richData, NOW } from "./fixtures.js";

const N = globalThis.APEX_NOTIFICA;
/* ciclo di 30 giorni con 900 € di budget variabile: 30 € al giorno previsti */
const snap = (o) => ({ v: 1, date: "2026-12-08", cycleStart: "2026-11-28", cycleEnd: "2026-12-27", totalDays: 30, plannedCents: 90000, spentCycleCents: 0, spentTodayCents: 0, ...o });
const at = (y, m, d) => new Date(y, m - 1, d, 21);

describe("testo del promemoria serale", () => {
  test("meno del previsto, nessuna spesa oggi", () => {
    /* 11° giorno: previsti 330 €, spesi 285 € */
    const m = N.message(snap({ spentCycleCents: 28500 }), at(2026, 12, 8));
    assert.equal(m.title, "Hai speso 45 € meno del previsto");
    assert.match(m.body, /^Oggi nessuna spesa segnata/);
  });

  test("con spese di oggi e più del previsto", () => {
    assert.equal(N.message(snap({ spentCycleCents: 28500, spentTodayCents: 1800 }), at(2026, 12, 8)).body, "Oggi hai speso 18 €. Continua così.");
    const m = N.message(snap({ spentCycleCents: 34200, spentTodayCents: 4100 }), at(2026, 12, 8));
    assert.equal(m.title, "Hai speso 12 € più del previsto");
    assert.equal(m.body, "Oggi hai speso 41 €. Rallentando un po' torni in linea.");
  });

  test("in linea sotto l'euro, migliaia col punto", () => {
    assert.equal(N.message(snap({ spentCycleCents: 32950 }), at(2026, 12, 8)).title, "Sei in linea con il previsto");
    assert.equal(N.message(snap({ plannedCents: 9000000 }), at(2026, 12, 8)).title, "Hai speso 33.000 € meno del previsto");
  });

  test("riepilogo di ieri: il ritmo avanza e le spese di oggi sono zero", () => {
    const m = N.message(snap({ date: "2026-12-07", spentCycleCents: 28500, spentTodayCents: 2000 }), at(2026, 12, 8));
    assert.equal(m.title, "Hai speso 45 € meno del previsto");
    assert.match(m.body, /^Oggi nessuna spesa segnata/);
  });

  test("senza riepilogo, ciclo finito o senza budget: testo generico", () => {
    assert.deepEqual(N.message(null, at(2026, 12, 8)), N.FALLBACK);
    assert.deepEqual(N.message(snap(), at(2026, 12, 28)), N.FALLBACK);
    assert.deepEqual(N.message(snap({ plannedCents: 0 }), at(2026, 12, 8)), N.FALLBACK);
  });

  test("il riepilogo dai dati veri dà lo stesso ritmo della home", () => {
    const data = migrate(richData(), NOW).data;
    const fin = computeFinancials(data, NOW);
    const s = N.snapshot(fin, computeTodayQuota(fin, NOW), NOW);
    const m = N.message(s, NOW);
    const d = fin.differenzaRitmoCents;
    assert.ok(fin.budgetVariabilePianificato > 0 && Math.abs(d) >= 100);
    assert.match(m.title, new RegExp(String(Math.round(Math.abs(d) / 100))));
  });
});
