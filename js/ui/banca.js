/**
 * Controllo delle spese da Trade Republic (vedi core/banca.js e worker-banca/LEGGIMI.md).
 *
 * Spento di base: si accende dal Menu. Da acceso, all'apertura dell'app (al massimo ogni 6 ore)
 * chiede al server banca le uscite degli ultimi giorni e in Oggi mostra "Da verificare" con quelle
 * che non trovano una spesa registrata: si aggiungono in un tocco o si ignorano.
 *
 * Il ritorno dall'autorizzazione arriva su questa pagina con ?code=&state=: può aprirsi in Safari
 * o sul computer, dove l'app non ha dati. Basta lo state, creato dal server e valido una volta sola.
 */
import { confirmAction } from "./native.js";
import { $, escapeHtml } from "./dom.js";
import { ctx } from "./context.js";
import { BANCA_SERVER_URL } from "../config.js";
import { formatValuta } from "../core/money.js";
import { toLocalDateString } from "../core/dates.js";
import { readSummary, checkSummary, mergeTxs, clampSince, HISTORY_DAYS, findMissing, fetchDue, renewDue, statusText, pruneDismissed, daysLeft, DEFAULT_BANK } from "../core/banca.js";

export const CODE_KEY = "apex2_banca_codice";
const MAX_ROWS = 5;
let expanded = false; /* "Mostra tutte" aperto */

const configured = () => Boolean(BANCA_SERVER_URL);
const getCode = () => { try { return localStorage.getItem(CODE_KEY) || ""; } catch (e) { return ""; } };
const setCode = (c) => { try { c ? localStorage.setItem(CODE_KEY, c) : localStorage.removeItem(CODE_KEY); } catch (e) { /* niente */ } };
const bank = () => ctx.store.data.settings.bank || { ...DEFAULT_BANK };
const saveBank = (patch) => ctx.store.setSetting("bank", { ...bank(), ...patch });

let busy = false;
let pendingUrl = "";

async function post(path, body) {
  const res = await fetch(BANCA_SERVER_URL.replace(/\/$/, "") + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* risposta vuota */ }
  if (!res.ok) { const err = new Error(data.error || `server ${res.status}`); err.status = res.status; throw err; }
  return data;
}

const errorText = (e) => (e && e.status === 401 ? "Codice di accesso sbagliato" : e && e.status === 429 ? "Troppi tentativi: riprova tra un'ora" : "Server banca non raggiungibile: riprova più tardi");

/** Legge le uscite dal server e aggiorna lo stato. `manual` mostra l'esito anche quando va tutto bene. */
export async function refreshBank({ manual = false } = {}) {
  const b = bank();
  if (!b.enabled || !configured() || !getCode() || busy) return;
  /* da scollegato si chiede sempre: il server risponde senza disturbare la banca */
  if (!manual && b.connected && !fetchDue(b, new Date())) return;
  busy = true;
  try {
    const r = await post("/movimenti", { codice: getCode() });
    if (!r.connected) {
      saveBank({ connected: false, lastFetch: Date.now(), ...(r.validUntil ? { validUntil: r.validUntil } : {}) });
      if (manual || r.expired) ctx.actions.showToast(r.expired ? "Collegamento a Trade Republic scaduto: rinnovalo dal Menu" : "Trade Republic non è collegato");
    } else {
      saveBank({ connected: true, validUntil: r.validUntil || b.validUntil, lastFetch: Date.now(), readAt: Number.isFinite(r.fetchedAt) ? r.fetchedAt : Date.now(), txs: Array.isArray(r.txs) ? mergeTxs(b.txs, r.txs) : b.txs, dismissed: pruneDismissed(b.dismissed, new Date()) });
      if (manual) {
        const n = findMissing(ctx.store.data, bank()).length;
        ctx.actions.showToast(n ? `${n} ${n === 1 ? "uscita da verificare" : "uscite da verificare"} in Oggi` : "Tutto registrato");
      }
    }
  } catch (e) {
    if (e.status === 401) setCode("");
    if (manual || e.status === 401) ctx.actions.showToast(errorText(e));
  } finally {
    busy = false;
    ctx.actions.renderAll();
  }
}

/* ---------- Oggi: "Da verificare" ---------- */

const dayLabel = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(y, m - 1, d);
  const today = toLocalDateString(new Date());
  const yest = toLocalDateString(new Date(Date.now() - 86400000));
  if (ymd === today) return "Oggi";
  if (ymd === yest) return "Ieri";
  const s = t.toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function renderBankCard() {
  const card = $("#banca-card");
  const b = bank();
  if (!card) return;
  if (!b.enabled || !configured()) { card.classList.add("hidden"); return; }
  const now = new Date();
  const missing = b.connected ? findMissing(ctx.store.data, b) : [];
  const renew = renewDue(b, now) || (b.since && !b.connected && Boolean(getCode()) && b.lastFetch);
  card.classList.toggle("hidden", !missing.length && !renew);
  if (!missing.length && !renew) return;

  const total = missing.reduce((s, t) => s + t.c, 0);
  const left = daysLeft(b.validUntil, now);
  $("#banca-card-title").textContent = missing.length ? "Da verificare" : "Trade Republic";
  $("#banca-card-sub").innerHTML = missing.length
    ? `${missing.length} ${missing.length === 1 ? "uscita del conto non registrata" : "uscite del conto non registrate"} · <span class="money">${formatValuta(total)}</span>`
    : (b.connected && left !== null && left >= 0 ? `Il collegamento scade tra ${left} ${left === 1 ? "giorno" : "giorni"}` : "Collegamento scaduto: le uscite non arrivano più");
  /* raggruppate per giorno: Oggi, Ieri, poi i giorni prima */
  $("#banca-list").innerHTML = missing.slice(0, expanded ? missing.length : MAX_ROWS).map((t, i, arr) => `${i === 0 || arr[i - 1].d !== t.d ? `
    <li class="banca-day">${escapeHtml(dayLabel(t.d))}</li>` : ""}
    <li class="banca-row">
      <span class="banca-when">${t.p ? "In attesa" : "Contabilizzata"}</span>
      <b class="money amt">${formatValuta(t.c)}</b>
      <span class="banca-btns">
        <button type="button" class="btn banca-skip" data-key="${escapeHtml(t.key)}" aria-label="Ignora ${escapeHtml(formatValuta(t.c))} del ${escapeHtml(dayLabel(t.d))}: non è una spesa o l'hai già contata">Ignora</button>
        <button type="button" class="btn btn-soft banca-add" data-key="${escapeHtml(t.key)}" aria-label="Registra ${escapeHtml(formatValuta(t.c))} del ${escapeHtml(dayLabel(t.d))}">Registra</button>
      </span>
    </li>`).join("") + (missing.length > MAX_ROWS ? `<li class="banca-more"><button type="button" class="banca-toggle" aria-expanded="${expanded}">${expanded ? "Mostra meno" : `Mostra tutte (altre ${missing.length - MAX_ROWS})`}</button></li>` : "");
  $("#banca-renew-row").classList.toggle("hidden", !renew);
}

/* ---------- Menu ---------- */

export function renderBankSettings() {
  const b = bank();
  const hasCode = Boolean(getCode());
  $("#cfg-banca").checked = b.enabled;
  $("#banca-opts").hidden = !b.enabled;
  if (!b.enabled) return;
  const since = $("#banca-since");
  const now = new Date();
  since.min = toLocalDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - HISTORY_DAYS));
  since.max = toLocalDateString(now);
  if (document.activeElement !== since) since.value = b.since || since.max;
  const info = b.connected ? [readSummary(b, new Date()), checkSummary(ctx.store.data, b)].filter(Boolean).join("\n") : "";
  $("#banca-status").textContent = statusText(b, new Date(), { configured: configured(), hasCode }) + (info ? `\n${info}` : "");
  $("#banca-code-field").classList.toggle("hidden", !configured() || hasCode);
  $("#banca-connect").classList.toggle("hidden", !configured());
  $("#banca-connect").textContent = b.connected ? "Rinnova accesso" : "Collega Trade Republic";
  $("#banca-refresh").classList.toggle("hidden", !b.connected || !hasCode);
  $("#banca-disconnect").classList.toggle("hidden", !b.connected && !hasCode);
  $("#banca-link").classList.toggle("hidden", !pendingUrl);
  if (pendingUrl) $("#banca-open").href = pendingUrl;
}

async function connect() {
  const field = $("#banca-code");
  if (!getCode()) {
    const typed = field.value.trim();
    if (typed.length < 12) { ctx.actions.showToast("Scrivi il codice di accesso (almeno 12 caratteri)"); field.focus(); return; }
    setCode(typed);
    field.value = "";
  }
  const btn = $("#banca-connect");
  btn.disabled = true;
  try {
    const r = await post("/start", { codice: getCode() });
    if (!r.url) throw new Error(r.error || "nessun link");
    pendingUrl = r.url;
    renderBankSettings();
    $("#banca-open").focus();
  } catch (e) {
    if (e.status === 401) setCode("");
    ctx.actions.showToast(e.status ? errorText(e) : "Trade Republic non disponibile su Enable Banking");
    renderBankSettings();
  } finally {
    btn.disabled = false;
  }
}

async function disconnect() {
  if (!await confirmAction({ title: "Scollegare Trade Republic?", text: "Le uscite non arriveranno più finché non ricolleghi il conto.", action: "Scollega" })) return;
  try { if (getCode()) await post("/scollega", { codice: getCode() }); } catch (e) { /* si scollega comunque qui */ }
  setCode("");
  pendingUrl = "";
  saveBank({ connected: false, validUntil: null, lastFetch: null, txs: [] });
  ctx.actions.renderAll();
  ctx.actions.showToast("Trade Republic scollegato");
}

/** Ritorno dall'autorizzazione: ?code=&state= nell'indirizzo. */
async function handleReturn() {
  const q = new URLSearchParams(location.search);
  const code = q.get("code"), state = q.get("state");
  if (!state || !(code || q.get("error"))) return;
  history.replaceState(null, "", location.pathname);
  if (!code) { ctx.actions.showToast("Autorizzazione annullata da Trade Republic"); return; }
  if (!configured()) return;
  try {
    const r = await post("/finish", { code, state });
    pendingUrl = "";
    if (ctx.store.data.settings.bank?.enabled) saveBank({ connected: true, validUntil: r.validUntil || null, lastFetch: null });
    ctx.actions.showToast("Trade Republic collegato. Se l'hai fatto da Safari o dal computer, torna nell'app APEX");
    refreshBank();
  } catch (e) {
    ctx.actions.showToast(e.status === 410 ? "Link scaduto: riparti da Menu › Trade Republic" : "Collegamento non riuscito: riprova dal Menu");
  }
  ctx.actions.renderAll();
}

/* Una volta sola: le uscite ignorate finora tornano da verificare (non erano state viste). */
const RESET_KEY = "apex2_banca_reset_ignorate_1";
function resetDismissedOnce() {
  try {
    if (localStorage.getItem(RESET_KEY)) return;
    if (bank().dismissed && bank().dismissed.length) saveBank({ dismissed: [] });
    localStorage.setItem(RESET_KEY, "1");
  } catch (e) { /* niente */ }
}

export function initBanca() {
  resetDismissedOnce();
  $("#cfg-banca").addEventListener("change", (e) => {
    const on = e.target.checked;
    /* le uscite contano da oggi: niente elenco di tutto il mese passato */
    saveBank(on ? { enabled: true, since: bank().since || toLocalDateString(new Date()) } : { enabled: false });
    ctx.actions.renderAll();
    if (on) refreshBank({ manual: false });
  });
  $("#banca-since").addEventListener("change", (e) => {
    const v = clampSince(e.target.value, new Date());
    saveBank({ since: v });
    ctx.actions.renderAll();
    const d = new Date(v + "T12:00:00").toLocaleDateString("it-IT", { day: "numeric", month: "long" });
    ctx.actions.showToast(`Controllo dal ${d}`);
  });
  $("#banca-connect").addEventListener("click", connect);
  $("#banca-refresh").addEventListener("click", () => refreshBank({ manual: true }));
  $("#banca-disconnect").addEventListener("click", disconnect);
  $("#banca-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(pendingUrl); ctx.actions.showToast("Link copiato: aprilo dove vuoi, vale 30 minuti"); }
    catch (e) { ctx.actions.showToast("Copia non riuscita: tieni premuto su Apri e autorizza"); }
  });
  $("#banca-renew").addEventListener("click", () => { ctx.actions.switchTab("impostazioni"); setTimeout(() => $("#menu-banca").scrollIntoView({ block: "center" }), 50); });

  $("#banca-list").addEventListener("click", (e) => {
    if (e.target.closest(".banca-toggle")) { expanded = !expanded; ctx.actions.renderAll(); return; }
    const btn = e.target.closest("button[data-key]");
    if (!btn) return;
    const t = findMissing(ctx.store.data, bank()).find((x) => x.key === btn.dataset.key);
    if (!t) return;
    if (btn.classList.contains("banca-skip")) {
      saveBank({ dismissed: [...bank().dismissed, t.key] });
      ctx.actions.renderAll();
      ctx.actions.showToast("Ignorata", () => {
        saveBank({ dismissed: bank().dismissed.filter((k) => k !== t.key) });
        ctx.actions.renderAll();
      });
    } else {
      /* il foglio si apre già compilato: scegli la categoria e salva. Salvata, la riga sparisce da sola. */
      ctx.actions.openTxModal({ type: "expense", amountCents: t.c, date: t.d, note: "", categoryId: null }, { asNew: true });
    }
  });

  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshBank(); });
  handleReturn();
  refreshBank();
}
