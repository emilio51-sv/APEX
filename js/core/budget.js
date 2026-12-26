/**
 * Calcolo del budget. Funzioni pure: ricevono i dati e la data di riferimento,
 * non leggono né scrivono nulla all'esterno e non modificano gli argomenti.
 *
 * Disponibile = (stipendio + entrate extra) − debito riportato − PAC − spese fisse − spese variabili
 * Budget di oggi = max(0, disponibile / giorni rimanenti, oggi incluso)
 */
import { toLocalDateString, addDays, dayIndex } from "./dates.js";
import { isAutoPosted, fixedDueUnpostedCents } from "./recurring.js";
import { getPayrollPayments, getPayrollCycle, getDaysMetrics, getCycleAtOffset, cycleEndBefore } from "./cycle.js";

const sum = (list) => list.reduce((acc, t) => acc + t.amountCents, 0);
/** Spesa variabile: le uscite registrate in automatico dalle spese fisse sono già coperte dalla quota fissa. */
const isExpense = (t) => t.type === "expense" && !isAutoPosted(t);
const isIncome = (t) => t.type === "income";

/** Quota mensile di una spesa fissa: annuale /12, trimestrale /3, altrimenti mensile. */
export const monthlyShare = (r) =>
  r.frequency === "annual" ? Math.round(r.amountCents / 12)
  : r.frequency === "quarterly" ? Math.round(r.amountCents / 3)
  : r.amountCents;

export function getMonthlyFixedCents(data) {
  return data.recurring.filter((r) => r.active !== false).reduce((acc, r) => acc + monthlyShare(r), 0);
}

/**
 * Quanto si mette da parte a inizio ciclo. Il risparmio mensile è una regola del budget;
 * gli obiettivi con `fromSaving` prendono la loro quota da lì invece di aggiungersi.
 * Se quegli obiettivi chiedono più del risparmio, si accantona la cifra più alta: mai meno
 * di quanto promesso agli obiettivi.
 * @returns {{ savingCents, goalsCents, fromSavingCents, freeSavingCents, exceedsCents }}
 */
export function getSavingSplit(data) {
  const saving = data.settings?.monthlySavingCents || 0;
  let fromSaving = 0, others = 0;
  (data.goals || []).forEach((g) => { if (g.fromSaving) fromSaving += g.monthlyCents || 0; else others += g.monthlyCents || 0; });
  return {
    savingCents: Math.max(saving, fromSaving),
    goalsCents: others,
    fromSavingCents: fromSaving,
    freeSavingCents: Math.max(0, saving - fromSaving),
    exceedsCents: Math.max(0, fromSaving - saving)
  };
}

/** Negli ultimi giorni del ciclo un nuovo risparmio parte, di norma, dal ciclo successivo. */
export const SAVING_LATE_DAYS = 7;

/**
 * Un risparmio fissato "dal prossimo ciclo" diventa effettivo quando inizia un ciclo dopo
 * quello in cui è stato scelto. Va applicato dopo aver chiuso i cicli finiti, così il ciclo
 * che si chiude tiene il risparmio vecchio.
 * @returns {object|null} le nuove impostazioni, o null se non c'è nulla da applicare
 */
export function duePendingSaving(settings, refDate) {
  const p = settings.pendingSaving;
  if (!p) return null;
  if (getPayrollCycle(settings, refDate).startStr <= p.afterCycle) return null;
  return { ...settings, monthlySavingCents: p.cents, pendingSaving: null };
}

/** Totale messo da parte a inizio ciclo: risparmio mensile più obiettivi che non ne fanno parte. */
export function getMonthlyPacCents(data) {
  const s = getSavingSplit(data);
  return s.savingCents + s.goalsCents;
}

export const transactionsBetween = (transactions, startStr, endStr) =>
  transactions.filter((t) => t.date >= startStr && t.date <= endStr);

/** Fotografia immutabile di un ciclo concluso. */
export function createCycleSnapshot(data, payment, nextPayment, monthlyFixedCents, monthlyPacCents) {
  const endStr = toLocalDateString(cycleEndBefore(nextPayment.date));
  const transactions = transactionsBetween(data.transactions, payment.date, endStr);
  const otherIncomeCents = sum(transactions.filter(isIncome));
  const expensesCents = sum(transactions.filter(isExpense));
  return {
    startDate: payment.date,
    endDate: endStr,
    salaryCents: payment.amountCents,
    otherIncomeCents,
    expensesCents,
    monthlyFixedCents,
    monthlyPacCents,
    monthlySavingCents: getSavingSplit(data).savingCents,
    balanceCents: payment.amountCents + otherIncomeCents - expensesCents - monthlyFixedCents - monthlyPacCents
  };
}

/**
 * Fotografie dei cicli chiusi entro `refDate` che ancora mancano.
 * Restituisce l'elenco completo e ordinato, più `changed` se ne sono state aggiunte.
 */
export function closeElapsedCycles(data, refDate) {
  const existing = Array.isArray(data.cycleSnapshots) ? data.cycleSnapshots : [];
  const existingStarts = new Set(existing.map((s) => s.startDate));
  const payments = getPayrollPayments(data.settings);
  const todayStr = toLocalDateString(refDate);
  const monthlyFixedCents = getMonthlyFixedCents(data);
  const monthlyPacCents = getMonthlyPacCents(data);
  const added = [];
  for (let i = 0; i < payments.length - 1; i++) {
    const payment = payments[i];
    const nextPayment = payments[i + 1];
    if (nextPayment.date > todayStr) break;
    if (!existingStarts.has(payment.date)) {
      added.push(createCycleSnapshot(data, payment, nextPayment, monthlyFixedCents, monthlyPacCents));
      existingStarts.add(payment.date);
    }
  }
  if (!added.length) return { snapshots: existing, changed: false };
  const snapshots = [...existing, ...added].sort((a, b) => a.startDate.localeCompare(b.startDate));
  return { snapshots, changed: true };
}

/** Avanzi accumulati e debito riportato dai cicli precedenti a `currentCycle`. */
export function calculateHistoricalReserves(data, currentCycle, monthlyFixedCents, monthlyPacCents) {
  const payments = getPayrollPayments(data.settings);
  const snapshots = new Map((data.cycleSnapshots || []).map((s) => [s.startDate, s]));
  let risparmiCents = 0;
  let debitoCents = 0;
  for (let i = 0; i < payments.length - 1; i++) {
    const payment = payments[i];
    const nextPayment = payments[i + 1];
    if (nextPayment.date > currentCycle.startStr) break;
    const snapshot = snapshots.get(payment.date) || createCycleSnapshot(data, payment, nextPayment, monthlyFixedCents, monthlyPacCents);
    const cycleBalanceCents = snapshot.balanceCents - debitoCents;
    if (cycleBalanceCents < 0) {
      debitoCents = Math.abs(cycleBalanceCents);
    } else {
      risparmiCents += cycleBalanceCents;
      debitoCents = 0;
    }
  }
  return { risparmiCents, debitoCents };
}

/** Tutti i numeri del ciclo che contiene `refDate`. */
export function computeFinancials(data, refDate, cycle = getPayrollCycle(data.settings, refDate)) {
  const { totalDays, daysPassed, daysRemaining } = getDaysMetrics(cycle, refDate);
  const cycleTx = transactionsBetween(data.transactions, cycle.startStr, cycle.endStr);
  const extraIncomeCents = sum(cycleTx.filter(isIncome));
  const variableExpensesCents = sum(cycleTx.filter(isExpense));
  const monthlyFixedCents = getMonthlyFixedCents(data);
  const monthlyPacCents = getMonthlyPacCents(data);
  const cyclePayment = getPayrollPayments(data.settings).find((p) => p.date === cycle.startStr);
  const baseIncome = cyclePayment ? cyclePayment.amountCents : 0;
  const totalInflow = baseIncome + extraIncomeCents;
  const { risparmiCents, debitoCents } = calculateHistoricalReserves(data, cycle, monthlyFixedCents, monthlyPacCents);
  const availableCents = totalInflow - debitoCents - monthlyPacCents - monthlyFixedCents - variableExpensesCents;
  const fixedPostedCents = sum(cycleTx.filter(isAutoPosted));
  /* spese fisse uscite dal conto in questo ciclo fino a oggi: registrate o arrivate alla loro data */
  const fixedChargedCents = fixedPostedCents + fixedDueUnpostedCents(data, cycle.startStr, toLocalDateString(refDate));
  const dailyBudgetCents = availableCents > 0 ? Math.floor(availableCents / daysRemaining) : 0;
  const budgetVariabilePianificato = Math.max(0, totalInflow - debitoCents - monthlyPacCents - monthlyFixedCents);
  const spesaAttesaAdOggi = budgetVariabilePianificato > 0 ? Math.round((budgetVariabilePianificato / totalDays) * daysPassed) : 0;
  const differenzaRitmoCents = spesaAttesaAdOggi - variableExpensesCents;
  const split = getSavingSplit(data);
  return {
    cycle, totalDays, daysPassed, daysRemaining, baseIncome, extraIncomeCents,
    monthlySavingCents: split.savingCents, monthlyGoalsCents: split.goalsCents,
    monthlyPacCents, monthlyFixedCents, variableExpensesCents, risparmiCents, debitoCents, availableCents,
    dailyBudgetCents, budgetVariabilePianificato, differenzaRitmoCents, fixedPostedCents, fixedChargedCents, cycleTransactions: cycleTx
  };
}

/**
 * Ciclo mostrato in "Movimenti", spostato di `offset` cicli (non mesi: un ciclo che non contiene
 * lo stesso giorno del mese verrebbe saltato). Per un ciclo già concluso i giorni si misurano
 * sull'intero ciclo; per uno futuro dal suo primo giorno.
 */
export function computeFinancialsForOffset(data, now, offset) {
  if (!offset) return computeFinancials(data, now);
  const cycle = getCycleAtOffset(data.settings, now, offset);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (cycle.end < today) return computeFinancials(data, cycle.end, cycle);
  if (cycle.start > today) return computeFinancials(data, cycle.start, cycle);
  return computeFinancials(data, now, cycle);
}

/** Percentuale del budget variabile già spesa, 0–100. */
export function spentPercent(fin) {
  if (fin.budgetVariabilePianificato > 0) return Math.min(100, Math.round((fin.variableExpensesCents / fin.budgetVariabilePianificato) * 100));
  return fin.variableExpensesCents > 0 ? 100 : 0;
}

/** Stato del ciclo: "deficit" · "on-track" (in linea) · "over-pace" (sopra il ritmo). */
export function paceStatus(fin) {
  if (fin.availableCents < 0) return "deficit";
  return fin.differenzaRitmoCents >= 0 ? "on-track" : "over-pace";
}

/** Spesa cumulata giorno per giorno sull'intero ciclo. */
export function cumulativeDailyExpenses(fin) {
  const daily = new Array(fin.totalDays).fill(0);
  fin.cycleTransactions.forEach((t) => {
    if (!isExpense(t)) return;
    const i = dayIndex(fin.cycle.start, t.date);
    if (i >= 0 && i < fin.totalDays) daily[i] += t.amountCents;
  });
  const cum = [];
  daily.reduce((s, v) => { s += v; cum.push(s); return s; }, 0);
  return cum;
}

/** Ultimi `n` giorni già trascorsi del ciclo con il totale speso in ciascuno. */
export function recentDailyTotals(fin, n = 14) {
  const totals = {};
  fin.cycleTransactions.filter(isExpense).forEach((t) => { totals[t.date] = (totals[t.date] || 0) + t.amountCents; });
  const dates = [];
  for (let d = fin.cycle.start; d <= fin.cycle.end && dates.length < fin.daysPassed; d = addDays(d, 1)) dates.push(toLocalDateString(d));
  return dates.slice(-n).map((date) => ({ date, cents: totals[date] || 0 }));
}

/** Spese del ciclo per categoria, dalla più alta; le categorie senza spese restano in coda. */
export function categoryBreakdown(fin, categories) {
  const by = {};
  let totalCents = 0;
  fin.cycleTransactions.filter(isExpense).forEach((t) => {
    by[t.categoryId] = (by[t.categoryId] || 0) + t.amountCents;
    totalCents += t.amountCents;
  });
  const rows = categories.map((c) => ({ category: c, cents: by[c.id] || 0 })).sort((a, b) => b.cents - a.cents);
  return { rows, totalCents };
}

/**
 * Movimenti più recenti: prima per data (dal più nuovo), a parità di data per ora di inserimento.
 * Non dipende dall'ordine in cui sono salvati.
 */
export function getRecentTransactions(transactions, n = 5) {
  return transactions
    .map((t, i) => ({ t, i }))
    .sort((a, b) => b.t.date.localeCompare(a.t.date) || (b.t.createdAt || 0) - (a.t.createdAt || 0) || a.i - b.i)
    .slice(0, n)
    .map(({ t }) => t);
}

/**
 * Ricerca e filtri sui movimenti.
 *   query       testo su nota e nome categoria; un numero ("12,50", "12") cerca anche gli importi
 *   categoryId  "all" oppure l'id di una categoria
 *   type        "all" · "expense" (uscite variabili) · "income" (entrate extra) · "auto" (fisse automatiche)
 */
export function filterTransactions(transactions, categories, { query = "", categoryId = "all", type = "all" } = {}) {
  const q = query.trim().toLowerCase();
  const amountQ = /^\d+([.,]\d{1,2})?$/.test(q) ? q.replace(".", ",") : null;
  return transactions.filter((tx) => {
    if (categoryId !== "all" && tx.categoryId !== categoryId) return false;
    if (type === "expense" && (tx.type !== "expense" || isAutoPosted(tx))) return false;
    if (type === "income" && tx.type !== "income") return false;
    if (type === "auto" && !isAutoPosted(tx)) return false;
    if (!q) return true;
    const cat = categories.find((c) => c.id === tx.categoryId);
    const hay = `${tx.note || ""} ${cat ? cat.nome : ""}`.toLowerCase();
    if (hay.includes(q)) return true;
    if (!amountQ) return false;
    const euros = `${Math.floor(tx.amountCents / 100)},${String(tx.amountCents % 100).padStart(2, "0")}`;
    return amountQ.includes(",") ? euros === amountQ.padEnd(euros.indexOf(",") + 3, "0") || euros.startsWith(amountQ) : euros.split(",")[0] === amountQ;
  });
}

/** Movimenti raggruppati per giorno (dal più recente) con saldo netto del giorno (uscite positive). */
export function groupByDay(transactions) {
  const groups = {};
  transactions.forEach((t) => { (groups[t.date] = groups[t.date] || []).push(t); });
  /* nello stesso giorno, dal più recente per ora di inserimento: l'ordine di salvataggio non conta */
  const order = new Map(transactions.map((t, i) => [t, i]));
  const newest = (a, b) => (b.createdAt || 0) - (a.createdAt || 0) || order.get(a) - order.get(b);
  return Object.keys(groups).sort().reverse().map((date) => ({
    date,
    items: groups[date].sort(newest),
    netCents: groups[date].reduce((acc, t) => acc + (t.type === "expense" ? t.amountCents : -t.amountCents), 0)
  }));
}

/**
 * La quota di oggi in due parole, per la capsula in alto: "oggi" con quanto resta,
 * oppure "oltre" con l'eccedenza quando la quota è superata.
 */
export function dayPill(q) {
  return q.quotaCents > 0 && q.remainingCents < 0
    ? { label: "oltre", cents: -q.remainingCents }
    : { label: "oggi", cents: Math.max(0, q.remainingCents) };
}

/**
 * Quota di oggi: il disponibile a inizio giornata diviso per i giorni che restano (oggi incluso).
 * Resta fissa per tutta la giornata, così ciò che spendi oggi la consuma invece di ricalcolarla.
 *   status: "ok" (in linea) · "warn" (resta meno del 30%) · "over" (quota superata o ciclo in deficit)
 */
export function computeTodayQuota(fin, refDate) {
  const todayStr = toLocalDateString(refDate);
  const spentTodayCents = sum(fin.cycleTransactions.filter((t) => isExpense(t) && t.date === todayStr));
  const startOfDayCents = fin.availableCents + spentTodayCents;
  const quotaCents = startOfDayCents > 0 ? Math.floor(startOfDayCents / fin.daysRemaining) : 0;
  const remainingCents = quotaCents - spentTodayCents;
  const ratio = quotaCents > 0 ? remainingCents / quotaCents : 0;
  const status = fin.availableCents < 0 || remainingCents < 0 ? "over" : (quotaCents === 0 || ratio < 0.3 ? "warn" : "ok");
  const tomorrowCents = fin.daysRemaining > 1 && fin.availableCents > 0 ? Math.floor(fin.availableCents / (fin.daysRemaining - 1)) : null;
  return { quotaCents, spentTodayCents, remainingCents, ratio, status, tomorrowCents, availableCents: fin.availableCents };
}

/** Prima e ultima ora della "giornata di spesa" usata dalla clessidra. */
export const DAY_START_HOUR = 6;
export const DAY_END_HOUR = 24;

/** Quanta giornata resta (0–1) e quante ore, contando dalle 6 a mezzanotte. */
export function dayLeft(refDate) {
  const h = Math.max(DAY_START_HOUR, refDate.getHours() + refDate.getMinutes() / 60);
  const hoursLeft = Math.max(0, DAY_END_HOUR - h);
  return { fraction: Math.min(1, hoursLeft / (DAY_END_HOUR - DAY_START_HOUR)), hoursLeft };
}

/** Spesa variabile di ciascun giorno del ciclo (indice 0 = primo giorno). */
export function dailyExpenses(fin) {
  const cum = cumulativeDailyExpenses(fin);
  return cum.map((v, i) => v - (i ? cum[i - 1] : 0));
}

/** Disponibile a inizio ciclo, dopo stipendio, debito, PAC e spese fisse (può essere negativo). */
export const cycleStartAvailable = (fin) => fin.availableCents + fin.variableExpensesCents;

/** Soglia di avviso dei limiti per categoria (percentuale del limite). */
export const CATEGORY_WARN_PCT = 80;

/** Stato di un limite: "ok" · "warn" (dall'80%) · "over" (oltre il 100%). */
export const limitStatus = (cents, limitCents) =>
  cents > limitCents ? "over" : cents * 100 >= limitCents * CATEGORY_WARN_PCT ? "warn" : "ok";

/** Spesa del ciclo contro il limite di ciascuna categoria che ne ha uno. */
export function categoryBudgets(fin, categories) {
  const { rows } = categoryBreakdown(fin, categories);
  return rows
    .filter((r) => r.category.limitCents > 0)
    .map(({ category, cents }) => ({
      category, cents, limitCents: category.limitCents,
      pct: Math.round((cents / category.limitCents) * 100),
      status: limitStatus(cents, category.limitCents)
    }));
}

/**
 * Soglia superata passando da `beforeCents` ad `afterCents` su un limite: 100, 80 oppure null.
 * Serve ad avvisare una volta sola, nel momento in cui la soglia viene attraversata.
 */
export function crossedLimit(beforeCents, afterCents, limitCents) {
  if (!(limitCents > 0) || afterCents <= beforeCents) return null;
  if (beforeCents <= limitCents && afterCents > limitCents) return 100;
  const warn = (limitCents * CATEGORY_WARN_PCT) / 100;
  if (beforeCents < warn && afterCents >= warn) return CATEGORY_WARN_PCT;
  return null;
}

