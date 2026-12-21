import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { cycleSavingRate, savingRateSummary, monthlyLivingCostCents, emergencyFund, estimateLiquidity, monthlyGrowthCents, monthsToTarget } from "../js/core/kpi.js";
import { migrate } from "../js/data/migrate.js";
import { SCHEMA_VERSION } from "../js/data/schema.js";
import { NOW } from "./fixtures.js";

const snap = (startDate, endDate, salaryCents, expensesCents, monthlyPacCents, balanceCents, otherIncomeCents = 0) =>
  ({ startDate, endDate, salaryCents, otherIncomeCents, expensesCents, monthlyFixedCents: 25000, monthlyPacCents, balanceCents });

const SNAPS = [
  snap("2026-08-27", "2026-09-25", 200000, 120000, 40000, 15000),
  snap("2026-09-26", "2026-10-26", 200000, 150000, 40000, -15000),
  snap("2026-10-27", "2026-11-26", 200000, 90000, 40000, 45000, 10000)
];

describe("tasso di risparmio", () => {
  test("accantonato più saldo, diviso le entrate", () => {
    assert.deepEqual(cycleSavingRate(SNAPS[0]), { incomeCents: 200000, savedCents: 55000, rate: 0.275 });
    assert.equal(cycleSavingRate(SNAPS[1]).savedCents, 25000);
    assert.equal(cycleSavingRate({ ...SNAPS[0], salaryCents: 0 }), null);
  });

  test("media pesata sugli ultimi tre cicli e quota già accantonata nel ciclo in corso", () => {
    const r = savingRateSummary(SNAPS, { baseIncome: 200000, extraIncomeCents: 0, monthlyPacCents: 40000 });
    assert.equal(r.cycles, 3);
    assert.equal(r.avg, (55000 + 25000 + 85000) / 610000);
    assert.equal(r.planned, 0.2);
  });

  test("senza cicli chiusi la media manca", () => {
    const r = savingRateSummary([], { baseIncome: 0, extraIncomeCents: 0, monthlyPacCents: 40000 });
    assert.equal(r.avg, null);
    assert.equal(r.planned, null);
  });
});

describe("fondo di emergenza", () => {
  test("mese tipo: fisse più media delle variabili", () => {
    assert.deepEqual(monthlyLivingCostCents(SNAPS, { monthlyFixedCents: 25000 }), { cents: 145000, fromCycles: 3 });
    assert.deepEqual(monthlyLivingCostCents([], { monthlyFixedCents: 25000, budgetVariabilePianificato: 100000 }), { cents: 125000, fromCycles: 0 });
  });

  test("mesi coperti e stato", () => {
    assert.equal(emergencyFund(290000, 145000).status, "low");
    assert.equal(emergencyFund(290000, 145000).months, 2);
    assert.equal(emergencyFund(290000, 145000).missingCents, 145000);
    assert.equal(emergencyFund(435000, 145000).status, "ok");
    assert.equal(emergencyFund(870000, 145000).status, "good");
    assert.equal(emergencyFund(100, 0), null);
  });

  test("obiettivo scelto in mesi: quanto serve e quanto manca", () => {
    const f = emergencyFund(140000, 53200, 6);
    assert.equal(f.targetMonths, 6);
    assert.equal(f.targetCents, 319200);
    assert.equal(f.missingCents, 179200);
    assert.equal(f.reached, false);
    assert.equal(emergencyFund(140000, 53200).missingCents, 19600);
    assert.equal(emergencyFund(200000, 53200, 3).reached, true);
    assert.equal(emergencyFund(-5000, 53200).missingCents, 159600);
  });

  test("di quanto cresce il conto in un mese e quando arrivi", () => {
    const withSaving = SNAPS.map((x) => ({ ...x, monthlySavingCents: 20000 }));
    assert.deepEqual(monthlyGrowthCents(withSaving, 20000), { cents: Math.round((35000 + 5000 + 65000) / 3), fromCycles: 3 });
    assert.deepEqual(monthlyGrowthCents([], 15000), { cents: 15000, fromCycles: 0 });
    assert.equal(monthsToTarget(19600, 15000), 2);
    assert.equal(monthsToTarget(0, 0), 0);
    assert.equal(monthsToTarget(19600, -100), null);
  });

  test("dalla v23 non c'è più un obiettivo del fondo da salvare", () => {
    assert.equal(migrate({ version: 17, settings: { payrollPayments: [] } }, NOW).data.settings.emergencyMonths, undefined);
    assert.equal(migrate({ version: 22, settings: { payrollPayments: [], emergencyMonths: 6 } }, NOW).data.settings.emergencyMonths, undefined);
  });

});

describe("soldi sul conto", () => {
  test("scritti una volta, poi crescono con risparmio tenuto e avanzi dei cicli che si chiudono dopo", () => {
    const withSaving = SNAPS.map((x) => ({ ...x, monthlySavingCents: 20000 }));
    assert.equal(estimateLiquidity(null, withSaving), null);
    const e = estimateLiquidity({ cents: 500000, date: "2026-09-20" }, withSaving);
    /* conta anche il ciclo non ancora chiuso il giorno in cui sono stati scritti */
    assert.equal(e.cycles, 3);
    assert.equal(e.addedCents, (15000 + 20000) + (-15000 + 20000) + (45000 + 20000));
    assert.equal(e.cents, 605000);
    assert.equal(estimateLiquidity({ cents: 1000, date: "2026-08-01" }, [{ ...SNAPS[1], monthlySavingCents: 0 }]).cents, 0);
  });

  test("migrazione: i soldi sul conto partono dall'ultimo patrimonio inserito", () => {
    const nw = [
      { id: "nw_2026-11", date: "2026-11-03", liquidityCents: 500000 },
      { id: "nw_2026-12", date: "2026-12-02", liquidityCents: 560000 }
    ];
    const d = migrate({ version: 16, settings: { payrollPayments: [] }, netWorth: nw }, NOW).data;
    assert.equal(d.version, SCHEMA_VERSION);
    assert.deepEqual(d.settings.liquidity, { cents: 560000, date: "2026-12-02" });
    assert.equal(migrate({ version: 15, settings: { payrollPayments: [] } }, NOW).data.settings.liquidity, null);
    assert.equal(migrate({ version: 17, settings: { payrollPayments: [], liquidity: { cents: -4, date: "x" } } }, NOW).data.settings.liquidity, null);
  });
});
