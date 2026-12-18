/**
 * Cifre vive nel mosaico di Oggi: le box salgono dal vetro alla prima apertura, le cifre scorrono
 * fino al valore e, quando un valore cambia, scorrono dal vecchio al nuovo con un lampo di luce sulla box.
 * Con la riduzione del movimento tutto è immediato.
 */
import { prefersReducedMotion } from "./dom.js";
import { formatValuta } from "../core/money.js";

const DURATION = 700;
const ease = (k) => 1 - Math.pow(1 - k, 4);
let entered = false;

function run(el, from, to, prefix) {
  cancelAnimationFrame(el._raf);
  el._running = true;
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / DURATION);
    el.textContent = prefix + formatValuta(Math.round(from + (to - from) * ease(k)));
    if (k < 1) el._raf = requestAnimationFrame(step);
    else el._running = false;
  };
  el._raf = requestAnimationFrame(step);
}

/** Un lampo di luce attraversa la box una volta. */
export function sweep(tile) {
  if (!tile || prefersReducedMotion()) return;
  tile.querySelector(":scope > .sweep")?.remove();
  const s = document.createElement("span");
  s.className = "sweep";
  s.setAttribute("aria-hidden", "true");
  tile.appendChild(s);
  setTimeout(() => s.remove(), 1300);
}

/**
 * Scrive un importo. La prima volta lo mostra subito (lo farà scorrere l'entrata),
 * poi a ogni cambio scorre dal valore precedente e accende il lampo sulla box.
 * `prefix` precede l'importo (per esempio "+" sul ritmo); `cents` può essere negativo solo senza prefisso.
 */
export function setAmount(el, cents, prefix = "") {
  const prev = el._cents;
  /* un ridisegno a metà corsa con lo stesso valore non la interrompe: niente cifre che saltano */
  if (prev === cents && el._running && el._prefix === prefix) return;
  el._cents = cents;
  el._prefix = prefix;
  if (prev === undefined || prev === cents || prefersReducedMotion() || document.hidden) {
    cancelAnimationFrame(el._raf);
    el._running = false;
    el.textContent = prefix + formatValuta(cents);
    return;
  }
  run(el, prev, cents, prefix);
  sweep(el.closest(".glass"));
}

/**
 * All'apertura dell'app le box visibili salgono una dopo l'altra e le cifre scorrono da zero,
 * insieme alla dissolvenza del logo. Le box fuori schermo restano ferme, senza animazioni a sorpresa scorrendo.
 */
export function enterMosaic(mosaic) {
  if (entered || !mosaic) return;
  entered = true;
  /* dopo un aggiornamento la pagina si ricarica in secondo piano: al ritorno l'app è già lì, ferma */
  if (prefersReducedMotion() || document.documentElement.classList.contains("no-splash")) return;
  const H = window.innerHeight;
  const tiles = [...mosaic.children].filter((t) => {
    if (!t.classList.contains("glass") || t.classList.contains("hidden")) return false;
    const r = t.getBoundingClientRect();
    return r.top < H && r.bottom > 0;
  });
  if (!tiles.length) return;
  tiles.forEach((t) => t.classList.add("pre"));
  const start = () => tiles.forEach((t, i) => {
    const delay = Math.min(i, 5) * 60;
    t.style.setProperty("--d", `${delay}ms`);
    t.classList.add("in");
    t.classList.remove("pre");
    t.querySelectorAll("[data-live]").forEach((n) => {
      if (n._cents === undefined) return;
      n.textContent = n._prefix + formatValuta(0);
      setTimeout(() => run(n, 0, n._cents, n._prefix), delay);
    });
    setTimeout(() => t.classList.remove("in"), delay + 900);
  });
  /* il logo d'apertura inizia a dissolversi a 1,1 s: la salita parte con lui, sotto lo sfondo che svanisce */
  const splash = document.getElementById("splash");
  const splashOn = splash && !document.documentElement.classList.contains("no-splash") && getComputedStyle(splash).display !== "none";
  if (splashOn) setTimeout(start, 1050); else requestAnimationFrame(start);
}
