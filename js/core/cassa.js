/**
 * Cassa risparmi. Modulo puro: riceve dati, non salva nulla.
 *
 * I soldi sul conto (scritti una volta in `settings.liquidity`) sono tutti nella Cassa risparmi,
 * insieme ai risparmi di ogni ciclo chiuso dopo quella data (risparmio mensile tenuto + avanzo).
 * Dalla v23 non c'è più un fondo di emergenza a parte: quello che c'era è confluito nella Cassa.
 * Movimenti della Cassa (`savingsMoves`):
 *   - "destina" (`cycles`: i cicli di cui decide i risparmi): una parte si investe (esce dal conto), il resto resta in Cassa.
 *     Il vecchio `fundCents` (soldi messi nel fondo) oggi resta nella Cassa;
 *   - "spesa": una spesa grossa pagata dai risparmi (es. vacanza), che non tocca il budget del ciclo;
 *   - "sposta": soldi spostati a mano tra Cassa e obiettivi (`from`, `to`: "cassa" | "goal:<id>").
 *     Qui conta solo il lato Cassa; il saldo dell'obiettivo lo aggiorna lo store, insieme al movimento.
 * Un ciclo chiuso in rosso toglie dalla Cassa.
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
 * @returns {null|{ cassaCents, contoCents, investedCents, spentCents,
 *   pending: Array<{ startDate, endDate, savedCents }>, pendingCents, history: Array }}
 */
export function savingsLedger(liquidity, snapshots, moves) {
  if (!liquidity || !Number.isFinite(liquidity.cents)) return null;
  let cassa = Math.max(0, liquidity.cents);
  let invested = 0;
  let spent = 0;
  const history = [];
  const after = movesAfter(liquidity, moves);
  const decided = new Set(after.filter((m) => m.kind === "destina").flatMap((m) => m.cycles || []));

  /* eventi in ordine di data: un ciclo chiuso conta il giorno dopo la sua fine (quando arriva lo stipendio) */
  const events = [
    ...closedFrom(snapshots, liquidity).map((s) => ({ date: s.endDate, order: 0, snap: s })),
    ...after.map((m) => ({ date: m.date, order: 1, move: m }))
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);

  for (const e of events) {
    if (e.snap) {
      const saved = cycleSavedCents(e.snap);
      if (saved >= 0) {
        cassa += saved;
        history.push({ date: e.date, kind: "entrata", startDate: e.snap.startDate, cassaCents: saved });
      } else {
        const out = Math.min(cassa, -saved);
        cassa -= out;
        history.push({ date: e.date, kind: "rosso", startDate: e.snap.startDate, cassaCents: -out });
      }
      continue;
    }
    const m = e.move;
    if (m.kind === "destina") {
      const toInvest = Math.min(m.investCents || 0, cassa);
      cassa -= toInvest;
      invested += toInvest;
      history.push({ date: m.date, kind: "destina", id: m.id, cycles: m.cycles || [], cassaCents: -toInvest, investCents: toInvest });
    } else if (m.kind === "spesa") {
      const out = Math.min(cassa, m.amountCents || 0);
      cassa -= out;
      spent += out;
      history.push({ date: m.date, kind: "spesa", id: m.id, note: m.note || "", cassaCents: -out });
    } else if (m.kind === "sposta") {
      let amount = m.amountCents || 0;
      if (m.from === "cassa") { amount = Math.min(amount, cassa); cassa -= amount; }
      if (m.to === "cassa") cassa += amount;
      const delta = m.from === "cassa" ? -amount : m.to === "cassa" ? amount : 0;
      history.push({ date: m.date, kind: "sposta", id: m.id, from: m.from, to: m.to, cassaCents: delta });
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
    cassaCents: cassa, contoCents: cassa, investedCents: invested, spentCents: spent,
    pending, pendingCents: pending.reduce((a, p) => a + p.savedCents, 0), history
  };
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
    return { id: m.id, kind: "spesa", date: m.date, at: Number.isFinite(m.at) ? m.at : 0, amountCents: m.amountCents, note: String(m.note || "").slice(0, 40) };
  }
  if (m.kind === "sposta") {
    const ok = (e) => e === "cassa" || (typeof e === "string" && /^goal:[\w-]{1,60}$/.test(e));
    if (!isCents(m.amountCents) || !ok(m.from) || !ok(m.to) || m.from === m.to) return null;
    return { id: m.id, kind: "sposta", date: m.date, at: Number.isFinite(m.at) ? m.at : 0, from: m.from, to: m.to, amountCents: m.amountCents, note: String(m.note || "").slice(0, 40) };
  }
  return null;
}
