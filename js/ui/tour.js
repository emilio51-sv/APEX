/**
 * Guida interattiva: le voci "Guida dell’app" (breve) e "Guida completa" nel Menu accendono un riflettore su un elemento alla volta,
 * passando da una scheda all'altra, con Avanti, Indietro ed Esci.
 * Mentre la guida è aperta l'app sottostante è `inert`; Esc chiude, le frecce cambiano passo.
 */
import { setFor } from "./scene.js";
import { $, prefersReducedMotion } from "./dom.js";
import { ctx } from "./context.js";
import { anySheetOpen, closeAllModals } from "./sheets.js";
import { TOUR_STEPS, SHORT_STEPS, placeTip, spotRect, nextVisible } from "./tour-steps.js";
import { getPayrollPayments } from "../core/cycle.js";

let steps = SHORT_STEPS;
let index = -1;
let startTab = "oggi";
let opener = null;
let raf = 0;

const isOpen = () => index >= 0;

function targetOf(step) {
  const el = document.querySelector(step.target);
  return el && step.card ? el.closest(".card") || el : el;
}

/** Visibile se esiste e non è nascosto (le schede non attive non contano: le apriamo noi). */
function isVisible(step) {
  const el = targetOf(step);
  /* al primo avvio Oggi mostra solo la scheda dello stipendio: il resto è nascosto dal CSS (.is-setup) */
  return !!el && !el.closest(".hidden:not(.view), .is-setup > .hero, .is-setup > .mosaic") && !el.hidden;
}

const safeArea = () => {
  const cs = getComputedStyle(document.documentElement);
  return { top: parseFloat(cs.getPropertyValue("--tour-safe-top")) || 0, bottom: parseFloat(cs.getPropertyValue("--tour-safe-bottom")) || 0 };
};

/** Posiziona riflettore e fumetto sull'elemento del passo corrente. */
function layout() {
  if (!isOpen()) return;
  const el = targetOf(steps[index]);
  if (!el) return;
  const vh = window.innerHeight;
  const s = spotRect(el.getBoundingClientRect(), vh);
  const spot = $("#tour-spot");
  Object.assign(spot.style, { top: `${s.top}px`, left: `${s.left}px`, width: `${s.width}px`, height: `${s.height}px` });
  const card = $("#tour-card");
  const safe = safeArea();
  const p = placeTip(s, card.offsetHeight, vh, safe.top, safe.bottom);
  card.style.top = `${p.top}px`;
  card.dataset.side = p.side;
}

const relayout = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(layout); };

function show(i) {
  index = i;
  const step = steps[i];
  if (ctx.state.activeTab !== step.tab) ctx.actions.switchTab(step.tab, { keepScroll: true });
  const el = targetOf(step);
  setFor(el); /* in Oggi apre la scena giusta: la cifra o le schede */
  const total = steps.filter(isVisible).length;
  const pos = steps.slice(0, i + 1).filter(isVisible).length;
  $("#tour-count").textContent = `${pos} di ${total}`;
  $("#tour-title").textContent = step.title;
  $("#tour-text").textContent = step.text;
  $("#tour-prev").disabled = nextVisible(i, -1, isVisible, steps) < 0;
  const last = nextVisible(i, 1, isVisible, steps) < 0;
  $("#tour-next").textContent = last ? "Fine" : "Avanti";
  $("#tour-live").textContent = `${step.title}. ${step.text}`;
  /* elementi fissi (tasto +) restano dove sono; gli altri vengono portati al centro */
  const fixed = el.closest(".tabs");
  if (!fixed) {
    const r = el.getBoundingClientRect();
    const block = r.height > window.innerHeight * 0.5 ? "start" : "center";
    el.scrollIntoView({ block, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }
  relayout();
  /* lo scorrimento animato non ha un evento affidabile su iOS: riposiziono a scorrimento finito */
  setTimeout(relayout, 380);
}

function go(dir) {
  const i = nextVisible(index, dir, isVisible, steps);
  if (i < 0) { if (dir > 0) endTour(); return; }
  show(i);
}

/** Guida breve (`SHORT_STEPS`) o completa (`TOUR_STEPS`). */
export function startTour(list = SHORT_STEPS) {
  if (isOpen()) return;
  steps = list;
  if (anySheetOpen()) closeAllModals();
  opener = document.activeElement;
  startTab = ctx.state.activeTab;
  /* le tappe del Piano stanno nella parte "Il mese" */
  const tour = $("#tour");
  tour.hidden = false;
  $("#app").inert = true;
  $(".tabs").inert = true;
  document.documentElement.classList.add("touring");
  const first = nextVisible(-1, 1, isVisible, steps);
  show(first);
  requestAnimationFrame(() => tour.classList.add("on"));
  $("#tour-next").focus({ preventScroll: true });
}

export function endTour() {
  if (!isOpen()) return;
  index = -1;
  const tour = $("#tour");
  tour.classList.remove("on");
  $("#app").inert = false;
  $(".tabs").inert = false;
  document.documentElement.classList.remove("touring");
  setTimeout(() => { if (!isOpen()) tour.hidden = true; }, prefersReducedMotion() ? 0 : 220);
  ctx.actions.switchTab(startTab);
  if (opener && document.contains(opener)) { try { opener.focus({ preventScroll: true }); } catch (e) { /* ignorato */ } }
  opener = null;
}

/** Finché lo stipendio non è impostato la voce della guida pulsa, al posto della vecchia scheda di benvenuto. */
export function renderHelpHint() {
  const hasSalary = getPayrollPayments(ctx.store.data.settings).some((p) => p.amountCents > 0);
  $("#btn-help").classList.toggle("pulse", !hasSalary);
}

export function initTour() {
  $("#btn-help").addEventListener("click", () => startTour());
  $("#btn-help-full").addEventListener("click", () => startTour(TOUR_STEPS));
  $("#tour-next").addEventListener("click", () => go(1));
  $("#tour-prev").addEventListener("click", () => go(-1));
  $("#tour-close").addEventListener("click", endTour);
  /* tocco fuori dal fumetto: avanti, come nelle guide di iOS */
  $("#tour").addEventListener("click", (e) => { if (!e.target.closest("#tour-card")) go(1); });
  document.addEventListener("keydown", (e) => {
    if (!isOpen()) return;
    if (e.key === "Escape") { e.preventDefault(); endTour(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    else if (e.key === "Tab") {
      /* il focus resta nel fumetto */
      const f = [...$("#tour-card").querySelectorAll("button:not([disabled])")];
      const at = f.indexOf(document.activeElement);
      if (e.shiftKey && at <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && at === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  });
  window.addEventListener("resize", relayout);
  window.addEventListener("scroll", relayout, { passive: true });
}
