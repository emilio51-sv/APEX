/**
 * Passaggio tra le schermate, con lo stesso movimento della cifra di Oggi: la pagina di prima sale e si dissolve
 * mentre quella nuova arriva dal basso, un blocco dopo l'altro. Le due si sovrappongono: mai uno schermo vuoto.
 * Si può toccare un'altra scheda in ogni momento: si riparte da dove sono i blocchi.
 * Solo transform, opacity e la sfocatura della cifra grande. Con "riduci movimento": dissolvenza di 200 ms.
 */
import { $, prefersReducedMotion } from "./dom.js";

export const CURVE = "cubic-bezier(.22, 1, .36, 1)";
const OPENING = ".apre, .pg, #pt-summary", FIGURE = ".xl, .pt-big, #num";
let running = [], leaving = null;

/** I blocchi visibili di una schermata: le schede di vetro intere, e ciò che sta fuori dalle schede. */
function blocks(view) {
  const out = [];
  (function walk(el) {
    for (const c of el.children) {
      const r = c.getBoundingClientRect(), s = getComputedStyle(c);
      if (!r.height || r.top >= innerHeight || r.bottom <= 0 || s.visibility === "hidden") continue;
      if (!c.matches(`.glass, ${OPENING}`) && c.querySelector(`.glass, ${OPENING}`)) walk(c);
      else out.push({ el: c, opacity: s.opacity, transform: s.transform });
    }
  })(view);
  return out;
}
function play(el, frames, duration, delay = 0) {
  const a = el.animate(frames, { duration, delay, easing: CURVE, fill: "both" });
  running.push(a);
  a.onfinish = () => { a.cancel(); running = running.filter((x) => x !== a); };
  return a;
}
/** Tutto al suo posto, subito. */
export function settle() {
  running.forEach((a) => { a.onfinish = null; a.cancel(); });
  running = [];
  if (!leaving) return;
  leaving.classList.remove("is-leaving"); leaving.inert = false; leaving.style.top = "";
  leaving = null;
}

/** Fotografa la schermata aperta: da chiamare prima di cambiarla. */
export function capture(view) {
  const top = $(".top"), shown = blocks(view);
  const page = { view, y: view.getBoundingClientRect().top, shown, top: getComputedStyle(top).visibility !== "hidden" && top.getBoundingClientRect().bottom > 0 };
  settle();
  return page;
}

/** Fa uscire la schermata fotografata ed entrare quella nuova, già disegnata. */
export function change(page, view, { quiet = false } = {}) {
  const flat = quiet || prefersReducedMotion();
  leaving = page.view; leaving.inert = true;
  leaving.style.top = `calc(${page.y}px - var(--fix, 0px))`;
  leaving.classList.add("is-leaving");
  /* prima del disegno, ma dopo che chi ha chiamato ha scelto dove scorrere */
  requestAnimationFrame(() => {
    if (leaving !== page.view) return;
    const ms = flat ? 200 : 300;
    for (const { el, opacity, transform } of page.shown) {
      const t = transform === "none" ? "" : transform, up = el.matches(OPENING);
      play(el, flat ? [{ opacity }, { opacity: 0 }] : [{ opacity, transform: t || "none" }, { opacity: 0, transform: `translate3d(0, ${up ? -40 : -24}px, 0) ${t}`.trim() }], ms);
      if (up && !flat) for (const f of el.querySelectorAll(FIGURE)) play(f, [{ transform: "none", filter: "blur(0px)" }, { transform: "scale(.94)", filter: "blur(8px)" }], ms);
    }
    const end = play(leaving, [{ opacity: 1 }, { opacity: 1 }], ms), done = end.onfinish;
    end.onfinish = () => {
      done();
      page.view.classList.remove("is-leaving"); page.view.inert = false; page.view.style.top = "";
      if (leaving === page.view) leaving = null;
    };
    let i = 0;
    for (const { el } of blocks(view)) {
      const up = el.matches(OPENING), delay = flat ? 0 : up ? 40 : 60 + 55 * Math.min(i++, 5);
      play(el, flat ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: `translate3d(0, ${up ? 32 : 60}px, 0)` }, { opacity: 1, transform: "none" }], flat ? 200 : up ? 620 : 560, delay);
      if (up && !flat) for (const f of el.querySelectorAll(FIGURE)) play(f, [{ transform: "scale(.94)", filter: "blur(8px)" }, { transform: "none", filter: "blur(0px)" }], 620, delay);
    }
    const top = $(".top"), now = getComputedStyle(top).visibility !== "hidden";
    if (now && !page.top) play(top, [{ opacity: 0 }, { opacity: 1 }], flat ? 200 : 420);
  });
}

/** Il contenuto di un foglio arriva subito dopo il foglio, un blocco dopo l'altro. */
export function fillSheet(sheet) {
  if (prefersReducedMotion() || !sheet.animate) return;
  const parts = [...sheet.children].flatMap((c) => (c.matches("form") ? [...c.children] : [c])).filter((c) => !c.matches(".handle") && c.offsetParent);
  parts.forEach((c, i) => {
    c.animate([{ opacity: 0, transform: "translate3d(0, 22px, 0)" }, { opacity: 1, transform: "none" }], { duration: 480, delay: 24 * Math.min(i, 8), easing: CURVE, fill: "backwards" });
  });
}
