/**
 * Controllo delle spese da Trade Republic: confronta le uscite del conto con le spese registrate
 * e trova quelle che mancano. Modulo puro: niente rete né DOM, la data di riferimento è un argomento.
 *
 * Trade Republic (tramite Enable Banking) oggi manda solo data, importo e segno: niente negozio,
 * niente tipo di movimento, niente identificativo. Per questo:
 *  - un'uscita è "registrata" se in APEX c'è una spesa con lo stesso importo entro 4 giorni
 *    (la banca contabilizza qualche giorno dopo il pagamento con carta);
 *  - un'uscita si riconosce dalla chiave data|importo|n, dove n conta i doppioni dello stesso giorno;
 *  - gli importi delle spese fisse e dei piani di accumulo sono già nel Piano e non vengono segnalati.
 */
import { toLocalDateString, parseLocalDateString } from "./dates.js";

/** Tolleranza in giorni tra data del pagamento registrato e data di contabilizzazione. */
export const MATCH_DAYS = 4;
/** Una lettura dal server al massimo ogni 6 ore (Trade Republic ne concede circa 4 al giorno). */
export const FETCH_EVERY_MS = 6 * 3600 * 1000;
/** Avviso di rinnovo del collegamento quando mancano 7 giorni o meno. */
export const RENEW_WARN_DAYS = 7;

export const DEFAULT_BANK = { enabled: false, since: null, connected: false, validUntil: null, lastFetch: null, txs: [], dismissed: [] };

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const dayDiff = (a, b) => Math.round((parseLocalDateString(a) - parseLocalDateString(b)) / 86400000);

/** Movimenti del server ripuliti: { d, c, o } validi, con la chiave che li identifica. */
export function keyed(txs) {
  const seen = new Map();
  const out = [];
  for (const t of Array.isArray(txs) ? txs : []) {
    if (!t || !isDate(t.d) || !Number.isSafeInteger(t.c) || t.c <= 0 || t.p) continue;
    const base = `${t.d}|${t.o ? "-" : "+"}${t.c}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    out.push({ key: `${base}|${n}`, d: t.d, c: t.c, o: Boolean(t.o) });
  }
  return out;
}

/** Importi già previsti nel Piano: spese fisse attive e quote mensili degli obiettivi (PAC). */
export function plannedAmounts(data) {
  const set = new Set();
  for (const r of data.recurring || []) if (r && r.active !== false && r.amountCents > 0) set.add(r.amountCents);
  for (const g of data.goals || []) if (g && g.monthlyCents > 0) set.add(g.monthlyCents);
  return set;
}

/**
 * Uscite della banca che non trovano una spesa in APEX.
 * @returns {{ key: string, d: string, c: number }[]} dalla più recente
 */
export function findMissing(data, bank) {
  if (!bank || !bank.since) return [];
  const dismissed = new Set(bank.dismissed || []);
  const planned = plannedAmounts(data);
  const candidates = keyed(bank.txs).filter((t) => t.o && t.d >= bank.since && !dismissed.has(t.key) && !planned.has(t.c));
  const expenses = (data.transactions || []).filter((t) => t && t.type === "expense" && isDate(t.date));
  const used = new Set();
  const missing = [];
  for (const t of candidates.sort((a, b) => a.d.localeCompare(b.d))) {
    let best = null, bestGap = Infinity;
    for (const e of expenses) {
      if (used.has(e.id) || e.amountCents !== t.c) continue;
      const gap = dayDiff(t.d, e.date);
      /* la banca contabilizza lo stesso giorno o dopo; un giorno prima per i fusi orari */
      if (gap < -1 || gap > MATCH_DAYS) continue;
      if (Math.abs(gap) < bestGap) { best = e; bestGap = Math.abs(gap); }
    }
    if (best) used.add(best.id);
    else missing.push({ key: t.key, d: t.d, c: t.c });
  }
  return missing.sort((a, b) => b.d.localeCompare(a.d));
}

/**
 * Data proposta quando registri un'uscita: il giorno prima della contabilizzazione.
 * Trade Republic manda solo la data in cui contabilizza, e un pagamento con carta di solito
 * si contabilizza il giorno dopo. Se hai pagato lo stesso giorno, la data si cambia nel foglio.
 */
export function paidDate(booked) {
  const d = parseLocalDateString(booked);
  return toLocalDateString(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1));
}

/** Giorni all'indietro che il server conserva: la data d'inizio del controllo non può essere prima. */
export const HISTORY_DAYS = 35;

/** Data d'inizio del controllo accettata: tra 35 giorni fa e oggi. */
export function clampSince(ymd, now) {
  const min = toLocalDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - HISTORY_DAYS));
  const max = toLocalDateString(now);
  if (typeof ymd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return max;
  return ymd < min ? min : ymd > max ? max : ymd;
}

/**
 * Unisce una nuova lettura a quelle già salvate. Per i giorni che la nuova lettura copre vale lei;
 * i giorni più vecchi (usciti dalla finestra di 35 giorni o dal limite di 100 movimenti di Trade Republic)
 * restano salvati, così un'uscita da verificare resta visibile finché non la registri o la ignori.
 */
export function mergeTxs(saved, fresh) {
  const now = (Array.isArray(fresh) ? fresh : []).filter((t) => t && isDate(t.d));
  if (!now.length) return Array.isArray(saved) ? saved : [];
  const from = now.reduce((m, t) => (t.d < m ? t.d : m), now[0].d);
  const older = (Array.isArray(saved) ? saved : []).filter((t) => t && isDate(t.d) && t.d < from);
  return [...now, ...older].sort((a, b) => b.d.localeCompare(a.d)).slice(0, 500);
}

/** Giorni che restano al collegamento (null se non si sa). */
export function daysLeft(validUntil, now) {
  if (!validUntil) return null;
  const end = new Date(validUntil);
  if (Number.isNaN(end.getTime())) return null;
  return Math.floor((end.getTime() - now.getTime()) / 86400000);
}

/** Va avvisato il rinnovo? */
export const renewDue = (bank, now) => {
  const left = daysLeft(bank?.validUntil, now);
  return Boolean(bank?.enabled && left !== null && left <= RENEW_WARN_DAYS);
};

/** È ora di chiedere i movimenti al server? */
export const fetchDue = (bank, now) => !bank?.lastFetch || now.getTime() - bank.lastFetch >= FETCH_EVERY_MS;

/** Chiavi ignorate più vecchie di 60 giorni: non servono più, la banca non le rimanda. */
export function pruneDismissed(dismissed, now) {
  const limit = toLocalDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 60));
  return (dismissed || []).filter((k) => typeof k === "string" && k.slice(0, 10) >= limit);
}

/** Stato del collegamento scritto per il Menu. */
export function statusText(bank, now, { configured, hasCode }) {
  if (!configured) return "Da configurare: serve il server descritto in worker-banca/LEGGIMI.md";
  if (!hasCode) return "Scrivi il codice di accesso per collegarti";
  if (!bank.connected) return "Non collegato";
  const left = daysLeft(bank.validUntil, now);
  if (left === null) return "Collegato";
  if (left < 0) return "Collegamento scaduto: rinnovalo";
  const until = new Date(bank.validUntil).toLocaleDateString("it-IT", { day: "numeric", month: "long" });
  return left <= RENEW_WARN_DAYS ? `Scade tra ${left} ${left === 1 ? "giorno" : "giorni"}: rinnovalo` : `Collegato fino al ${until}`;
}

/** Ripulisce le impostazioni salvate (migrazione e import di un backup). */
export function cleanBank(b) {
  const x = b && typeof b === "object" ? b : {};
  return {
    enabled: x.enabled === true,
    since: isDate(x.since) ? x.since : null,
    connected: x.connected === true,
    validUntil: typeof x.validUntil === "string" && !Number.isNaN(new Date(x.validUntil).getTime()) ? x.validUntil : null,
    lastFetch: Number.isFinite(x.lastFetch) ? x.lastFetch : null,
    txs: keyed(x.txs).map(({ d, c, o }) => ({ d, c, o })).slice(0, 500),
    dismissed: (Array.isArray(x.dismissed) ? x.dismissed : []).filter((k) => typeof k === "string" && k.length < 40).slice(-500)
  };
}
