/**
 * Cosa può uscire dal telefono verso l'assistente AI (Claude, tramite il server dell'assistente).
 *
 * Unico punto in cui si decide quali dati arrivano al modello. Si costruisce un oggetto nuovo
 * da una whitelist (AI_CONTEXT_FIELDS): un campo che non è qui non parte, anche se il contesto
 * arriva da una versione vecchia dell'app o ha campi in più (per esempio "movimenti").
 *
 * Il modello riceve solo totali e numeri del piano: mai i singoli movimenti (date, importi,
 * descrizioni, note, identificativi). I movimenti restano nell'archivio del telefono.
 *
 * Usato dall'app (core/assistant.js, core/assistant-ai.js) e di nuovo dal server dell'assistente
 * (worker-ai/), che ripulisce i dati anche se il telefono mandasse qualcosa in più.
 * Modulo puro: niente rete, niente archivio.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = "gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre";
const MONTH_RE = new RegExp(`^(${MONTHS}) \\d{4}$`);
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const FREQUENCIES = ["mensile", "trimestrale", "annuale"];

/** Lunghezza massima di un nome (categoria, spesa fissa, obiettivo) e delle note su di sé. */
export const MAX_LABEL = 40;
export const MAX_ABOUT = 600;

/* ---------- dati bancari identificativi nel testo libero ---------- */

const luhn = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
};

/**
 * Cosa si toglie dal testo libero (note su di sé, messaggi della chat, nomi) prima che parta.
 * Solo dati bancari o identificativi riconoscibili con certezza; il resto del testo resta com'è,
 * perché cambiarlo altererebbe il senso della conversazione. Non è un'anonimizzazione completa.
 */
export const REDACTIONS = [
  {
    kind: "IBAN",
    /* due lettere, due cifre e 11-30 caratteri, anche a gruppi di quattro; almeno 10 cifre in tutto */
    re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/gi,
    ok: (m) => (m.match(/\d/g) || []).length >= 10,
    with: "[IBAN tolto]"
  },
  {
    kind: "numero di carta",
    /* 13-19 cifre, anche separate da spazi o trattini, che passano il controllo di Luhn */
    re: /\b\d(?:[ -]?\d){12,18}\b/g,
    ok: (m) => luhn(m.replace(/\D/g, "")),
    with: "[numero di carta tolto]"
  },
  {
    kind: "codice fiscale",
    re: /\b[A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z]\b/gi,
    ok: () => true,
    with: "[codice fiscale tolto]"
  }
];

/** Testo con i dati bancari identificativi sostituiti, e l'elenco di cosa è stato tolto. */
export function redactSensitive(text) {
  let out = String(text ?? "");
  const found = [];
  for (const r of REDACTIONS) {
    out = out.replace(r.re, (m) => {
      if (!r.ok(m)) return m;
      if (!found.includes(r.kind)) found.push(r.kind);
      return r.with;
    });
  }
  return { text: out, found };
}

/** Solo il testo ripulito. */
export const redact = (text) => redactSensitive(text).text;

/**
 * Nome scritto dalla persona (categoria personalizzata, spesa fissa, obiettivo): basta per capire
 * di cosa si parla. Via dati bancari, email, indirizzi web, numeri lunghi (telefono, contratti,
 * numeri civici con CAP), segni di markup; al massimo MAX_LABEL caratteri.
 */
export function safeLabel(value) {
  const s = redact(value)
    .replace(/[^\s@]+@[^\s@]+/g, " ")
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/\+?\d(?:[\s./-]?\d){4,}/g, " ")
    .replace(/[<>{}\[\]`"\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LABEL)
    .trim();
  return s || "Senza nome";
}

/** Note "Cosa deve sapere di te": dati bancari tolti, niente tag che chiudano il blocco, lunghezza massima. */
export function cleanAbout(text) {
  return redact(String(text ?? "").slice(0, MAX_ABOUT * 2))
    .replace(/</g, "‹").replace(/>/g, "›")
    .trim()
    .slice(0, MAX_ABOUT);
}

/* ---------- whitelist del contesto ---------- */

/* Tipi dei campi. Ognuno restituisce il valore pulito o undefined (campo scartato). */
const T = {
  numero: (v) => (v === null ? null : Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined),
  booleano: (v) => (typeof v === "boolean" ? v : undefined),
  data: (v) => (typeof v === "string" && DATE_RE.test(v) ? v : v === null ? null : undefined),
  mese: (v) => (typeof v === "string" && MONTH_RE.test(v) ? v : undefined),
  frequenza: (v) => (FREQUENCIES.includes(v) ? v : undefined),
  id: (v) => (typeof v === "string" && ID_RE.test(v) ? v : undefined),
  etichetta: (v) => (typeof v === "string" ? safeLabel(v) : undefined),
  /* { "nome categoria": totale } : nomi ripuliti, al massimo 40 voci */
  totali: (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    const out = {};
    for (const [k, n] of Object.entries(v).slice(0, 40)) {
      if (!Number.isFinite(n)) continue;
      const key = safeLabel(k);
      out[key] = Math.round(((out[key] || 0) + n) * 100) / 100;
    }
    return out;
  }
};

const list = (item, max) => ({ list: item, max });

const CICLO_CHIUSO = {
  mese: "mese", inizio: "data", fine: "data", stipendio: "numero", entrate_extra: "numero",
  spese_fisse: "numero", risparmio_mensile: "numero", obiettivi: "numero", spese_variabili: "numero",
  avanzo: "numero", risparmiato: "numero", per_categoria: "totali"
};

/**
 * I soli campi che possono arrivare al modello, nell'ordine in cui partono (l'ordine fisso
 * tiene valida la cache dei prompt). Tutti calcolati sul telefono da core/assistant.js.
 * Non c'è, e non deve esserci, un campo con i singoli movimenti.
 */
export const AI_CONTEXT_FIELDS = Object.freeze({
  oggi: "data",
  categorie: list({ id: "id", nome: "etichetta" }, 60),
  ciclo: {
    mese: "mese", inizio: "data", fine: "data",
    giorno: "numero", giorni_totali: "numero", giorni_rimasti: "numero",
    stipendio: "numero", entrate_extra: "numero",
    spese_fisse_mese: "numero", risparmio_mensile: "numero", obiettivi_mese: "numero", debito_riportato: "numero",
    budget_variabile: "numero", speso_variabili: "numero", spendibile_rimasto: "numero",
    quota_oggi: "numero", speso_oggi: "numero", ritmo: "numero",
    per_categoria: "totali"
  },
  /* impegni del piano (affitto, abbonamenti), non movimenti del conto */
  spese_fisse: list({ nome: "etichetta", importo: "numero", frequenza: "frequenza", prossimo_addebito: "data" }, 60),
  obiettivi: list({
    nome: "etichetta", quota_mese: "numero", gia_messo_da_parte: "numero",
    quota_presa_dal_risparmio_mensile: "booleano", traguardo: "numero", scadenza: "data"
  }, 30),
  risparmi_accantonati: "numero",
  conto: "numero",
  spesa_mensile_tipo: "numero",
  spesa_mensile_tipo_fisse: "numero",
  spesa_mensile_tipo_variabili: "numero",
  mesi_coperti: "numero",
  fondo_emergenza_obiettivo_mesi: "numero",
  fondo_emergenza_nel_fondo: "numero",
  fondo_emergenza_mancante: "numero",
  cassa_risparmi: "numero",
  da_destinare: { importo: "numero", cicli: list({ mese: "mese", inizio: "data", fine: "data", importo: "numero" }, 12) },
  investiti_dalla_cassa: "numero",
  tasso_risparmio: "numero",
  cicli_chiusi: list(CICLO_CHIUSO, 12)
});

function pick(spec, value) {
  if (typeof spec === "string") return T[spec](value);
  if (spec.list) {
    if (!Array.isArray(value)) return undefined;
    return value.slice(0, spec.max).map((v) => pick(spec.list, v)).filter((v) => v !== undefined);
  }
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = {};
  for (const [k, sub] of Object.entries(spec)) {
    if (!Object.prototype.hasOwnProperty.call(value, k)) continue;
    const v = pick(sub, value[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Il contesto che può arrivare al modello: un oggetto nuovo con i soli campi di AI_CONTEXT_FIELDS.
 * Idempotente: ripulire due volte dà lo stesso risultato (e lo stesso testo JSON).
 */
export function sanitizeAiContext(context) {
  return pick(AI_CONTEXT_FIELDS, context && typeof context === "object" ? context : {}) || {};
}
