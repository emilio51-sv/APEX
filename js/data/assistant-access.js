/**
 * Assistente: codice di accesso al server dell'assistente, note su di sé, credito caricato e spesa stimata.
 * Tutto solo su questo telefono, in chiavi a parte di localStorage: fuori dal documento dei dati,
 * quindi non finisce nei backup e non passa ad altri telefoni con un ripristino.
 *
 * La chiave API di Anthropic non sta più qui: sta sul server (worker-ai/), come secret.
 * Le versioni precedenti la salvavano in questa voce (campo apiKey): alla prima lettura viene
 * cancellata e l'assistente chiede il codice di accesso (migrata: true). Note e credito restano.
 */
export const AI_KEY = "apex2_assistente_v2";
export const SPEND_KEY = "apex2_assistente_spesa_v1";
export const COST_KEY = "apex2_assistente_costi_v1";
const OLD_KEY = "apex2_assistente_v1"; /* codice personale della prima versione: non serve più */

const validCredit = (c) => (c && Number.isInteger(c.cents) && typeof c.date === "string" ? { cents: c.cents, date: c.date } : null);

/** Quello che c'è sul telefono, anche senza codice: note, credito e se arriva dalla vecchia chiave. */
export function readAiNotes(storage = globalThis.localStorage) {
  try {
    let v = JSON.parse(storage.getItem(AI_KEY) || "null");
    if (!v || typeof v !== "object") return null;
    if ("apiKey" in v) {
      /* migrazione: la vecchia chiave Anthropic esce subito dal telefono, senza ripiego */
      v = { codice: "", about: typeof v.about === "string" ? v.about : "", credit: validCredit(v.credit), migrata: true };
      try { storage.setItem(AI_KEY, JSON.stringify(v)); } catch (e) { storage.removeItem(AI_KEY); }
    }
    return {
      codice: typeof v.codice === "string" ? v.codice : "",
      about: typeof v.about === "string" ? v.about : "",
      credit: validCredit(v.credit),
      migrata: v.migrata === true
    };
  } catch (e) { return null; }
}

/** Assistente attivo: c'è il codice di accesso al server. */
export function readAiAccess(storage = globalThis.localStorage) {
  const v = readAiNotes(storage);
  return v && v.codice ? { codice: v.codice, about: v.about, credit: v.credit } : null;
}

export function writeAiAccess(access, storage = globalThis.localStorage) {
  try {
    storage.removeItem(OLD_KEY);
    if (access) storage.setItem(AI_KEY, JSON.stringify({ codice: String(access.codice || ""), about: access.about || "", credit: access.credit || null }));
    else { storage.removeItem(AI_KEY); storage.removeItem(SPEND_KEY); storage.removeItem(COST_KEY); }
    return true;
  } catch (e) { return false; }
}

/** Spesa stimata per giorno locale, in milionesimi di dollaro. */
export function readSpend(storage = globalThis.localStorage) {
  try {
    const v = JSON.parse(storage.getItem(SPEND_KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch (e) { return {}; }
}

export function addSpend(dateStr, micros, storage = globalThis.localStorage) {
  if (!(micros > 0)) return;
  const days = readSpend(storage);
  days[dateStr] = (Number(days[dateStr]) || 0) + Math.round(micros);
  /* tengo circa due anni */
  const keep = Object.keys(days).sort().slice(-730);
  try { storage.setItem(SPEND_KEY, JSON.stringify(Object.fromEntries(keep.map((k) => [k, days[k]])))); } catch (e) { /* spazio pieno: la stima salta un giorno */ }
}

/** Quante risposte per tipo ("domanda" o "consiglio") e quanto sono costate in tutto, in milionesimi di dollaro. */
export function readCostStats(storage = globalThis.localStorage) {
  const ok = (v) => v && Number.isFinite(v.n) && v.n >= 0 && Number.isFinite(v.micros) && v.micros >= 0 ? { n: v.n, micros: v.micros } : { n: 0, micros: 0 };
  try {
    const v = JSON.parse(storage.getItem(COST_KEY) || "{}") || {};
    return { domanda: ok(v.domanda), consiglio: ok(v.consiglio) };
  } catch (e) { return { domanda: ok(null), consiglio: ok(null) }; }
}

export function addCostStat(kind, micros, storage = globalThis.localStorage) {
  if (!(micros > 0) || (kind !== "domanda" && kind !== "consiglio")) return;
  const st = readCostStats(storage);
  st[kind] = { n: st[kind].n + 1, micros: st[kind].micros + Math.round(micros) };
  try { storage.setItem(COST_KEY, JSON.stringify(st)); } catch (e) { /* spazio pieno: la statistica salta un giro */ }
}
