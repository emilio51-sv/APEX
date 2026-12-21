import { test } from "node:test";
import assert from "node:assert/strict";
import { totalLiquidity, liquidityShares } from "../js/core/liquidita.js";

const ledger = { cassaCents: 400000, investedCents: 50000 };
const fin = { cycle: { startStr: "2026-11-27", endStr: "2026-12-26" }, baseIncome: 170000, extraIncomeCents: 0, variableExpensesCents: 40000, fixedPostedCents: 25000, monthlyFixedCents: 30000, monthlyGoalsCents: 0, debitoCents: 5000, availableCents: 80000 };

test("somma spendibile del mese, Cassa e parte già impegnata; con i movimenti veri, il debito riportato non si toglie due volte", () => {
  const t = totalLiquidity(ledger, fin, { cents: 1, date: "2026-09-26" }, [{ currentCents: 240000 }]);
  assert.equal(t.cycleIncluded, true);
  assert.deepEqual(t.parts.map((p) => [p.key, p.cents]), [["spendibile", 80000], ["cassa", 400000], ["impegnati", 20000]]);
  assert.equal(t.totalCents, 500000);
  assert.deepEqual(t.excluded, { goalsCents: 240000, investedCents: 50000 });
});

test("risparmi scritti durante il ciclo: il mese in corso conta comunque per intero", () => {
  const t = totalLiquidity(ledger, fin, { cents: 1, date: "2026-12-01" }, []);
  assert.equal(t.cycleIncluded, true);
  assert.equal(t.totalCents, 500000);
});

test("da spendere: mai più dei soldi del mese sul conto; sotto zero se si è speso oltre il previsto", () => {
  const over = totalLiquidity(ledger, { ...fin, availableCents: 200000 }, { cents: 1, date: "2026-09-26" }, []);
  assert.deepEqual(over.parts.map((p) => [p.key, p.cents]), [["spendibile", 100000], ["cassa", 400000]]);
  const neg = totalLiquidity(ledger, { ...fin, availableCents: -20000 }, { cents: 1, date: "2026-09-26" }, []);
  assert.deepEqual(neg.parts.map((p) => [p.key, p.cents]), [["spendibile", -20000], ["cassa", 400000], ["impegnati", 120000]]);
  assert.equal(neg.totalCents, 500000);
});

test("senza soldi sul conto non c'è liquidità", () => {
  assert.equal(totalLiquidity(null, fin, null, []), null);
});

test("quote della barra solo sulle parti positive", () => {
  assert.deepEqual(liquidityShares([{ cents: 300 }, { cents: 100 }, { cents: -50 }]), [.75, .25, 0]);
});
