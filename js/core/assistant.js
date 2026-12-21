/**
 * Assistente personale: cosa l'app manda al server e come legge le risposte.
 * Modulo puro: riceve dati e data, non salva nulla e non usa la rete.
 *
 * Si manda solo quello che serve per rispondere: numeri del ciclo in corso, spese fisse, obiettivi,
 * soldi sul conto, i cicli chiusi degli ultimi 6 mesi (col nome del mese e quanto si è risparmiato),
 * i totali per categoria degli ultimi 3 e i movimenti del ciclo in corso e di quello prima.
 * Niente foto, niente impostazioni, niente iscrizioni push.
 */
import { anchorLiquidity, totalLiquidity } from "./liquidita.js";
import { computeFinancials, computeTodayQuota, transactionsBetween } from "./budget.js";
import { toLocalDateString, isDateString } from "./dates.js";
import { savingsLedger } from "./cassa.js";
import { estimateLiquidity, monthlyLivingCostCents, emergencyFund, savingRateSummary } from "./kpi.js";
import { isAutoPosted } from "./recurring.js";
import { MAX_AMOUNT_CENTS } from "./money.js";

export const MAX_MOVEMENTS = 250;
export const MAX_HISTORY = 12;
export const MAX_CYCLES = 6;
const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

/** Nome del mese di un ciclo, come lo chiama l'app: il mese dello stipendio che lo apre (27 ott – 26 nov = "ottobre 2026"). */
export function cycleMonthLabel(startStr) {
  const [y, m] = startStr.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
const euro = (cents) => Math.round(cents) / 100;
const closed = (snaps) => [...(snaps || [])].filter((s) => s && s.endDate).sort((a, b) => a.startDate.localeCompare(b.startDate));

/** Totali in euro per nome di categoria, solo uscite variabili. */
function byCategory(transactions, names) {
  const out = {};
  transactions.filter((t) => t.type === "expense" && !isAutoPosted(t)).forEach((t) => {
    const n = names[t.categoryId] || "Varie";
    out[n] = (out[n] || 0) + t.amountCents;
  });
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, euro(v)]));
}

/** I numeri che l'assistente può usare, in euro. */
export function buildAiContext(data, now) {
  const fin = computeFinancials(data, now);
  const quota = computeTodayQuota(fin, now);
  const names = Object.fromEntries((data.categories || []).map((c) => [c.id, c.nome]));
  const snaps = closed(data.cycleSnapshots);
  const last3 = snaps.slice(-3);
  const liq = estimateLiquidity(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves);
  const living = monthlyLivingCostCents(data.cycleSnapshots, fin);
  const anchor = anchorLiquidity(data);
  const ledger = savingsLedger(anchor, data.cycleSnapshots, data.savingsMoves);
  /* soldi sul conto adesso: Cassa e il netto del mese in corso */
  const tot = totalLiquidity(ledger, fin, anchor, data.goals);
  const fund = tot ? emergencyFund(tot.totalCents, living.cents) : null;
  const rate = savingRateSummary(data.cycleSnapshots, fin);

  /* movimenti del ciclo in corso e di quello prima, i più recenti per primi: per i cicli più vecchi bastano i totali */
  const from = snaps.length ? snaps[snaps.length - 1].startDate : fin.cycle.startStr;
  const movimenti = transactionsBetween(data.transactions || [], from, fin.cycle.endStr)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, MAX_MOVEMENTS)
    .map((t) => [t.date, euro(t.amountCents), t.type === "income" ? "Entrata" : (names[t.categoryId] || "Varie"), t.note || "", t.type === "income" ? "entrata" : isAutoPosted(t) ? "fissa" : "uscita"]);

  const recent = snaps.slice(-MAX_CYCLES);
  const shownFrom = recent.length - 3;
  return {
    oggi: toLocalDateString(now),
    categorie: (data.categories || []).map((c) => ({ id: c.id, nome: c.nome })),
    ciclo: {
      mese: cycleMonthLabel(fin.cycle.startStr),
      inizio: fin.cycle.startStr, fine: fin.cycle.endStr,
      giorno: fin.daysPassed, giorni_totali: fin.totalDays, giorni_rimasti: fin.daysRemaining,
      stipendio: euro(fin.baseIncome), entrate_extra: euro(fin.extraIncomeCents),
      spese_fisse_mese: euro(fin.monthlyFixedCents), risparmio_mensile: euro(fin.monthlySavingCents),
      obiettivi_mese: euro(fin.monthlyGoalsCents), debito_riportato: euro(fin.debitoCents),
      budget_variabile: euro(fin.budgetVariabilePianificato),
      speso_variabili: euro(fin.variableExpensesCents), spendibile_rimasto: euro(fin.availableCents),
      quota_oggi: euro(quota.quotaCents), speso_oggi: euro(quota.spentTodayCents),
      ritmo: euro(fin.differenzaRitmoCents),
      per_categoria: byCategory(fin.cycleTransactions, names)
    },
    spese_fisse: (data.recurring || []).filter((r) => r.active !== false).map((r) => ({
      nome: r.name, importo: euro(r.amountCents), frequenza: { monthly: "mensile", quarterly: "trimestrale", annual: "annuale" }[r.frequency] || r.frequency,
      ...(r.startDate ? { prossimo_addebito: r.startDate } : {})
    })),
    obiettivi: (data.goals || []).map((g) => ({
      nome: g.name, quota_mese: euro(g.monthlyCents || 0), gia_messo_da_parte: euro(g.currentCents || 0),
      quota_presa_dal_risparmio_mensile: Boolean(g.fromSaving),
      ...(g.targetCents ? { traguardo: euro(g.targetCents) } : {}), ...(g.deadline ? { scadenza: g.deadline } : {})
    })),
    risparmi_accantonati: euro(fin.risparmiCents),
    conto: tot ? euro(tot.totalCents) : null,
    spesa_mensile_tipo: euro(living.cents),
    spesa_mensile_tipo_fisse: euro(fin.monthlyFixedCents),
    spesa_mensile_tipo_variabili: euro(living.cents - (fin.monthlyFixedCents || 0)),
    mesi_coperti: fund ? Math.round(fund.months * 10) / 10 : null,
    cassa_risparmi: tot ? euro(tot.parts.find((x) => x.key === "cassa").cents) : null,
    da_destinare: ledger && ledger.pendingCents > 0
      ? { importo: euro(ledger.pendingCents), cicli: ledger.pending.map((p) => ({ mese: cycleMonthLabel(p.startDate), inizio: p.startDate, fine: p.endDate, importo: euro(p.savedCents) })) }
      : null,
    investiti_dalla_cassa: ledger ? euro(ledger.investedCents) : null,
    tasso_risparmio: rate.avg == null ? null : Math.round(rate.avg * 100) / 100,
    cicli_chiusi: recent.map((s, i) => {
      const saving = s.monthlySavingCents || 0;
      return {
        mese: cycleMonthLabel(s.startDate),
        inizio: s.startDate, fine: s.endDate, stipendio: euro(s.salaryCents || 0), entrate_extra: euro(s.otherIncomeCents || 0),
        spese_fisse: euro(s.monthlyFixedCents || 0), risparmio_mensile: euro(saving),
        obiettivi: euro(Math.max(0, (s.monthlyPacCents || 0) - saving)),
        spese_variabili: euro(s.expensesCents || 0), avanzo: euro(s.balanceCents || 0),
        risparmiato: euro(saving + (s.balanceCents || 0)),
        ...(i >= shownFrom ? { per_categoria: byCategory(transactionsBetween(data.transactions || [], s.startDate, s.endDate), names) } : {})
      };
    }),
    movimenti
  };
}

/** Conversazione da mandare: solo testo, al massimo gli ultimi MAX_HISTORY turni, a partire da una domanda. */
export function historyForServer(turns) {
  const list = (turns || []).filter((t) => t && (t.role === "user" || t.role === "assistant") && typeof t.text === "string" && t.text.trim()).slice(-MAX_HISTORY);
  while (list.length && list[0].role !== "user") list.shift();
  return list.map((t) => ({ role: t.role, text: t.text }));
}

/** Movimento proposto dal server, controllato prima di diventare una scheda da confermare. */
export function proposalToTx(p, categories, today) {
  if (!p || typeof p !== "object") return null;
  const cents = Math.round(Number(p.amountCents));
  if (!Number.isInteger(cents) || cents <= 0 || cents > MAX_AMOUNT_CENTS) return null;
  const type = p.type === "income" ? "income" : "expense";
  const date = isDateString(p.date) && p.date <= today ? p.date : today;
  const tx = { type, amountCents: cents, date, note: String(p.note || "").trim().slice(0, 40) };
  if (type === "expense") tx.categoryId = (categories || []).some((c) => c.id === p.categoryId) ? p.categoryId : "varie";
  return tx;
}

/** Riassunto in testo di quello che l'assistente ha mostrato, per la memoria della conversazione. */
export function describeReply(reply) {
  if (!reply) return "";
  if (reply.kind === "spese") return `${reply.text} ${reply.spese.map((s) => `${s.note || "Movimento"} ${euro(s.amountCents)} € (${s.date})`).join("; ")}`;
  if (reply.kind === "consiglio") return `${reply.text} ${[reply.periodo, reply.origine].filter(Boolean).join(", ")} ${reply.voci.map((v) => `${v.nome}: ${v.euro} €`).join("; ")}`.replace(/\s+/g, " ").trim();
  return reply.text || "";
}

/** Testo semplice con **grassetto** e paragrafi, già sicuro da mettere in innerHTML. */
export function richText(text) {
  const esc = String(text || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  return esc.split(/\n{2,}|\n(?=[-•]\s)/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p>${p.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>")}</p>`).join("");
}

/** Come richText, per un testo ancora a metà: un grassetto aperto si chiude subito, senza asterischi a vista. */
export function partialRichText(text) {
  const t = String(text || "");
  const open = (t.match(/\*\*/g) || []).length % 2 === 1;
  return richText(open ? (t.endsWith("**") ? t.slice(0, -2) : t + "**") : t.replace(/\*$/, ""));
}

/**
 * Spesa stimata dell'assistente dai costi per giorno del server (milionesimi di dollaro, date UTC).
 * Con il credito caricato ({ cents, date } in centesimi di dollaro) calcola anche il residuo stimato.
 */
export function spendSummary(days, credit, today) {
  const entries = Object.entries(days || {}).filter(([d, v]) => isDateString(d) && Number.isFinite(v) && v > 0);
  const month = today.slice(0, 7);
  const toCents = (micros) => micros / 10000;
  const monthCents = toCents(entries.filter(([d]) => d.startsWith(month)).reduce((a, [, v]) => a + v, 0));
  const totalCents = toCents(entries.reduce((a, [, v]) => a + v, 0));
  if (!credit) return { monthCents, totalCents, sinceCents: null, residualCents: null };
  const sinceCents = toCents(entries.filter(([d]) => d >= credit.date).reduce((a, [, v]) => a + v, 0));
  return { monthCents, totalCents, sinceCents, residualCents: credit.cents - sinceCents };
}

/** Dollari leggibili: sotto 1 $ con tre decimali (le singole risposte costano frazioni di centesimo). */
/* Stime iniziali, prima di avere risposte vere: contesto tipo con prompt in cache (vedi PANORAMICA). */
export const COST_ESTIMATE_MICROS = { domanda: 400, consiglio: 12000 };

/**
 * Costo tipico di una risposta: la media misurata su questo telefono, o la stima se non ce ne sono ancora.
 * Con il credito rimasto dice anche quante risposte di quel tipo ci stanno.
 * @returns {{ micros: number, measured: number, perCredit: number|null }}
 */
export function costProfile(stat, kind, residualCents = null) {
  const measured = stat && stat.n > 0 ? stat.n : 0;
  const micros = measured ? stat.micros / stat.n : COST_ESTIMATE_MICROS[kind];
  const perCredit = residualCents != null && residualCents > 0 && micros > 0 ? Math.floor((residualCents * 10000) / micros) : null;
  return { micros, measured, perCredit };
}

/** Dollari da milionesimi, leggibili anche quando sono pochissimi: 0,0004 $, 0,012 $, 1,25 $. */
export function formatMicroDollars(micros) {
  const v = Math.max(0, micros) / 1e6;
  if (v === 0) return "0 $";
  const digits = v < 0.001 ? 4 : v < 1 ? 3 : 2;
  return `${v.toLocaleString("it-IT", { minimumFractionDigits: Math.min(digits, 2), maximumFractionDigits: digits })} $`;
}

/** Costo di una risposta da leggere al volo: sotto il centesimo non servono quattro decimali. */
export function formatCost(micros, estimate = false) {
  if (micros > 0 && micros < 10000) return "meno di 0,01 $";
  return `${estimate ? "circa " : ""}${formatMicroDollars(micros)}`;
}

export function formatDollars(cents) {
  const v = cents / 100;
  const digits = Math.abs(v) < 1 && v !== 0 ? 3 : 2;
  return `${v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: digits })} $`;
}
