/**
 * Patrimonio: dove stanno tutti i soldi, in una cifra sola. Modulo puro: riceve dati, non salva nulla.
 *
 * Le voci arrivano da quello che l'app conosce già, più i conti scritti a mano (`accounts`):
 *   - Conti e liquidità: il conto stimato da APEX (Cassa risparmi + stipendio non ancora speso) e i conti a mano
 *     di tipo conto o contanti;
 *   - Fondi protetti: il fondo di emergenza e gli obiettivi (vacanza, auto...);
 *   - Investimenti: i piani di tipo investimento (PAC), i soldi investiti dalla Cassa e i conti titoli o crypto;
 *   - Altro: buoni pasto, crediti verso altri;
 *   - Debiti: carte di credito e prestiti, che si tolgono dal totale.
 * Il valore degli investimenti è quello versato o scritto a mano: APEX non legge i prezzi di mercato.
 */

/** Tipi di conto scritto a mano e classe in cui finiscono. */
export const ACCOUNT_KINDS = {
  conto: { label: "Conto o deposito", cls: "liq" },
  contanti: { label: "Contanti", cls: "liq" },
  titoli: { label: "Conto titoli", cls: "inv" },
  crypto: { label: "Crypto", cls: "inv" },
  buoni: { label: "Buoni pasto", cls: "altro" },
  credito: { label: "Credito verso altri", cls: "altro" },
  carta: { label: "Carta di credito", cls: "debt" },
  prestito: { label: "Prestito o finanziamento", cls: "debt" }
};

/** Classi in ordine di liquidità: dalla più pronta da usare alla meno. */
export const CLASSES = [
  { key: "liq", label: "Conti e liquidità", sub: "pronti da usare" },
  { key: "prot", label: "Fondi protetti", sub: "fondo di emergenza e obiettivi" },
  { key: "inv", label: "Investimenti", sub: "valore versato o scritto da te" },
  { key: "altro", label: "Altro", sub: "buoni e crediti" },
  { key: "debt", label: "Debiti", sub: "si tolgono dal totale" }
];

/** Un piano con PAC, ETF o "invest" nel nome è un investimento; il resto è un obiettivo. */
export const guessGoalKind = (name) => (/\b(pac|etf|invest|azion|obbligaz|fondo pensione|crypto|bitcoin)/i.test(String(name || "")) ? "investimento" : "obiettivo");

/** Conto scritto a mano ben formato, o null. */
export function cleanAccount(a, isDate, isCents) {
  if (!a || typeof a !== "object" || typeof a.id !== "string" || !a.id) return null;
  if (!ACCOUNT_KINDS[a.kind] || !isCents(a.cents, { allowZero: true }) || !isDate(a.date)) return null;
  const name = String(a.name || "").trim().slice(0, 30);
  return { id: a.id, name: name || ACCOUNT_KINDS[a.kind].label, kind: a.kind, cents: a.cents, date: a.date };
}

import { formatValuta } from "./money.js";

const pos = (c) => (Number.isFinite(c) ? Math.max(0, c) : 0);

/**
 * @param {{ liquidity: object|null, ledger: object|null, goals: Array, accounts: Array }} src
 *   liquidity: risultato di `totalLiquidity` (o null se i soldi sul conto non sono ancora scritti)
 * @returns {{ classes: Array<{ key, label, sub, cents, items: Array<{ ref, label, sub, cents }> }>,
 *   assetsCents, debtCents, netCents, known: boolean }}
 *   `ref` dice da dove viene la voce: "conto", "fondo", "investiti", "goal:<id>", "acc:<id>".
 */
export function netWorth({ liquidity, ledger, goals = [], accounts = [] }) {
  const items = { liq: [], prot: [], inv: [], altro: [], debt: [] };
  if (liquidity) {
    const part = (k) => (liquidity.parts.find((p) => p.key === k) || { cents: 0 }).cents;
    items.liq.push({ ref: "conto", label: "Conto (stima APEX)", sub: "Cassa risparmi e stipendio non speso", cents: part("cassa") + part("ciclo") });
    items.prot.push({ ref: "fondo", label: "Fondo di emergenza", sub: "sul conto, per gli imprevisti", cents: part("fondo") });
  }
  for (const g of goals || []) {
    if (!g || typeof g !== "object") continue;
    const inv = g.kind === "investimento";
    const sub = inv ? "versato finora" : g.targetCents > 0 ? `obiettivo ${Math.round(Math.min(1, pos(g.currentCents) / g.targetCents) * 100)}%` : "obiettivo";
    items[inv ? "inv" : "prot"].push({ ref: `goal:${g.id}`, label: g.name, sub, cents: pos(g.currentCents) });
  }
  if (ledger && ledger.investedCents > 0) items.inv.push({ ref: "investiti", label: "Investiti dalla Cassa", sub: "versato dai risparmi", cents: ledger.investedCents });
  for (const a of accounts || []) {
    const kind = ACCOUNT_KINDS[a && a.kind];
    if (!kind) continue;
    items[kind.cls].push({ ref: `acc:${a.id}`, label: a.name, sub: kind.label, cents: pos(a.cents), date: a.date });
  }
  const classes = CLASSES.map((c) => ({ ...c, items: items[c.key], cents: items[c.key].reduce((s, i) => s + i.cents, 0) }));
  const debtCents = classes.find((c) => c.key === "debt").cents;
  const assetsCents = classes.filter((c) => c.key !== "debt").reduce((s, c) => s + Math.max(0, c.cents), 0);
  return { classes, assetsCents, debtCents, netCents: assetsCents - debtCents, known: Boolean(liquidity) || (accounts || []).length > 0 };
}

/**
 * Dove si possono spostare soldi a mano: Cassa, fondo e obiettivi (non gli investimenti, che escono dal conto).
 * @returns {Array<{ ref, label, cents }>} `cents`: quanto si può prendere da lì
 */
export function moveEndpoints(liquidity, goals = []) {
  const out = [];
  if (liquidity) {
    const part = (k) => (liquidity.parts.find((p) => p.key === k) || { cents: 0 }).cents;
    out.push({ ref: "cassa", label: "Cassa risparmi", cents: pos(part("cassa")) });
    out.push({ ref: "fondo", label: "Fondo di emergenza", cents: pos(part("fondo")) });
  }
  for (const g of goals || []) {
    if (g && g.kind !== "investimento") out.push({ ref: `goal:${g.id}`, label: g.name, cents: pos(g.currentCents) });
  }
  return out;
}

/**
 * Controlla uno spostamento prima di salvarlo.
 * @returns {string|null} il motivo per cui non si può fare, o null
 */
export function checkMove(endpoints, from, to, amountCents) {
  const src = endpoints.find((e) => e.ref === from);
  if (!src || !endpoints.some((e) => e.ref === to)) return "Scegli da dove e verso dove";
  if (from === to) return "Scegli due posti diversi";
  if (!Number.isInteger(amountCents) || amountCents <= 0) return "Scrivi un importo";
  if (amountCents > src.cents) return `In ${src.label} ci sono solo ${formatValuta(src.cents)}`;
  return null;
}

/**
 * Collegamento Piano → Patrimonio: dove andranno i soldi messi da parte in questo ciclo.
 * @param {object} fin `computeFinancials`
 * @param {Array} goals
 * @param {number} projectedRemainderCents avanzo previsto a fine ciclo (può essere negativo)
 * @returns {{ rows: Array<{ key, label, cents, when }>, totalCents }}
 */
export function savingsFlow(fin, goals = [], projectedRemainderCents = 0) {
  const rows = [];
  for (const g of goals || []) {
    if (g && g.monthlyCents > 0) rows.push({ key: `goal:${g.id}`, label: g.name, cents: g.monthlyCents, when: g.fromSaving ? "dal risparmio, a inizio ciclo" : "a inizio ciclo", kind: g.kind || "obiettivo" });
  }
  const freeSaving = Math.max(0, (fin.monthlySavingCents || 0) - (goals || []).filter((g) => g && g.fromSaving).reduce((s, g) => s + (g.monthlyCents || 0), 0));
  if (freeSaving > 0) rows.push({ key: "saving", label: "Risparmio mensile", cents: freeSaving, when: "nella Cassa a fine ciclo", kind: "cassa" });
  const rest = Math.max(0, Math.round(projectedRemainderCents || 0));
  if (rest > 0) rows.push({ key: "avanzo", label: "Avanzo previsto", cents: rest, when: "nella Cassa a fine ciclo, se tieni il ritmo", kind: "cassa" });
  return { rows, totalCents: rows.reduce((s, r) => s + r.cents, 0) };
}
