/**
 * Liquidità totale: i soldi pronti da usare oggi, stimati. Modulo puro: riceve dati, non salva nulla.
 *
 * Si somma:
 *   - Cassa risparmi (`savingsLedger`): i soldi sul conto stimati dai cicli chiusi;
 *   - il ciclo in corso: quello che dello stipendio è ancora sul conto, cioè saldo del ciclo più
 *     risparmio mensile già messo da parte. Il debito riportato non si toglie di nuovo: il ciclo in
 *     rosso l'ha già tolto dalla Cassa. Se i soldi sul conto sono stati scritti durante questo ciclo,
 *     il ciclo è già dentro quella cifra e non si conta.
 * Non si sommano (restano a parte, per trasparenza): PAC e obiettivi accantonati, soldi investiti
 * dalla Cassa. Non sono pronti da usare e il loro valore cambia.
 */

import { isDateString, toLocalDateString, addDays } from "./dates.js";
import { dueDatesBetween } from "./recurring.js";

/**
 * Soldi del ciclo in corso ancora sul conto, con i movimenti veri: stipendio ed entrate extra meno le spese
 * registrate, le spese fisse arrivate alla loro data di addebito (registrate o no) e le quote di obiettivi e PAC (escono a inizio ciclo).
 * Il risparmio mensile resta dentro: è sul conto finché non lo dividi. Il debito riportato non si toglie:
 * il ciclo in rosso l'ha già tolto dalla Cassa.
 */
export const cycleCashCents = (fin) => (fin.baseIncome || 0) + (fin.extraIncomeCents || 0)
  - (fin.variableExpensesCents || 0) - (fin.fixedChargedCents ?? fin.fixedPostedCents ?? 0) - (fin.monthlyGoalsCents || 0);

/**
 * Spese fisse ancora da pagare in questo ciclo (da domani alla fine; quelle di oggi sono già tolte): quelle con un calendario noto
 * e non ancora registrate. Servono per la riga "dopo le spese previste".
 */
export function plannedChargesCents(data, fin, now) {
  const today = toLocalDateString(now);
  const from = toLocalDateString(addDays(now, -1));
  const ids = new Set((data.transactions || []).map((t) => t.id));
  let cents = 0;
  for (const r of data.recurring || []) {
    if (!r || r.active === false) continue;
    for (const d of dueDatesBetween(r, from, fin.cycle.endStr)) {
      if (d > today && !ids.has(`auto_${r.id}_${d}`)) cents += r.amountCents || 0;
    }
  }
  return cents;
}

/**
 * I soldi sul conto scritti a mano sono i risparmi messi da parte in quel giorno (la Cassa),
 * senza lo stipendio del ciclo in corso: quello conta a parte, con i movimenti veri del mese.
 * I cicli non ancora chiusi in quel giorno, quando si chiudono, portano i loro risparmi nella Cassa.
 * Resta come punto unico da cui leggere la cifra.
 */
export function anchorLiquidity(data) {
  const liq = data && data.settings && data.settings.liquidity;
  return liq && isDateString(liq.date) ? liq : null;
}

/**
 * @param {object|null} ledger risultato di `savingsLedger`
 * @param {object} fin risultato di `computeFinancials`
 * @param {{cents:number,date:string}|null} liquidity `settings.liquidity`
 * @param {Array} goals `data.goals`
 * @returns {null|{ totalCents, parts: Array<{ key, cents }>, cycleIncluded, excluded: { goalsCents, investedCents } }}
 */
export function totalLiquidity(ledger, fin, liquidity, goals = []) {
  if (!ledger || !liquidity) return null;
  /* il mese in corso conta sempre per intero: la cifra scritta sono solo i risparmi da parte */
  const cycleIncluded = Boolean(fin && fin.cycle && fin.baseIncome > 0 && liquidity.date <= fin.cycle.endStr);
  const cycleCents = cycleIncluded ? cycleCashCents(fin) : 0;
  /* il ciclo in corso è andato oltre tutte le entrate: il buco si copre subito con la Cassa,
     come farà la chiusura del ciclo */
  const gap = Math.max(0, -cycleCents);
  const fromCassaCents = Math.min(Math.max(0, ledger.cassaCents), gap);
  const parts = [
    { key: "cassa", cents: ledger.cassaCents - fromCassaCents },
    ...(cycleIncluded ? [{ key: "ciclo", cents: cycleCents + fromCassaCents }] : [])
  ];
  const goalsCents = (goals || []).reduce((a, g) => a + (Number.isFinite(g && g.currentCents) ? Math.max(0, g.currentCents) : 0), 0);
  return {
    totalCents: parts.reduce((a, p) => a + p.cents, 0),
    parts,
    cycleIncluded,
    cycleCents,
    cover: { fromCassaCents },
    excluded: { goalsCents, investedCents: ledger.investedCents || 0 }
  };
}

/** Quote della barra (0–1) per le parti positive; le negative non hanno segmento. */
export function liquidityShares(parts) {
  const pos = parts.map((p) => Math.max(0, p.cents));
  const sum = pos.reduce((a, c) => a + c, 0);
  return pos.map((c) => (sum > 0 ? c / sum : 0));
}
