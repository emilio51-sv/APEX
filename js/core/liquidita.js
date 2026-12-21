/**
 * Liquidità totale: i soldi pronti da usare oggi, stimati. Modulo puro: riceve dati, non salva nulla.
 *
 * Si somma:
 *   - Cassa risparmi (`savingsLedger`): i soldi sul conto stimati dai cicli chiusi;
 *   - il ciclo in corso, diviso in due:
 *       · "spendibile": quanto si può ancora spendere davvero nel mese, cioè il Saldo del ciclo di Oggi;
 *       · "impegnati": il risparmio del mese (e l'eventuale rientro di un ciclo in rosso), ancora sul
 *         conto finché il ciclo non si chiude. Non si spende, ma c'è.
 *     Il debito riportato non si toglie di nuovo dal totale: il ciclo in rosso l'ha già tolto dalla Cassa.
 * Non si sommano (restano a parte, per trasparenza): PAC e obiettivi accantonati, soldi investiti
 * dalla Cassa. Non sono pronti da usare e il loro valore cambia.
 */

import { isDateString, toLocalDateString, addDays } from "./dates.js";
import { dueDatesBetween } from "./recurring.js";

/**
 * Soldi del ciclo in corso ancora sul conto: stipendio ed entrate extra meno le spese registrate,
 * tutte le spese fisse del mese e le quote di obiettivi e PAC. Fisse, obiettivi e PAC si tolgono
 * a inizio ciclo, come fa il Saldo del ciclo in Oggi: anche quelle non ancora addebitate sono già impegnate.
 * Il risparmio mensile resta dentro: è sul conto finché il ciclo non si chiude e passa nella Cassa.
 * Il debito riportato non si toglie: il ciclo in rosso l'ha già tolto dalla Cassa.
 */
export const cycleCashCents = (fin) => (fin.baseIncome || 0) + (fin.extraIncomeCents || 0)
  - (fin.variableExpensesCents || 0) - (fin.monthlyFixedCents || 0) - (fin.monthlyGoalsCents || 0);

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
 * @returns {null|{ totalCents, parts: Array<{ key: "spendibile"|"cassa"|"impegnati", cents }>, cycleIncluded, excluded: { goalsCents, investedCents } }}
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
  const cycleOnAccount = cycleCents + fromCassaCents;
  /* si può spendere al massimo quello che c'è: il Saldo del ciclo, ma mai più dei soldi del mese sul conto */
  const spendibile = Math.min(Number.isFinite(fin && fin.availableCents) ? fin.availableCents : cycleOnAccount, cycleOnAccount);
  const parts = [
    ...(cycleIncluded ? [{ key: "spendibile", cents: spendibile }] : []),
    { key: "cassa", cents: ledger.cassaCents - fromCassaCents },
    ...(cycleIncluded && cycleOnAccount - spendibile ? [{ key: "impegnati", cents: cycleOnAccount - spendibile }] : [])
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
