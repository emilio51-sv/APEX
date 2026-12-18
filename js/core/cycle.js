/**
 * Cicli di stipendio. Ogni ciclo va dalla data di un accredito alla vigilia del successivo;
 * finché il prossimo non è registrato, la fine è stimata a circa un mese.
 * Modulo puro: la data di riferimento è sempre passata come argomento.
 */
import { toLocalDateString, parseLocalDateString, addMonthsClamped } from "./dates.js";

/** Ciclo "a giorno fisso" usato quando non esiste ancora alcun accredito. */
export function getCycleRange(refDate, salaryDay = 28) {
  const currentDay = refDate.getDate();
  const year = refDate.getFullYear();
  const month = refDate.getMonth();
  let startYear = year;
  let startMonth = month;
  if (currentDay < salaryDay) {
    startMonth = month - 1;
    if (startMonth < 0) { startMonth = 11; startYear = year - 1; }
  }
  const startDate = new Date(startYear, startMonth, salaryDay);
  let endYear = startYear;
  let endMonth = startMonth + 1;
  if (endMonth > 11) { endMonth = 0; endYear = startYear + 1; }
  const endDate = new Date(endYear, endMonth, salaryDay - 1);
  return { start: startDate, end: endDate, startStr: toLocalDateString(startDate), endStr: toLocalDateString(endDate) };
}

/** Giorno di fine ciclo scelto nelle impostazioni (1–31), o null se non impostato. */
export function getCycleEndDay(settings) {
  const d = settings?.cycleEndDay;
  return Number.isInteger(d) && d >= 1 && d <= 31 ? d : null;
}

/** Il giorno `day` del mese indicato, portato all'ultimo giorno nei mesi più corti (31 → 30 nov, 28 feb). */
function dayInMonth(year, month, day) {
  return new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate()));
}

/**
 * Fine stimata del ciclo che parte da `start` quando il giorno di fine è fissato: il giorno `day`
 * più vicino alla vigilia dello stesso giorno del mese dopo (26 nov, fine il 27 → 27 dic).
 */
export function cycleEndOnDay(start, day) {
  const natural = addMonthsClamped(start, 1);
  natural.setDate(natural.getDate() - 1);
  let best = null;
  for (let k = -1; k <= 1; k++) {
    const c = dayInMonth(natural.getFullYear(), natural.getMonth() + k, day);
    if (c <= start) continue;
    if (!best || Math.abs(c - natural) <= Math.abs(best - natural)) best = c;
  }
  return best;
}

/** Ciclo senza accrediti con il giorno di fine fissato: dal giorno dopo la fine precedente al prossimo `day`. */
function getCycleRangeByEnd(refDate, day) {
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  let end = dayInMonth(today.getFullYear(), today.getMonth(), day);
  if (end < today) end = dayInMonth(today.getFullYear(), today.getMonth() + 1, day);
  const prevEnd = dayInMonth(end.getFullYear(), end.getMonth() - 1, day);
  const start = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), prevEnd.getDate() + 1);
  return { start, end, startStr: toLocalDateString(start), endStr: toLocalDateString(end) };
}

/** Accrediti validi, ordinati per data (accetta anche il vecchio formato `monthlySalaries`). */
export function getPayrollPayments(settings) {
  const payments = Array.isArray(settings.payrollPayments)
    ? settings.payrollPayments
    : Object.entries(settings.monthlySalaries || {}).map(([date, amountCents]) => ({ date, amountCents }));
  return payments
    .filter((payment) => payment && /^\d{4}-\d{2}-\d{2}$/.test(payment.date) && Number.isFinite(payment.amountCents))
    .map((payment) => ({ date: payment.date, amountCents: payment.amountCents }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Ultimo giorno di un ciclo: la vigilia del prossimo accredito. */
export function cycleEndBefore(nextDateStr) {
  const nextDate = parseLocalDateString(nextDateStr);
  return new Date(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate() - 1);
}

export function getPayrollCycle(settings, refDate) {
  const todayStr = toLocalDateString(refDate);
  const payments = getPayrollPayments(settings);
  const currentPayment = payments.filter((payment) => payment.date <= todayStr).pop();
  const endDay = getCycleEndDay(settings);
  if (!currentPayment) {
    const range = endDay ? getCycleRangeByEnd(refDate, endDay) : getCycleRange(refDate, settings.salaryDay || 28);
    /* prima del primo accredito il ciclo stimato si ferma alla sua vigilia: niente periodi che si sovrappongono */
    if (payments.length && range.endStr >= payments[0].date) {
      range.end = cycleEndBefore(payments[0].date);
      range.endStr = toLocalDateString(range.end);
    }
    return range;
  }
  const start = parseLocalDateString(currentPayment.date);
  const knownNextPayment = payments.find((payment) => payment.date > currentPayment.date);
  let nextDate = knownNextPayment ? parseLocalDateString(knownNextPayment.date) : null;
  let expectedNextStr = null;
  let salaryOverdueDays = 0;
  if (!nextDate) {
    /* con il giorno di fine fissato, lo stipendio è atteso il giorno dopo quella fine */
    const dayAfter = (e) => new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1);
    /* un mese più in là: con il giorno di fine fissato, il giorno dopo la fine del mese successivo */
    const nextMonth = (d) => {
      if (!endDay) return addMonthsClamped(d, 1);
      const prevEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
      return dayAfter(dayInMonth(prevEnd.getFullYear(), prevEnd.getMonth() + 1, endDay));
    };
    const expected = endDay ? dayAfter(cycleEndOnDay(start, endDay)) : addMonthsClamped(start, 1);
    expectedNextStr = toLocalDateString(expected);
    const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
    const late = Math.round((today.getTime() - expected.getTime()) / 86400000);
    if (late < 0) {
      nextDate = expected;
    } else if (late < SALARY_GRACE_DAYS) {
      /* Stipendio atteso ma non ancora registrato: il ciclo si allunga di un giorno alla volta
         (finisce oggi), invece di saltare avanti di un mese e far crollare la quota. */
      nextDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
      salaryOverdueDays = late + 1;
    } else {
      /* Ritardo molto lungo: probabilmente gli stipendi non vengono più registrati. */
      nextDate = expected;
      while (toLocalDateString(nextDate) <= todayStr) nextDate = nextMonth(nextDate);
    }
  }
  const end = new Date(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate() - 1);
  return { start, end, startStr: toLocalDateString(start), endStr: toLocalDateString(end), expectedNextStr, salaryOverdueDays };
}

/** Giorni di attesa dello stipendio oltre la data prevista prima di tornare alla stima mensile. */
export const SALARY_GRACE_DAYS = 20;

/**
 * Stipendio da confermare: dal giorno previsto (un mese dopo l'ultimo accredito) finché non
 * viene registrato. Propone l'importo dell'ultimo accredito.
 * @returns {{ expectedDate: string, amountCents: number, daysLate: number } | null}
 */
export function getSalaryDue(settings, refDate) {
  const cycle = getPayrollCycle(settings, refDate);
  if (!cycle.salaryOverdueDays) return null;
  const last = getPayrollPayments(settings).filter((p) => p.date <= cycle.startStr).pop();
  if (!last) return null;
  return { expectedDate: cycle.expectedNextStr, amountCents: last.amountCents, daysLate: cycle.salaryOverdueDays - 1 };
}

/** Giorni totali, trascorsi (oggi incluso) e rimanenti (oggi incluso); mai meno di 1. */
export function getDaysMetrics(cycle, today) {
  const oneDay = 1000 * 60 * 60 * 24;
  const startMs = cycle.start.getTime();
  const endMs = cycle.end.getTime();
  const todayMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const totalDays = Math.max(1, Math.round((endMs - startMs) / oneDay) + 1);
  const daysPassed = Math.max(1, Math.min(totalDays, Math.round((todayMs - startMs) / oneDay) + 1));
  const daysRemaining = Math.max(1, Math.round((endMs - todayMs) / oneDay) + 1);
  return { totalDays, daysPassed, daysRemaining };
}

/**
 * Ciclo spostato di `offset` cicli rispetto a quello che contiene `now` (-1 = il precedente).
 * Si cammina da un ciclo all'altro (vigilia dell'inizio / giorno dopo la fine), non per mesi di
 * calendario: così nessun ciclo viene saltato o mostrato due volte quando gli stipendi non cadono
 * sempre lo stesso giorno.
 */
export function getCycleAtOffset(settings, now, offset) {
  let cycle = getPayrollCycle(settings, now);
  for (let i = 0; i > offset; i--) {
    cycle = getPayrollCycle(settings, new Date(cycle.start.getFullYear(), cycle.start.getMonth(), cycle.start.getDate() - 1));
  }
  for (let i = 0; i < offset; i++) {
    const start = new Date(cycle.end.getFullYear(), cycle.end.getMonth(), cycle.end.getDate() + 1);
    const next = getPayrollCycle(settings, start);
    if (next.startStr === toLocalDateString(start)) { cycle = next; continue; }
    /* ciclo futuro senza accredito: stima dalla fine scelta nel Piano, o un mese */
    const endDay = getCycleEndDay(settings);
    const end = endDay ? cycleEndOnDay(start, endDay) : cycleEndBefore(toLocalDateString(addMonthsClamped(start, 1)));
    cycle = { start, end, startStr: toLocalDateString(start), endStr: toLocalDateString(end), expectedNextStr: null, salaryOverdueDays: 0 };
  }
  return cycle;
}

/** Data di riferimento spostata di `offset` mesi, senza saltare il 29–31. */
export function getOffsetDate(now, offset) {
  const day = now.getDate();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d;
}

