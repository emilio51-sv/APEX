/**
 * Controllo delle spese da Trade Republic: confronta le uscite del conto con le spese registrate
 * e trova quelle che mancano. Modulo puro: niente rete né DOM, la data di riferimento è un argomento.
 *
 * Trade Republic (tramite Enable Banking) oggi manda solo data, importo e segno: niente negozio,
 * niente tipo di movimento, niente identificativo. Per questo:
 *  - un'uscita è "registrata" solo se in APEX c'è una spesa con lo stesso importo lo stesso giorno
 *    o il giorno prima (il pagamento con carta si contabilizza di solito il giorno dopo, e "Registra"
 *    propone proprio il giorno prima); altrimenti si segnala, qualunque sia l'importo;
 *  - un'uscita si riconosce dalla chiave data|importo|n, dove n conta i doppioni dello stesso giorno.
 */
import { toLocalDateString, parseLocalDateString } from "./dates.js";

/** Una spesa registrata copre un'uscita se ha lo stesso importo e la data è quella o il giorno prima. */
export const MATCH_DAYS = 1;
/**
 * L'app chiede al server al massimo una volta l'ora. È il server a leggere da Trade Republic
 * al massimo ogni 6 ore (circa 4 letture al giorno): così i dati non sono mai più vecchi di 6 ore.
 */
export const FETCH_EVERY_MS = 3600 * 1000;
/** Avviso di rinnovo del collegamento quando mancano 7 giorni o meno. */
export const RENEW_WARN_DAYS = 7;

export const DEFAULT_BANK = { enabled: false, since: null, connected: false, validUntil: null, lastFetch: null, readAt: null, txs: [], dismissed: [] };

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const dayDiff = (a, b) => Math.round((parseLocalDateString(a) - parseLocalDateString(b)) / 86400000);

/** Movimenti del server ripuliti: { d, c, o } validi, con la chiave che li identifica. */
export function keyed(txs) {
  const seen = new Map();
  const out = [];
  for (const t of Array.isArray(txs) ? txs : []) {
    if (!t || !isDate(t.d) || !Number.isSafeInteger(t.c) || t.c <= 0) continue;
    /* le uscite in attesa hanno chiavi a parte: quando vengono contabilizzate cambiano chiave,
       ma il confronto con le spese (importo e data) non se ne accorge, quindi niente doppioni */
    const base = `${t.d}|${t.o ? "-" : "+"}${t.c}${t.p ? "|p" : ""}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    out.push({ key: `${base}|${n}`, d: t.d, c: t.c, o: Boolean(t.o), ...(t.p ? { p: true } : {}) });
  }
  return out;
}

/**
 * Uscite della banca che non trovano una spesa in APEX.
 * @returns {{ key: string, d: string, c: number }[]} dalla più recente
 */
export function findMissing(data, bank) {
  if (!bank || !bank.since) return [];
  const dismissed = new Set(bank.dismissed || []);
  const candidates = keyed(bank.txs).filter((t) => t.o && t.d >= bank.since && !dismissed.has(t.key));
  const expenses = (data.transactions || []).filter((t) => t && t.type === "expense" && isDate(t.date));
  const used = new Set();
  const missing = [];
  for (const t of candidates.sort((a, b) => a.d.localeCompare(b.d))) {
    let best = null, bestGap = Infinity;
    for (const e of expenses) {
      if (used.has(e.id) || e.amountCents !== t.c) continue;
      const gap = dayDiff(t.d, e.date);
      /* stesso giorno, o pagata il giorno prima della contabilizzazione */
      if (gap < 0 || gap > MATCH_DAYS) continue;
      if (Math.abs(gap) < bestGap) { best = e; bestGap = Math.abs(gap); }
    }
    if (best) used.add(best.id);
    else missing.push({ key: t.key, d: t.d, c: t.c, ...(t.p ? { p: true } : {}) });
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

/** Riassunto dell'ultima lettura per il Menu: quanti movimenti, il più recente, quanti in attesa. */
export function readSummary(bank, now) {
  const txs = keyed(bank?.txs);
  const read = bank?.readAt || bank?.lastFetch;
  if (!read) return "";
  const at = new Date(read);
  const sameDay = toLocalDateString(at) === toLocalDateString(now);
  const when = sameDay ? `oggi alle ${at.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` : at.toLocaleDateString("it-IT", { day: "numeric", month: "short" });
  if (!txs.length) return `Ultima lettura ${when} · nessun movimento`;
  const newest = txs.reduce((m, t) => (t.d > m ? t.d : m), txs[0].d);
  const pending = txs.filter((t) => t.p).length;
  const nd = parseLocalDateString(newest).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
  return `Ultima lettura ${when} · ${txs.length} movimenti, l'ultimo del ${nd}${pending ? ` · ${pending} in attesa` : ""}`;
}

/**
 * Riassunto del controllo, per capire cosa sta facendo: uscite dalla data d'inizio,
 * quante hanno trovato una spesa in APEX, quante ignorate, quante da verificare.
 */
export function checkSummary(data, bank) {
  if (!bank?.since) return "";
  const out = keyed(bank.txs).filter((t) => t.o && t.d >= bank.since);
  const entrate = keyed(bank.txs).filter((t) => !t.o && t.d >= bank.since).length;
  const dismissed = new Set(bank.dismissed || []);
  const ign = out.filter((t) => dismissed.has(t.key)).length;
  const miss = findMissing(data, bank).length;
  const found = out.length - ign - miss;
  const from = parseLocalDateString(bank.since).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
  return `Dal ${from}: ${out.length} uscite e ${entrate} entrate in banca · ${found} uscite trovate in APEX · ${ign} ignorate · ${miss} da verificare`;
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
    readAt: Number.isFinite(x.readAt) ? x.readAt : null,
    txs: keyed(x.txs).map(({ d, c, o, p }) => ({ d, c, o, ...(p ? { p: true } : {}) })).slice(0, 500),
    dismissed: (Array.isArray(x.dismissed) ? x.dismissed : []).filter((k) => typeof k === "string" && k.length < 40).slice(-500)
  };
}
