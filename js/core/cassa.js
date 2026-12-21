/**
 * Cassa risparmi e fondo di emergenza. Modulo puro: riceve dati, non salva nulla.
 *
 * I soldi sul conto (scritti una volta in `settings.liquidity`) si dividono in due:
 *   - fondo di emergenza: all'inizio la parte dei soldi scritti che sta nell'obiettivo;
 *   - Cassa risparmi: il resto, più i risparmi di ogni ciclo chiuso dopo quella data
 *     (risparmio mensile tenuto + avanzo).
 * Ogni mese la persona decide che cosa fare dei risparmi entrati nella Cassa (`savingsMoves`):
 *   - "destina" (`cycles`: i cicli di cui decide i risparmi): una parte va nel fondo, una parte si investe (esce dal conto), il resto resta in Cassa;
 *   - "spesa": una spesa grossa pagata dai risparmi (es. vacanza), che non tocca il budget del ciclo.
 *     Prende dalla Cassa; dal fondo solo la parte `fromFundCents`, confermata dalla persona.
 *   - "sposta": soldi spostati a mano tra Cassa, fondo e obiettivi (`from`, `to`: "cassa" | "fondo" | "goal:<id>").
 *     Qui contano solo i lati Cassa e fondo; il saldo dell'obiettivo lo aggiorna lo store, insieme al movimento.
 * Un ciclo chiuso in rosso toglie prima dalla Cassa, poi dal fondo.
 * Fondo + Cassa = soldi sul conto stimati.
 */

/** Movimenti della Cassa fatti dopo che la persona ha scritto i soldi sul conto. */
export const movesAfter = (liquidity, moves) => (moves || []).filter((m) => m && (m.date > liquidity.date
  || (m.date === liquidity.date && (m.at || 0) >= (liquidity.at || 0))));

/** Cicli chiusi che contano dopo i risparmi scritti: quelli non ancora chiusi quel giorno. */
export const closedFrom = (snapshots, liquidity) => [...(snapshots || [])]
  .filter((s) => s && s.endDate && s.endDate >= liquidity.date)
  .sort((a, b) => a.startDate.localeCompare(b.startDate));

/** Quello che un ciclo chiuso ha lasciato sul conto: risparmio mensile tenuto + avanzo (negativo se in rosso). */
export const cycleSavedCents = (s) => (s.balanceCents || 0) + (s.monthlySavingCents || 0);

/**
 * @param {{cents:number,date:string}|null} liquidity
 * @param {Array} snapshots cicli chiusi
 * @param {Array} moves `savingsMoves`
 * @param {number} livingCostCents spesa di un mese tipo
 * @param {number} targetMonths obiettivo del fondo in mesi
 * @returns {null|{ fundCents, cassaCents, contoCents, investedCents, spentCents, targetCents, missingCents, full,
 *   pending: Array<{ startDate, endDate, savedCents }>, pendingCents, history: Array }}
 */
export function savingsLedger(liquidity, snapshots, moves, livingCostCents, targetMonths) {
  if (!liquidity || !Number.isFinite(liquidity.cents)) return null;
  const targetCents = livingCostCents > 0 ? targetMonths * livingCostCents : 0;
  const base = Math.max(0, liquidity.cents);
  /* il fondo scritto a mano, se c'è; altrimenti la parte dei soldi scritti che sta nell'obiettivo */
  let fund = Number.isFinite(liquidity.fundCents) ? Math.min(Math.max(0, liquidity.fundCents), base)
    : targetCents > 0 ? Math.min(base, targetCents) : 0;
  let cassa = base - fund;
  let invested = 0;
  let spent = 0;
  const history = [];
  const decided = new Set(movesAfter(liquidity, moves).filter((m) => m.kind === "destina").flatMap((m) => m.cycles || []));

  /* eventi in ordine di data: un ciclo chiuso conta il giorno dopo la sua fine (quando arriva lo stipendio) */
  const events = [
    ...closedFrom(snapshots, liquidity).map((s) => ({ date: s.endDate, order: 0, snap: s })),
    ...movesAfter(liquidity, moves).map((m) => ({ date: m.date, order: 1, move: m }))
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);

  const takeOut = (cents) => {
    const fromCassa = Math.min(cassa, cents);
    cassa -= fromCassa;
    const fromFund = Math.min(fund, cents - fromCassa);
    fund -= fromFund;
    return { fromCassa, fromFund };
  };

  for (const e of events) {
    if (e.snap) {
      const saved = cycleSavedCents(e.snap);
      if (saved >= 0) {
        cassa += saved;
        history.push({ date: e.date, kind: "entrata", startDate: e.snap.startDate, cassaCents: saved, fundCents: 0 });
      } else {
        const t = takeOut(-saved);
        history.push({ date: e.date, kind: "rosso", startDate: e.snap.startDate, cassaCents: -t.fromCassa, fundCents: -t.fromFund });
      }
      continue;
    }
    const m = e.move;
    if (m.kind === "destina") {
      const toFund = Math.min(m.fundCents || 0, cassa);
      cassa -= toFund;
      fund += toFund;
      const toInvest = Math.min(m.investCents || 0, cassa);
      cassa -= toInvest;
      invested += toInvest;
      history.push({ date: m.date, kind: "destina", id: m.id, cycles: m.cycles || [], cassaCents: -(toFund + toInvest), fundCents: toFund, investCents: toInvest });
    } else if (m.kind === "spesa") {
      const amount = m.amountCents || 0;
      const fromFundAllowed = Math.min(m.fromFundCents || 0, fund);
      const fromCassa = Math.min(cassa, amount - fromFundAllowed);
      cassa -= fromCassa;
      fund -= fromFundAllowed;
      spent += fromCassa + fromFundAllowed;
      history.push({ date: m.date, kind: "spesa", id: m.id, note: m.note || "", cassaCents: -fromCassa, fundCents: -fromFundAllowed });
    } else if (m.kind === "sposta") {
      let amount = m.amountCents || 0;
      if (m.from === "cassa") { amount = Math.min(amount, cassa); cassa -= amount; }
      else if (m.from === "fondo") { amount = Math.min(amount, fund); fund -= amount; }
      if (m.to === "cassa") cassa += amount;
      else if (m.to === "fondo") fund += amount;
      const side = (k) => (m.from === k ? -amount : m.to === k ? amount : 0);
      history.push({ date: m.date, kind: "sposta", id: m.id, from: m.from, to: m.to, cassaCents: side("cassa"), fundCents: side("fondo") });
    }
  }

  /* risparmi dei cicli chiusi ancora da decidere, fino a quanto c'è in Cassa */
  let room = cassa;
  const pending = [];
  for (const s of closedFrom(snapshots, liquidity).reverse()) {
    const saved = cycleSavedCents(s);
    if (saved <= 0 || decided.has(s.startDate) || room <= 0) continue;
    const cents = Math.min(saved, room);
    room -= cents;
    pending.unshift({ startDate: s.startDate, endDate: s.endDate, savedCents: cents });
  }

  return {
    fundCents: fund, cassaCents: cassa, contoCents: fund + cassa, investedCents: invested, spentCents: spent,
    targetCents, missingCents: Math.max(0, targetCents - fund), full: targetCents > 0 && fund >= targetCents,
    pending, pendingCents: pending.reduce((a, p) => a + p.savedCents, 0), history
  };
}

/**
 * Proposta di base, senza assistente: prima si riempie il fondo, il resto resta in Cassa.
 * L'investimento lo propone l'assistente o lo sceglie la persona.
 */
export function baseProposal(ledger, amountCents) {
  const fundCents = Math.min(amountCents, ledger.missingCents, ledger.cassaCents);
  return { fundCents, investCents: 0, keepCents: amountCents - fundCents };
}

/** Quanto di una spesa dai risparmi verrebbe preso dal fondo, perché la Cassa non basta. */
export function spendFromFund(ledger, amountCents) {
  return Math.max(0, Math.min(ledger.fundCents, amountCents - ledger.cassaCents));
}

/** Movimento della Cassa ben formato, o null. */
export function cleanMove(m, isDate, isCents) {
  if (!m || typeof m !== "object" || typeof m.id !== "string" || !isDate(m.date)) return null;
  const c = (v) => (isCents(v, { allowZero: true }) ? v : 0);
  if (m.kind === "destina") {
    const out = { id: m.id, kind: "destina", date: m.date, at: Number.isFinite(m.at) ? m.at : 0, fundCents: c(m.fundCents), investCents: c(m.investCents), cycles: (Array.isArray(m.cycles) ? m.cycles : []).filter(isDate).slice(0, 24) };
    if (Array.isArray(m.voci)) out.voci = m.voci.filter((v) => v && typeof v.nome === "string" && Number.isFinite(v.euro)).slice(0, 5).map((v) => ({ nome: v.nome.slice(0, 40), euro: Math.round(v.euro), tipo: String(v.tipo || "cassa") }));
    return out.fundCents || out.investCents || out.cycles.length ? out : null;
  }
  if (m.kind === "spesa") {
    if (!isCents(m.amountCents)) return null;
    return { id: m.id, kind: "spesa", date: m.date, at: Number.isFinite(m.at) ? m.at : 0, amountCents: m.amountCents, fromFundCents: Math.min(c(m.fromFundCents), m.amountCents), note: String(m.note || "").slice(0, 40) };
  }
  if (m.kind === "sposta") {
    const ok = (e) => e === "cassa" || e === "fondo" || (typeof e === "string" && /^goal:[\w-]{1,60}$/.test(e));
    if (!isCents(m.amountCents) || !ok(m.from) || !ok(m.to) || m.from === m.to) return null;
    return { id: m.id, kind: "sposta", date: m.date, at: Number.isFinite(m.at) ? m.at : 0, from: m.from, to: m.to, amountCents: m.amountCents, note: String(m.note || "").slice(0, 40) };
  }
  return null;
}
