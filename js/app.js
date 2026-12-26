/**
 * Punto di ingresso. Crea lo store, collega i moduli dell'interfaccia e avvia il primo rendering.
 *
 *   core/   calcolo puro (importi, date, cicli, budget, voce): nessun DOM, testato in Node
 *   data/   schema versionato, migrazioni, validazione, archivio (IndexedDB con copia in localStorage)
 *   ui/     rendering e gestori di eventi, una schermata per modulo
 */
import { $, $$, prefersReducedMotion, shortDate } from "./ui/dom.js";
import { computeFinancials } from "./core/budget.js";
import { getPayrollPayments } from "./core/cycle.js";
import { formatValuta } from "./core/money.js";
import { ctx } from "./ui/context.js";
import { Store } from "./data/store.js";
import { openStorage } from "./data/persist.js";
import { toLocalDateString } from "./core/dates.js";
import { showToast, initToast } from "./ui/toast.js";
import { initSheets, closeAllModals } from "./ui/sheets.js";
import { applyTheme, applyMask, initTheme } from "./ui/theme.js";
import { renderHome, heroPill, initHome } from "./ui/home.js";
import { renderMovimentiView, initMovimenti } from "./ui/movimenti.js";
import { renderFisseView, initFisse } from "./ui/fisse.js";
import { renderPatrimonio, initPatrimonio } from "./ui/patrimonio.js";
import { renderMenuCategories, initCategorie } from "./ui/categorie.js";
import { renderImpostazioniView, renderProfilePhoto, applyQuickModeUI, initMenu } from "./ui/menu.js";
import { openTxModal, openRecurringModal, openGoalModal, removeTxWithUndo, initForms } from "./ui/forms.js";
import { createPool } from "./ui/pool.js";
import { initSummary, maybeShowSummary } from "./ui/summary.js";
import { initLimits } from "./ui/limits.js";
import { initKpi } from "./ui/kpi.js";
import { initCassa } from "./ui/cassa.js";
import { initLiquidita } from "./ui/liquidita.js";
import { initReminder } from "./ui/reminder.js";
import { initBadge } from "./ui/badge.js";
import { initTour } from "./ui/tour.js";
import { initBackup } from "./ui/backup.js";
import { initTextSize } from "./ui/textsize.js";
import { initForecast } from "./ui/forecast.js";
import { initSalaryPrompt } from "./ui/salary.js";
import { initAssistant, askAssistant } from "./ui/assistant.js";
import { initBanca } from "./ui/banca.js";
import { initNative } from "./ui/native.js";

const storage = await openStorage({ onWriteError: () => showToast("Salvataggio non riuscito: esporta un backup") });
/* copia di riserva più vecchia dell'archivio principale, che non si è aperto: si guarda ma non si salva */
const STALE_TEXT = "Non salvato: l'archivio principale non si è aperto. Chiudi del tutto l'app e riaprila";
const storageFull = () => showToast(storage.stale ? STALE_TEXT : "Spazio di archiviazione pieno: esporta un backup");
ctx.store = new Store({ storage, onSaveError: storageFull });
if (storage.stale) setTimeout(() => showToast("Dati di riserva non aggiornati: chiudi del tutto l'app e riaprila prima di registrare"), 1200);
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* non supportato */ }

function updateHeaderDate() {
  const now = new Date();
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const el = $("#header-date");
  el.textContent = cap(now.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" }));
  /* con tre pulsanti in alto i giorni lunghi non ci stanno: giorno della settimana abbreviato */
  if (el.scrollWidth > el.clientWidth) el.textContent = cap(now.toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "long" }));
  const cyc = $("#header-cycle");
  /* senza uno stipendio il ciclo è solo una stima: si mostra la data e basta */
  const hasSalary = getPayrollPayments(ctx.store.data.settings).some((p) => p.amountCents > 0);
  cyc.classList.toggle("hidden", !hasSalary);
  if (!hasSalary) return;
  const fin = computeFinancials(ctx.store.data, now);
  const range = `${shortDate(fin.cycle.start)} – ${shortDate(fin.cycle.end)}`;
  cyc.textContent = `Giorno ${fin.daysPassed} di ${fin.totalDays} · ${range}`;
  if (cyc.scrollWidth > cyc.clientWidth) cyc.textContent = `Giorno ${fin.daysPassed}/${fin.totalDays} · ${range}`;
}

/** Ridisegna tutte le schermate; un errore in una non blocca le altre. */
function renderAll() {
  updateHeaderDate();
  const views = [["home", renderHome], ["movimenti", renderMovimentiView], ["patrimonio", renderPatrimonio], ["fisse", renderFisseView], ["impostazioni", renderMenu], ["profilo", renderProfilePhoto]];
  for (const [name, render] of views) {
    try { render(); } catch (e) { console.error(`render ${name}`, e); }
  }
}

/* ---------- navigazione ---------- */
/* Staccato: quattro sezioni nella capsula (Oggi, Movimenti, Patrimonio, Piano), il + a parte sulla destra;
   il Menu si apre dalla foto profilo in alto */
function renderMenu() { renderImpostazioniView(); renderMenuCategories(); }
const TABS = ["oggi", "movimenti", "patrimonio", "fisse", "impostazioni"];
const DOCK_TABS = ["oggi", "movimenti", "patrimonio", "fisse"];
const TAB_RENDER = { oggi: renderHome, movimenti: renderMovimentiView, patrimonio: renderPatrimonio, fisse: renderFisseView, impostazioni: renderMenu };

/* posizione di ogni scheda: tornando dalla barra la si ritrova dov'era */
const tabScroll = {};
const scrollToTop = () => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });

/**
 * `restore`: tocco sulla barra; ritrova la posizione, o torna in cima se la scheda è già aperta.
 * `keepScroll`: lo scorrimento lo decide chi chiama.
 */
function switchTab(target, opts = {}) {
  if (!TABS.includes(target)) return;
  const changed = target !== ctx.state.activeTab;
  if (changed) tabScroll[ctx.state.activeTab] = window.scrollY;
  ctx.state.activeTab = target;
  $$(".dock-slot").forEach((b) => {
    if (b.dataset.tab === target) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  const dockIdx = DOCK_TABS.indexOf(target);
  $("#dock").toggleAttribute("data-none", dockIdx < 0);
  if (dockIdx >= 0) $("#dock").style.setProperty("--i", dockIdx);
  $("#btn-avatar").toggleAttribute("aria-current", target === "impostazioni");
  TABS.forEach((t) => {
    const v = $(`#view-${t}`);
    v.classList.toggle("hidden", t !== target);
    v.classList.remove("is-entering");
  });
  const view = $(`#view-${target}`);
  if (changed) { void view.offsetWidth; view.classList.add("is-entering"); }
  if (TAB_RENDER[target]) TAB_RENDER[target]();
  /* al cambio di scheda mai uno scorrimento animato: la schermata nuova compare già al suo posto */
  if (changed && !opts.keepScroll) window.scrollTo({ top: opts.restore ? tabScroll[target] || 0 : 0, behavior: "instant" });
  else if (!changed && opts.restore) scrollToTop();
}

Object.assign(ctx.actions, { renderAll, switchTab, showToast, openTxModal, openRecurringModal, openGoalModal, removeTxWithUndo });

/* ---------- collegamento dei moduli ---------- */
initTextSize(() => renderAll());
/* la data in alto si abbrevia misurando la larghezza: la rimisuro quando Manrope è pronto */
if (document.fonts) document.fonts.ready.then(updateHeaderDate);
ctx.pool = createPool($("#pool"));
initToast();
initSheets([$("#modal-add"), $("#modal-recurring"), $("#modal-goal"), $("#modal-summary"), $("#modal-limit"), $("#modal-saving"), $("#modal-forecast"), $("#modal-liquidity"), $("#modal-ai"), $("#modal-ai-key"), $("#modal-ai-settings"), $("#modal-destina"), $("#modal-spesa-cassa"), $("#modal-move"), $("#modal-account"), $("#modal-category")]);
initNative($$(".sheet"), closeAllModals);
initKpi();
initCassa();
initLiquidita();
initSummary();
initLimits();
initReminder();
initAssistant();
ctx.actions.askAssistant = askAssistant;
initBadge();
initTheme();
initHome();
initForecast();
initMovimenti();
initFisse();
initPatrimonio();
initCategorie();
initMenu();
initBanca();
initForms();
initTour();
initBackup();
initSalaryPrompt();
$$(".dock-slot").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab, { restore: true })));

/* il pizzico per ingrandire è libero (WCAG 1.4.4); il doppio tocco no, per non zoomare battendo veloce sul tastierino */
document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });

/* interruttori: tutta la riga è toccabile, non solo la levetta (su iPhone il tocco sul testo andava a vuoto) */
document.addEventListener("click", (e) => {
  const row = e.target.closest && e.target.closest(".setting");
  if (!row || e.target.closest("input, label, button, select, a")) return;
  const sw = row.querySelector('.switch input[type="checkbox"]');
  if (sw && !sw.disabled) sw.click();
});

/* righe con role="button" utilizzabili da tastiera */
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches('[role="button"][tabindex="0"]')) {
    e.preventDefault();
    e.target.click();
  }
});

/* al ritorno in app in un giorno nuovo: chiusura dei cicli conclusi e ridisegno */
let lastDay = toLocalDateString(new Date());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  const today = toLocalDateString(new Date());
  if (today === lastDay) return;
  lastDay = today;
  ctx.store.closeElapsedCycles();
  announcePosted(ctx.store.postDueRecurring());
  renderAll();
  maybeShowSummary();
});

/** Avviso delle spese fisse appena registrate in automatico. */
function announcePosted(posted) {
  if (!posted.length) return;
  const total = posted.reduce((a, t) => a + t.amountCents, 0);
  showToast(posted.length === 1 ? `${posted[0].note} registrata in automatico · ${formatValuta(total)}` : `${posted.length} spese fisse registrate in automatico · ${formatValuta(total)}`);
}

/* ---------- avvio ---------- */
/* l'apertura si chiude da sola in CSS: qui la si toglie dal DOM quando ha finito */
const splash = document.getElementById("splash");
if (splash) {
  splash.addEventListener("animationend", (e) => { if (e.target === splash) splash.remove(); });
  setTimeout(() => splash.remove(), 2500);
}
ctx.store.closeElapsedCycles();
const postedAtStart = ctx.store.postDueRecurring();
applyTheme();
applyMask();
applyQuickModeUI();
renderAll();
announcePosted(postedAtStart);
maybeShowSummary();

/* dalla notifica serale: si apre subito il foglio della spesa */
function openFromReminder() {
  if (ctx.state.activeTab !== "oggi") switchTab("oggi");
  openTxModal(null);
}
if (location.hash === "#registra") {
  history.replaceState(null, "", location.pathname + location.search);
  openFromReminder();
}
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.type === "registra") openFromReminder(); });
}
$("#dock").style.setProperty("--i", 0);
/* la foto profilo in alto apre il Menu (un secondo tocco torna a Oggi) */
$("#btn-avatar").addEventListener("click", () => {
  const inMenu = ctx.state.activeTab === "impostazioni";
  switchTab(inMenu ? "oggi" : "impostazioni", { restore: inMenu });
});
/* scorrendo, il titolo grande della scheda lascia il posto a una capsula di vetro in alto */
const titlePill = document.createElement("div");
titlePill.className = "title-pill glass";
titlePill.setAttribute("aria-hidden", "true");
document.body.append(titlePill);
/* in Oggi la capsula porta con sé il saldo e la quota di oggi: le cifre restano sotto gli occhi mentre scorri le box */
const onScroll = () => {
  document.body.classList.toggle("scrolled", window.scrollY > 6);
  const view = document.querySelector(".view:not(.hidden)");
  const title = view && view.querySelector(".title-l");
  const hero = view && view.id === "view-oggi" ? $("#hero") : null;
  let on = false;
  if (title) {
    on = window.scrollY > 70;
    if (on) titlePill.textContent = title.textContent;
    titlePill.classList.remove("live");
  } else if (hero && !hero.classList.contains("hidden")) {
    on = hero.getBoundingClientRect().bottom < 90;
    if (on) {
      const s = hero.dataset.s || "ok";
      const { day, availableCents } = heroPill();
      titlePill.dataset.s = s;
      titlePill.innerHTML = `<b class="money">${day.label} ${formatValuta(day.cents)}</b><span class="money">saldo ${formatValuta(availableCents)}</span>`;
      titlePill.classList.add("live");
    }
  }
  document.body.classList.toggle("pill-on", on);
};
/* un tocco sulla capsula riporta in cima */
titlePill.addEventListener("click", scrollToTop);
window.addEventListener("scroll", onScroll, { passive: true });

if ("serviceWorker" in navigator) {
  /* quando una versione nuova prende il controllo, si ricarica una volta: mai file di due versioni insieme */
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    /* la pagina ricaricata salta logo ed entrata: altrimenti all'apertura dopo un aggiornamento si vedono due volte */
    const reload = () => {
      try { sessionStorage.setItem("apex-sw-reload", "1"); } catch (e) { /* ignorato */ }
      ctx.store.flush().then(() => location.reload());
    };
    /* mai ricaricare sotto gli occhi: la versione nuova entra quando l'app passa in secondo piano
       (tutti i moduli sono già caricati, quindi fino ad allora gira per intero la versione vecchia) */
    if (document.visibilityState === "hidden") { reload(); return; }
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      document.removeEventListener("visibilitychange", onHide);
      reload();
    };
    document.addEventListener("visibilitychange", onHide);
  });
  const register = () => navigator.serviceWorker.register("./sw.js").catch((err) => console.error("SW register error", err));
  /* l'archivio si apre in modo asincrono: a quel punto la pagina può aver già finito di caricare */
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
}
