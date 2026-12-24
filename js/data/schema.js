/**
 * Schema dei dati salvati sul dispositivo.
 *
 * Le chiavi iniziano con `apex2_`: APEX vive sullo stesso dominio dell'app pubblicata (Finanze,
 * chiavi `finanze_pwa_*`, database IndexedDB `apex`), che non va mai letta né toccata da qui.
 * La versione dello schema è il campo `version` dentro il documento. Ogni modifica alla forma dei dati
 * richiede di alzare SCHEMA_VERSION e aggiungere un passo in migrate.js.
 *
 * Versioni
 *   1–2  chiavi `finanze_pwa_data_v1/v2`, stipendio in `settings.monthlySalaries`
 *   3    accrediti in `settings.payrollPayments`, fotografie dei cicli chiusi in `cycleSnapshots`
 *   4    importi interi garantiti, record non validi spostati in `quarantine` invece di essere persi
 *   5    niente più accredito fittizio a zero creato al primo avvio
 *   6    spese fisse automatiche: `autoPost`, `startDate`, `postedThrough`; movimenti con `recurringId`
 *   7    `settings.lastSummarySeen`: inizio dell'ultimo ciclo di cui è stato mostrato il riepilogo
 *   8    obiettivi di risparmio: `goals[].deadline` (data entro cui raggiungere `targetCents`)
 *   9    limiti per categoria: `categories[].limitCents` (null = nessun limite)
 *  10    promemoria serale: `settings.reminder` { enabled, hour, endpoint, always }
 *  11    `settings.appBadge`: quota di oggi sul numerino dell'icona (non più usato)
 *  12    risparmio mensile: `settings.monthlySavingCents`; `goals[].fromSaving` (quota presa dal risparmio)
 *  13    `settings.pendingSaving` { cents, afterCycle }: nuovo risparmio che parte dal prossimo ciclo
 *  14    `settings.backupReminder` { enabled, snoozeUntil }: promemoria settimanale del backup
 *  15    `settings.tint`: tinta dell'app (accento e sfondo), una di TINTS
 *  17    `settings.liquidity` { cents, date }: soldi sul conto scritti una volta, poi stimati; preso dall'ultimo `netWorth` se c'era
 *  18    `settings.emergencyMonths`: obiettivo del fondo di emergenza in mesi di spese (3–6, di base 3)
 *  19    Cassa risparmi: `savingsMoves` [{ id, kind: "destina"|"spesa", date, ... }] (vedi core/cassa.js)
 *  20    `settings.bank`: controllo delle spese da Trade Republic (vedi core/banca.js), spento di base
 *  21    `settings.cycleEndDay`: giorno del mese in cui finisce il ciclo (1–31, di base 27); lo stipendio è atteso il giorno dopo
 *  22    Patrimonio e categorie: `accounts` [{ id, name, kind, cents, date }] (conti scritti a mano, vedi core/patrimonio.js);
 *        `goals[].kind` "obiettivo"|"investimento"; `settings.palette` "bicolore"|"gioielli"; categorie personalizzate
 *        (`categories[].icon`, `tone`, `hidden`); `savingsMoves` con `kind: "sposta"` (soldi tra Cassa, fondo e obiettivi)
 *  23    niente più fondo di emergenza: `settings.liquidity.fundCents` ed `emergencyMonths` tolti, i soldi del fondo sono nella Cassa;
 *        gli spostamenti da o verso il fondo diventano da o verso la Cassa (e spariscono se restano tra Cassa e Cassa)
 *  24    nuova categoria di base Palestra (id `palestra`), aggiunta anche a chi usa già l'app se non ne ha una con lo stesso nome
 *  16    patrimonio inserito a mano: `netWorth` [{ id, date, liquidityCents, investmentsCents, pensionCents, otherCents, debtCents }]
 */
import { DEFAULT_BANK } from "../core/banca.js";

export const SCHEMA_VERSION = 24;
export const STORAGE_KEY = "apex2_master_v1";
export const LEGACY_KEYS = ["apex2_data_v2", "apex2_data_v1"];
/** Copia grezza dei dati salvata una sola volta prima di ogni migrazione di versione. */
export const PREMIGRATION_PREFIX = "apex2_premigration_v";

export const FREQUENCIES = ["monthly", "quarterly", "annual"];
export const THEMES = ["auto", "light", "dark"];
/** Tinte dell'app: la prima è quella di base. Classiche, premium, elettriche (stesso ordine del menu). */
export const TINTS = [
  "rosso", "rosa", "viola", "blu", "turchese",
  "oro", "champagne", "titanio", "notte", "ossidiana",
  "ciano", "fucsia", "volt", "laser"
];
export const TX_TYPES = ["expense", "income"];
/** Colori di icone e grafici: Bicolore nasce dalla tinta, Gioielli sono i toni pieni di sempre. */
export const PALETTES = ["bicolore", "gioielli"];

export const DEFAULT_CATEGORIES = [
  { id: "carburante", nome: "Benzina", key: "carburante" },
  { id: "auto", nome: "Auto", key: "auto" },
  { id: "svago", nome: "Svago", key: "svago" },
  { id: "shopping", nome: "Acquisti", key: "shopping" },
  { id: "abbonamenti", nome: "Servizi", key: "abbonamenti" },
  { id: "salute", nome: "Salute", key: "salute" },
  { id: "palestra", nome: "Palestra", key: "palestra", icon: "sport" },
  { id: "lavoro", nome: "Lavoro", key: "lavoro" },
  { id: "varie", nome: "Varie", key: "varie" }
];

export const DEFAULT_SETTINGS = {
  salaryDay: 28, cycleEndDay: 27, monthlyIncomeCents: 0, monthlySalaries: {}, lastBackupDate: null,
  quickMode: false, profilePhoto: null, theme: "auto", maskAmounts: false, lastSummarySeen: null,
  reminder: { enabled: false, hour: 21, endpoint: null, always: false }, appBadge: false, monthlySavingCents: 0, pendingSaving: null,
  backupReminder: { enabled: true, snoozeUntil: null }, tint: "rosso", liquidity: null,
  bank: { ...DEFAULT_BANK, txs: [], dismissed: [] }, palette: "bicolore"
};

export const DEFAULT_RECURRING = [{ id: "rec_auto", name: "Rata Auto", amountCents: 25000, frequency: "monthly", day: 15, categoryId: "auto", active: true, autoPost: false, startDate: null, postedThrough: null }];
export const DEFAULT_GOALS = [{ id: "goal_pac", name: "PAC ETF", targetCents: 1000000, currentCents: 200000, monthlyCents: 20000, deadline: null, fromSaving: false }];

const clone = (v) => JSON.parse(JSON.stringify(v));

/**
 * Dati del primo avvio. Nessun accredito: finché l'utente non registra lo stipendio
 * il ciclo è stimato sul giorno fisso `salaryDay`.
 */
export function createInitialData() {
  const settings = clone(DEFAULT_SETTINGS);
  settings.payrollPayments = [];
  return {
    version: SCHEMA_VERSION,
    settings,
    categories: clone(DEFAULT_CATEGORIES),
    transactions: [],
    /* niente spese fisse né obiettivi di esempio: il primo avvio non parte sotto zero */
    recurring: [],
    goals: [],
    cycleSnapshots: [],
    netWorth: [],
    savingsMoves: [],
    accounts: [],
    quarantine: []
  };
}
