import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { getCycleAtOffset, getPayrollCycle } from "../js/core/cycle.js";
import { computeFinancialsForOffset, groupByDay } from "../js/core/budget.js";

const pay = (date) => ({ date, amountCents: 170000 });
const range = (c) => `${c.startStr}..${c.endStr}`;

describe("Movimenti: si passa da un ciclo all'altro, non da un mese all'altro", () => {
  /* oggi 18 dic; lo stipendio di novembre arriva il 19: con i mesi di calendario il 18 nov
     cadeva nel ciclo di ottobre e quello di novembre spariva */
  const settings = { payrollPayments: [pay("2026-09-26"), pay("2026-10-17"), pay("2026-11-19"), pay("2026-12-17")], cycleEndDay: 27 };
  const now = new Date(2026, 11, 18);

  test("all'indietro ogni ciclo compare una volta, in fila", () => {
    const got = [0, -1, -2, -3].map((o) => range(getCycleAtOffset(settings, now, o)));
    assert.deepEqual(got.slice(1), ["2026-11-19..2026-12-16", "2026-10-17..2026-11-18", "2026-09-26..2026-10-16"]);
    assert.equal(got[0].slice(0, 10), "2026-12-17");
  });

  test("prima del primo stipendio il ciclo stimato non si sovrappone", () => {
    const c = getCycleAtOffset(settings, now, -4);
    assert.equal(c.endStr, "2026-09-25");
    const c2 = getCycleAtOffset(settings, now, -5);
    assert.equal(c2.endStr, toPrev(c.startStr));
  });

  test("in avanti: cicli stimati consecutivi", () => {
    const c0 = getCycleAtOffset(settings, now, 0);
    const c1 = getCycleAtOffset(settings, now, 1);
    const c2 = getCycleAtOffset(settings, now, 2);
    assert.equal(c1.startStr, toNext(c0.endStr));
    assert.equal(c2.startStr, toNext(c1.endStr));
    assert.ok(c1.end - c1.start > 25 * 86400000);
  });

  test("computeFinancialsForOffset usa proprio quel ciclo", () => {
    const fin = computeFinancialsForOffset({ settings, transactions: [], recurring: [], categories: [], goals: [] }, now, -1);
    assert.equal(range(fin.cycle), "2026-11-19..2026-12-16");
    assert.equal(fin.daysPassed, fin.totalDays);
  });

  test("il ciclo corrente resta quello di sempre", () => {
    assert.equal(range(getCycleAtOffset(settings, now, 0)), range(getPayrollCycle(settings, now)));
  });
});

describe("lista per giorno", () => {
  test("nello stesso giorno dal più recente inserito", () => {
    const t = (id, createdAt) => ({ id, type: "expense", amountCents: 100, date: "2026-12-18", createdAt });
    const groups = groupByDay([t("a", 10), t("b", 30), t("c", 20)]);
    assert.deepEqual(groups[0].items.map((x) => x.id), ["b", "c", "a"]);
  });
});

function shift(str, d) { const [y, m, dd] = str.split("-").map(Number); const x = new Date(y, m - 1, dd + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; }
function toPrev(s) { return shift(s, -1); }
function toNext(s) { return shift(s, 1); }
