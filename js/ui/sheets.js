/**
 * Fogli modali dal basso: apertura, chiusura (scrim, Esc, trascinamento) e gestione del focus.
 * Mentre un foglio è aperto l'app sottostante è `inert` e la pagina è bloccata: niente scorrimento dietro.
 */
import { $ } from "./dom.js";
import { fillSheet } from "./pages.js";

const onCloseHooks = [];
let sheets = [];
let sheetOpener = null;

/* Pagina ferma sotto il foglio. Niente body fisso: su iOS in modalità app spostava la base dei fogli
   e lasciava una striscia vuota sotto. Qui: overflow nascosto e, al tocco, si lascia scorrere solo
   ciò che sta dentro un foglio e può davvero scorrere. */
function canScroll(el, stop, horizontal) {
  for (let n = el; n && n !== stop.parentElement; n = n.parentElement) {
    const st = getComputedStyle(n);
    if (horizontal
      ? n.scrollWidth > n.clientWidth + 1 && /(auto|scroll)/.test(st.overflowX)
      : n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(st.overflowY)) return true;
  }
  return false;
}
/* Direzione del gesto: una fila che scorre in orizzontale (es. le categorie) deve restare libera. */
let touchStart = null;
function noteTouch(e) {
  const t = e.touches && e.touches[0];
  touchStart = t ? { x: t.clientX, y: t.clientY } : null;
}
/* Pizzico, o pagina già ingrandita: il gesto resta al browser, altrimenti non ci si potrebbe spostare. */
const isZooming = (e) => (e.touches && e.touches.length > 1) || (window.visualViewport ? window.visualViewport.scale > 1.01 : false);
function blockTouch(e) {
  if (isZooming(e)) return;
  const sheet = e.target.closest && e.target.closest(".sheet.open");
  const t = e.touches && e.touches[0];
  const horizontal = !!(t && touchStart) && Math.abs(t.clientX - touchStart.x) > Math.abs(t.clientY - touchStart.y);
  if (!sheet || !canScroll(e.target, sheet, horizontal)) e.preventDefault();
}
function lockPage() {
  const html = document.documentElement;
  if (html.classList.contains("sheet-lock")) return;
  html.classList.add("sheet-lock");
  document.addEventListener("touchstart", noteTouch, { passive: true });
  document.addEventListener("touchmove", blockTouch, { passive: false });
}
function unlockPage() {
  const html = document.documentElement;
  if (!html.classList.contains("sheet-lock")) return;
  html.classList.remove("sheet-lock");
  document.removeEventListener("touchstart", noteTouch);
  document.removeEventListener("touchmove", blockTouch);
}

/** Registra una funzione da eseguire a ogni chiusura (es. fermare il microfono). */
export const onSheetsClosed = (fn) => onCloseHooks.push(fn);
export const anySheetOpen = () => sheets.some((s) => s.classList.contains("open"));

export function openSheet(sheet) {
  if (!anySheetOpen()) sheetOpener = document.activeElement;
  sheets.forEach((s) => { if (s !== sheet) s.classList.remove("open"); });
  sheet.style.transform = "";
  sheet.scrollTop = 0;
  if (!sheet.classList.contains("open")) requestAnimationFrame(() => fillSheet(sheet));
  $("#modal-backdrop").classList.add("open");
  sheet.classList.add("open");
  $("#app").inert = true;
  lockPage();
}

export function closeAllModals() {
  const wasOpen = anySheetOpen();
  $("#modal-backdrop").classList.remove("open");
  sheets.forEach((s) => { s.classList.remove("open", "dragging"); s.style.transform = ""; });
  $("#app").inert = false;
  unlockPage();
  onCloseHooks.forEach((fn) => fn());
  if (wasOpen && sheetOpener && document.contains(sheetOpener)) { try { sheetOpener.focus({ preventScroll: true }); } catch (e) { /* ignorato */ } }
  sheetOpener = null;
}

/** Con il mouse: trascinando maniglia o intestazione verso il basso di almeno 90 px il foglio si chiude. */
function enableSheetDrag(sheet) {
  const targets = [sheet.querySelector(".handle"), sheet.querySelector(".sheet-head")].filter(Boolean);
  let startY = 0, currentY = 0, dragging = false;
  targets.forEach((h) => {
    h.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".sheet-close, button, a, input")) return;
      if (event.button !== 0) return;
      if (event.pointerType !== "mouse") return; /* al tocco pensa native.js */
      dragging = true; startY = event.clientY; currentY = 0;
      sheet.classList.add("dragging");
      h.setPointerCapture(event.pointerId);
    });
    h.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      currentY = Math.max(0, event.clientY - startY);
      sheet.style.transform = `translateY(${currentY}px)`;
    });
    const finish = (event) => {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove("dragging");
      if (currentY >= 90) closeAllModals();
      else sheet.style.transform = "";
      if (h.hasPointerCapture && h.hasPointerCapture(event.pointerId)) h.releasePointerCapture(event.pointerId);
    };
    h.addEventListener("pointerup", finish);
    h.addEventListener("pointercancel", finish);
  });
}

export function initSheets(list) {
  sheets = list;
  sheets.forEach(enableSheetDrag);
  $("#modal-backdrop").addEventListener("click", closeAllModals);
  sheets.forEach((s) => s.querySelector(".sheet-close")?.addEventListener("click", closeAllModals));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && anySheetOpen()) closeAllModals();
  });
}
