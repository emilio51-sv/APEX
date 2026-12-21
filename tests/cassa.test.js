import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { savingsLedger, cleanMove } from "../js/core/cassa.js";
import { estimateLiquidity } from "../js/core/kpi.js";
import { isDateString } from "../js/core/dates.js";
import { isValidCents } from "../js/core/money.js";
import { migrate } from "../js/data/migrate.js";
import { NOW } from "./fixtures.js";

const snap = (startDate, endDate, balanceCents, monthlySavingCents = 15000) => ({ startDate, endDate, balanceCents, monthlySavingCents, expensesCents: 0 });
/* ogni ciclo lascia 468 € sul conto */
const SNAPS = [snap("2026-09-28", "2026-10-27", 31800), snap("2026-10-28", "2026-11-27", 31800)];
const LIQ = { cents: 46400, date: "2026-09-01" };

describe("Cassa risparmi", () => {
  test("i soldi scritti e i risparmi dei cicli chiusi stanno tutti nella Cassa; i nuovi sono da decidere", () => {
    const l = savingsLedger(LIQ, SNAPS, []);
    assert.equal(l.cassaCents, 140000);
    assert.equal(l.contoCents, 140000);
    assert.equal(l.fundCents, undefined);
    assert.equal(l.pendingCents, 93600);
    assert.deepEqual(l.pending.map((p) => p.startDate), ["2026-09-28", "2026-10-28"]);
  });

  test("decidere: una parte si investe, il resto resta nella Cassa; il ciclo non è più da decidere", () => {
    const moves = [{ id: "d1", kind: "destina", date: "2026-11-28", fundCents: 0, investCents: 10000, cycles: ["2026-10-28"] }];
    const l = savingsLedger(LIQ, SNAPS, moves);
    assert.equal(l.cassaCents, 140000 - 10000);
    assert.equal(l.investedCents, 10000);
    assert.deepEqual(l.pending.map((p) => p.startDate), ["2026-09-28"]);
    assert.equal(l.contoCents, estimateLiquidity(LIQ, SNAPS, moves).cents);
  });

  test("i soldi messi nel vecchio fondo restano nella Cassa", () => {
    const moves = [{ id: "d1", kind: "destina", date: "2026-11-28", fundCents: 30000, investCents: 0, cycles: ["2026-10-28"] }];
    assert.equal(savingsLedger(LIQ, SNAPS, moves).cassaCents, 140000);
  });

  test("una spesa dai risparmi esce dalla Cassa, mai più di quello che c'è", () => {
    const l = savingsLedger(LIQ, SNAPS, [{ id: "s1", kind: "spesa", date: "2026-12-05", amountCents: 120000, note: "Vacanza" }]);
    assert.equal(l.cassaCents, 20000);
    assert.equal(l.spentCents, 120000);
    assert.equal(savingsLedger(LIQ, SNAPS, [{ id: "s1", kind: "spesa", date: "2026-12-05", amountCents: 999999 }]).cassaCents, 0);
  });

  test("un ciclo in rosso toglie dalla Cassa", () => {
    const red = [snap("2026-09-28", "2026-10-27", -80000, 0)];
    const l = savingsLedger({ cents: 200000, date: "2026-09-01" }, red, []);
    assert.equal(l.cassaCents, 120000);
    assert.equal(l.history[0].cassaCents, -80000);
  });

  test("correggere i soldi sul conto riparte da lì: i movimenti di prima non contano più", () => {
    const moves = [{ id: "s1", kind: "spesa", date: "2026-12-05", at: 100, amountCents: 10000 }];
    assert.equal(savingsLedger({ cents: 300000, date: "2026-12-05", at: 200 }, SNAPS, moves).spentCents, 0);
    assert.equal(savingsLedger({ cents: 300000, date: "2026-12-05", at: 50 }, SNAPS, moves).spentCents, 10000);
  });

  test("v23: il fondo scritto a mano confluisce nella Cassa, gli spostamenti col fondo diventano con la Cassa", () => {
    const d = migrate({ version: 22, settings: { payrollPayments: [], emergencyMonths: 5, liquidity: { cents: 140000, fundCents: 50000, date: "2026-12-09" } },
      goals: [{ id: "g", name: "Vacanza", kind: "obiettivo", currentCents: 1000 }],
      savingsMoves: [
        { id: "m1", kind: "sposta", date: "2026-12-10", from: "cassa", to: "fondo", amountCents: 100 },
        { id: "m2", kind: "sposta", date: "2026-12-10", from: "fondo", to: "goal:g", amountCents: 200 },
        { id: "m3", kind: "spesa", date: "2026-12-10", amountCents: 500, fromFundCents: 300 }
      ] }, NOW).data;
    assert.deepEqual(d.settings.liquidity, { cents: 140000, date: "2026-12-09" });
    assert.equal(d.settings.emergencyMonths, undefined);
    assert.deepEqual(d.savingsMoves.map((m) => [m.id, m.from, m.to]), [["m2", "cassa", "goal:g"], ["m3", undefined, undefined]]);
    assert.equal(d.savingsMoves[1].fromFundCents, undefined);
    assert.equal(d.quarantine.length, 0);
    assert.equal(savingsLedger(d.settings.liquidity, [], d.savingsMoves).cassaCents, 140000 - 200 - 500);
  });

  test("movimenti non validi finiscono in quarantena con la migrazione", () => {
    assert.equal(cleanMove({ id: "x", kind: "spesa", date: "2026-12-01", amountCents: -5 }, isDateString, isValidCents), null);
    const d = migrate({ version: 18, settings: { payrollPayments: [] }, savingsMoves: [{ id: "a", kind: "spesa", date: "2026-12-01", amountCents: 500 }, { kind: "boh" }] }, NOW).data;
    assert.equal(d.savingsMoves.length, 1);
    assert.equal(d.quarantine.length, 1);
    assert.deepEqual(migrate({ version: 18, settings: { payrollPayments: [] } }, NOW).data.savingsMoves, []);
  });
});
