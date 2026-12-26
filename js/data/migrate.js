/**
 * Migrazioni dello schema. Ogni passo riceve i dati della versione precedente e
 * restituisce quelli della successiva, senza mai eliminare informazioni dell'utente.
 * Modulo puro: la data corrente è passata come argomento.
 */
import { getCycleRange } from "../core/cycle.js";
import { toLocalDateString, addDays, parseLocalDateString } from "../core/dates.js";
import {
  SCHEMA_VERSION, DEFAULT_SETTINGS, DEFAULT_CATEGORIES, DEFAULT_RECURRING, DEFAULT_GOALS, THEMES, TINTS, PALETTES, createInitialData
} from "./schema.js";
import { isDateString } from "../core/dates.js";
import { isValidCents } from "../core/money.js";
import { partition, checkTransaction, checkRecurring, checkGoal, checkPayment, checkSnapshot, checkNetWorth } from "./validate.js";
import { cleanMove } from "../core/cassa.js";
import { cleanBank } from "../core/banca.js";
import { cleanAccount, guessGoalKind } from "../core/patrimonio.js";

const clone = (v) => JSON.parse(JSON.stringify(v));
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Versione dichiarata da un documento; i vecchi formati non la avevano. */
export function detectVersion(p) {
  return Number.isInteger(p?.version) && p.version > 0 ? p.version : 2;
}

/**
 * Valori predefiniti per le parti mancanti, e conversione del vecchio stipendio
 * `monthlySalaries` (v1/v2) nell'elenco di accrediti `payrollPayments` (v3).
 */
function withDefaults(p, now) {
  const settings = { ...clone(DEFAULT_SETTINGS), ...(isObj(p.settings) ? p.settings : {}) };
  settings.monthlySalaries = { ...(isObj(p.settings?.monthlySalaries) ? p.settings.monthlySalaries : {}) };
  if (Array.isArray(p.settings?.payrollPayments)) {
    settings.payrollPayments = p.settings.payrollPayments;
  } else {
    const cycle = getCycleRange(now, settings.salaryDay || 28);
    if (settings.monthlySalaries[cycle.startStr] === undefined && p.settings?.monthlyIncomeCents !== undefined) {
      settings.monthlySalaries[cycle.startStr] = p.settings.monthlyIncomeCents || 0;
    }
    settings.payrollPayments = Object.entries(settings.monthlySalaries).map(([date, amountCents]) => ({ date, amountCents }));
  }
  return {
    ...p,
    settings,
    categories: Array.isArray(p.categories) && p.categories.length ? p.categories : clone(DEFAULT_CATEGORIES),
    transactions: Array.isArray(p.transactions) ? p.transactions : [],
    recurring: Array.isArray(p.recurring) ? p.recurring : clone(DEFAULT_RECURRING),
    goals: Array.isArray(p.goals) ? p.goals : clone(DEFAULT_GOALS),
    cycleSnapshots: Array.isArray(p.cycleSnapshots) ? p.cycleSnapshots : [],
    netWorth: Array.isArray(p.netWorth) ? p.netWorth : [],
    savingsMoves: Array.isArray(p.savingsMoves) ? p.savingsMoves : [],
    accounts: Array.isArray(p.accounts) ? p.accounts : []
  };
}

/**
 * Passi specifici di versione, applicati in ordine a chi parte da una versione inferiore.
 * Per una nuova versione: aggiungere { to: N, run: (p, now) => ... } e alzare SCHEMA_VERSION.
 */
const STEPS = [
  /* v4 introduce solo la pulizia di normalize(), che si applica sempre */
  { to: 4, run: (p) => p },
  { to: 5, run: removeFirstLaunchPlaceholder },
  { to: 6, run: (p, now) => enableAutoPosting(p, now) },
  /* v7: nessun riepilogo ancora visto; si aprirà solo quello dell'ultimo ciclo, se chiuso da poco */
  { to: 7, run: (p) => ({ ...p, settings: { ...p.settings, lastSummarySeen: null } }) },
  /* v8: gli obiettivi esistenti restano senza scadenza */
  { to: 8, run: (p) => ({ ...p, goals: (p.goals || []).map((g) => (isObj(g) && g.deadline === undefined ? { ...g, deadline: null } : g)) }) },
  /* v9: nessun limite per categoria finché l'utente non lo imposta */
  { to: 9, run: (p) => ({ ...p, categories: (p.categories || []).map((c) => (isObj(c) && c.limitCents === undefined ? { ...c, limitCents: null } : c)) }) },
  /* v10: promemoria serale spento finché l'utente non lo attiva */
  { to: 10, run: (p) => ({ ...p, settings: { ...p.settings, reminder: { enabled: false, hour: 21, endpoint: null } } }) },
  /* v11: numero sull'icona spento finché l'utente non lo attiva */
  { to: 11, run: (p) => ({ ...p, settings: { ...p.settings, appBadge: false } }) },
  /* v12: nessun risparmio mensile finché l'utente non lo imposta; gli obiettivi esistenti restano a parte */
  { to: 12, run: (p) => ({
    ...p,
    settings: { ...p.settings, monthlySavingCents: 0 },
    goals: (p.goals || []).map((g) => (isObj(g) && g.fromSaving === undefined ? { ...g, fromSaving: false } : g))
  }) },
  /* v13: nessun cambio di risparmio in attesa */
  { to: 13, run: (p) => ({ ...p, settings: { ...p.settings, pendingSaving: null } }) },
  /* v14: promemoria settimanale del backup, acceso */
  { to: 14, run: (p) => ({ ...p, settings: { ...p.settings, backupReminder: { enabled: true, snoozeUntil: null } } }) },
  /* v15: tinta dell'app, il rosso di sempre */
  { to: 15, run: (p) => ({ ...p, settings: { ...p.settings, tint: "rosso" } }) },
  /* v16: patrimonio vuoto finché l'utente non lo inserisce */
  { to: 16, run: (p) => ({ ...p, netWorth: Array.isArray(p.netWorth) ? p.netWorth : [] }) },
  /* v17: i soldi sul conto diventano un solo numero; se c'era il patrimonio, si parte dalla sua liquidità */
  { to: 17, run: (p) => {
    const last = (Array.isArray(p.netWorth) ? p.netWorth : []).filter((e) => isObj(e) && isDateString(e.date) && isValidCents(e.liquidityCents, { allowZero: true }))
      .sort((a, b) => a.date.localeCompare(b.date)).pop();
    return { ...p, settings: { ...p.settings, liquidity: last ? { cents: last.liquidityCents, date: last.date } : null } };
  } },
  /* v18: obiettivo del fondo di emergenza, 3 mesi di spese */
  { to: 18, run: (p) => ({ ...p, settings: { ...p.settings, emergencyMonths: 3 } }) },
  /* v19: Cassa risparmi, nessun movimento */
  { to: 19, run: (p) => ({ ...p, savingsMoves: Array.isArray(p.savingsMoves) ? p.savingsMoves : [] }) },
  /* v20: controllo delle spese da Trade Republic, spento finché non lo attivi dal Menu */
  { to: 20, run: (p) => ({ ...p, settings: { ...p.settings, bank: cleanBank(null) } }) },
  /* v21: il ciclo finisce il 27 del mese, finché non scegli un altro giorno nel Piano */
  { to: 21, run: (p) => ({ ...p, settings: { ...p.settings, cycleEndDay: 27 } }) },
  /* v22: Patrimonio senza conti scritti a mano; i piani diventano obiettivi o investimenti dal nome; colori Bicolore */
  { to: 22, run: (p) => ({
    ...p,
    settings: { ...p.settings, palette: "bicolore" },
    goals: (p.goals || []).map((g) => (isObj(g) && !g.kind ? { ...g, kind: guessGoalKind(g.name) } : g))
  }) },
  /* v23: il fondo di emergenza confluisce nella Cassa risparmi */
  { to: 23, run: mergeFundIntoCassa },
  /* v24: la categoria Palestra arriva anche a chi usa già l'app */
  { to: 24, run: addGymCategory }
];

/** v24: aggiunge Palestra dopo Salute (o in fondo), senza doppioni se l'utente l'aveva già creata a mano. */
export function addGymCategory(p) {
  const cats = Array.isArray(p.categories) ? p.categories : [];
  const gym = DEFAULT_CATEGORIES.find((c) => c.id === "palestra");
  const same = (c) => isObj(c) && (c.id === gym.id || String(c.nome || "").trim().toLowerCase() === gym.nome.toLowerCase());
  if (cats.some(same)) return p;
  const i = cats.findIndex((c) => isObj(c) && c.id === "salute");
  const at = i < 0 ? cats.length : i + 1;
  return { ...p, categories: [...cats.slice(0, at), clone(gym), ...cats.slice(at)] };
}

/** v23: niente più fondo a parte. Il totale sul conto non cambia: cambia solo che è tutto nella Cassa. */
export function mergeFundIntoCassa(p) {
  const { emergencyMonths, ...settings } = p.settings || {};
  if (isObj(settings.liquidity)) {
    const { fundCents, ...lq } = settings.liquidity;
    settings.liquidity = lq;
  }
  const toCassa = (e) => (e === "fondo" ? "cassa" : e);
  const savingsMoves = (Array.isArray(p.savingsMoves) ? p.savingsMoves : []).flatMap((m) => {
    if (!isObj(m)) return [m];
    if (m.kind === "sposta") {
      const moved = { ...m, from: toCassa(m.from), to: toCassa(m.to) };
      return moved.from === moved.to ? [] : [moved];
    }
    if (m.kind === "spesa" && m.fromFundCents !== undefined) {
      const { fromFundCents, ...rest } = m;
      return [rest];
    }
    return [m];
  });
  return { ...p, settings, savingsMoves };
}

/** Categoria ben formata: le personalizzate hanno icona, tono (0–11) e possono essere nascoste. */
function cleanCategory(c) {
  if (!isObj(c)) return c;
  const out = { ...c, limitCents: isValidCents(c.limitCents) ? c.limitCents : null };
  if (typeof out.nome === "string") out.nome = out.nome.slice(0, 24);
  if (typeof c.icon === "string" && /^[a-z]{2,20}$/.test(c.icon)) out.icon = c.icon; else delete out.icon;
  if (Number.isInteger(c.tone) && c.tone >= 0 && c.tone < 12) out.tone = c.tone; else delete out.tone;
  if (c.hidden === true) out.hidden = true; else delete out.hidden;
  return out;
}

/** La foto profilo è solo un'immagine incorporata (data URL in base64), come la salva l'app: ogni altro valore viene tolto. */
const PHOTO_RE = /^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/;
const cleanPhoto = (v) => (typeof v === "string" && PHOTO_RE.test(v) ? v : null);

/** Impostazioni del promemoria sempre ben formate. */
function cleanReminder(r) {
  const ok = isObj(r);
  return {
    enabled: ok && r.enabled === true,
    hour: ok && Number.isInteger(r.hour) && r.hour >= 0 && r.hour <= 23 ? r.hour : 21,
    endpoint: ok && typeof r.endpoint === "string" && r.endpoint.startsWith("https://") ? r.endpoint : null,
    always: ok && r.always === true
  };
}

/**
 * v6: le spese fisse mensili diventano automatiche da oggi in poi (mai a ritroso, così niente
 * doppioni con ciò che l'utente ha già registrato a mano). Trimestrali e annuali restano
 * manuali finché l'utente non indica la data del prossimo addebito: oggi non sappiamo il mese.
 */
export function enableAutoPosting(p, now) {
  const today = toLocalDateString(now);
  return {
    ...p,
    recurring: (p.recurring || []).map((r) => {
      if (!isObj(r) || r.autoPost !== undefined) return r;
      return { ...r, autoPost: (r.frequency || "monthly") === "monthly", startDate: null, postedThrough: today };
    })
  };
}

/** Massima distanza fra l'accredito fittizio e il primo stipendio vero perché lo si consideri un doppione. */
const PLACEHOLDER_WINDOW_DAYS = 31;

/**
 * Fino alla v4 il primo avvio creava un accredito a zero all'inizio del ciclo stimato
 * (insieme a `monthlySalaries[data] = 0`). Uno stipendio vero registrato pochi giorni
 * prima o dopo creava così un ciclo fantasma: a zero (debito) oppure di un solo giorno.
 *
 * Lo tolgo solo se ha esattamente quella firma, è l'unico accredito a zero e cade entro
 * un mese dal primo stipendio vero. Tolgo anche le fotografie dei cicli che toccava,
 * che vengono ricalcolate alla prossima chiusura.
 */
export function removeFirstLaunchPlaceholder(p) {
  const s = p.settings;
  const payments = Array.isArray(s.payrollPayments) ? s.payrollPayments : [];
  const zeros = payments.filter((x) => x && x.amountCents === 0);
  const real = payments.filter((x) => x && x.amountCents > 0 && typeof x.date === "string").map((x) => x.date).sort();
  if (zeros.length !== 1 || !real.length || s.monthlyIncomeCents) return p;
  const ph = zeros[0];
  if (!isObj(s.monthlySalaries) || s.monthlySalaries[ph.date] !== 0 || typeof ph.date !== "string") return p;
  const days = Math.abs(Math.round((parseLocalDateString(ph.date) - parseLocalDateString(real[0])) / 86400000));
  if (!(days <= PLACEHOLDER_WINDOW_DAYS)) return p;
  const dayBefore = toLocalDateString(addDays(parseLocalDateString(ph.date), -1));
  const touches = (snap) => snap && (snap.startDate === ph.date || snap.endDate === dayBefore);
  return {
    ...p,
    settings: { ...s, payrollPayments: payments.filter((x) => x !== ph) },
    cycleSnapshots: (p.cycleSnapshots || []).filter((snap) => !touches(snap))
  };
}

/**
 * Pulizia idempotente applicata a ogni caricamento e import. I record non validi
 * vanno in `quarantine` (che finisce anche nei backup) invece di sparire.
 */
export function normalize(p) {
  const tx = partition(p.transactions, checkTransaction, "transaction");
  const rec = partition(p.recurring, checkRecurring, "recurring");
  const goals = partition(p.goals, checkGoal, "goal");
  const pay = partition(p.settings.payrollPayments, checkPayment, "payrollPayment");
  const snaps = partition(p.cycleSnapshots, checkSnapshot, "cycleSnapshot");
  const nw = partition(p.netWorth, checkNetWorth, "netWorth");
  const settings = { ...p.settings, payrollPayments: pay.valid };
  const categories = (p.categories || []).map(cleanCategory);
  if (!THEMES.includes(settings.theme)) settings.theme = "auto";
  if (!TINTS.includes(settings.tint)) settings.tint = "rosso";
  if (!PALETTES.includes(settings.palette)) settings.palette = "bicolore";
  if (!Number.isInteger(settings.salaryDay) || settings.salaryDay < 1 || settings.salaryDay > 31) settings.salaryDay = 28;
  if (!Number.isInteger(settings.cycleEndDay) || settings.cycleEndDay < 1 || settings.cycleEndDay > 31) settings.cycleEndDay = 27;
  if (!isDateString(settings.lastSummarySeen)) settings.lastSummarySeen = null;
  settings.profilePhoto = cleanPhoto(settings.profilePhoto);
  settings.reminder = cleanReminder(settings.reminder);
  settings.appBadge = settings.appBadge === true;
  if (!isValidCents(settings.monthlySavingCents, { allowZero: true })) settings.monthlySavingCents = 0;
  const ps = settings.pendingSaving;
  settings.pendingSaving = isObj(ps) && isValidCents(ps.cents, { allowZero: true }) && isDateString(ps.afterCycle) ? { cents: ps.cents, afterCycle: ps.afterCycle } : null;
  const br = isObj(settings.backupReminder) ? settings.backupReminder : {};
  const lq = settings.liquidity;
  settings.liquidity = isObj(lq) && isValidCents(lq.cents, { allowZero: true }) && isDateString(lq.date) ? { cents: lq.cents, date: lq.date, ...(Number.isFinite(lq.at) ? { at: lq.at } : {}) } : null;
  delete settings.emergencyMonths;
  settings.bank = cleanBank(settings.bank);
  settings.backupReminder = { enabled: br.enabled !== false, snoozeUntil: isDateString(br.snoozeUntil) ? br.snoozeUntil : null };
  const movesIn = Array.isArray(p.savingsMoves) ? p.savingsMoves : [];
  const moves = movesIn.map((m) => cleanMove(m, isDateString, isValidCents));
  const badMoves = movesIn.filter((m, i) => !moves[i]).map((m) => ({ kind: "savingsMoves", reason: "movimento della Cassa non valido", record: m }));
  const accountsIn = Array.isArray(p.accounts) ? p.accounts : [];
  const accounts = accountsIn.map((a) => cleanAccount(a, isDateString, isValidCents));
  const badAccounts = accountsIn.filter((a, i) => !accounts[i]).map((a) => ({ kind: "accounts", reason: "conto non valido", record: a }));
  const rejected = [...badAccounts, ...tx.rejected, ...rec.rejected, ...goals.rejected, ...pay.rejected, ...snaps.rejected, ...nw.rejected, ...badMoves];
  return {
    ...p,
    settings,
    categories,
    transactions: tx.valid,
    recurring: rec.valid,
    goals: goals.valid,
    cycleSnapshots: snaps.valid,
    netWorth: nw.valid,
    savingsMoves: moves.filter(Boolean),
    accounts: accounts.filter(Boolean),
    quarantine: [...(Array.isArray(p.quarantine) ? p.quarantine : []), ...rejected]
  };
}

/**
 * Porta qualsiasi documento salvato (o `null` al primo avvio) all'ultima versione.
 * @returns {{ data: object, fromVersion: number|null, migrated: boolean, rejected: number }}
 */
export function migrate(parsed, now) {
  if (!isObj(parsed)) return { data: createInitialData(), fromVersion: null, migrated: false, rejected: 0 };
  const fromVersion = detectVersion(parsed);
  const before = Array.isArray(parsed.quarantine) ? parsed.quarantine.length : 0;
  let data = withDefaults(parsed, now);
  for (const step of STEPS) if (fromVersion < step.to) data = step.run(data, now);
  data = { ...normalize(data), version: Math.max(SCHEMA_VERSION, fromVersion) };
  return { data, fromVersion, migrated: fromVersion < SCHEMA_VERSION, rejected: data.quarantine.length - before };
}
