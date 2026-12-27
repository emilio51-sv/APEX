/**
 * Oggi in due scene: l'apertura (solo la cifra) e le schede. Ogni elemento ha un avanzamento 0–1:
 * il dito lo sposta all'inizio, poi si completa da solo. Interrotto, riparte sempre da dove si trova.
 */
import { ctx } from "./context.js";
import { anySheetOpen, onSheetsClosed } from "./sheets.js";
import { settle } from "./pages.js";
const $ = (s) => document.querySelector(s), root = document.documentElement, body = document.body;
const cl = (v) => Math.max(0, Math.min(1, v)), still = matchMedia("(prefers-reduced-motion: reduce)");
/* cubic-bezier(.22, 1, .36, 1): x(u) e y(u) */
const bx = (u) => 3 * (1 - u) ** 2 * u * .22 + 3 * (1 - u) * u * u * .36 + u ** 3, by = (u) => 3 * (1 - u) ** 2 * u + 3 * (1 - u) * u * u + u ** 3;
const solve = (f, v) => { let a = 0, b = 1; for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (f(m) < v) a = m; else b = m; } return (a + b) / 2; };
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : by(solve(bx, x))), easeInv = (y) => bx(solve(by, y));

let scene = 0, on = false, raf = 0, blur = true;
let num = 0, cards = [], pos = []; /* num: 0 = cifra in vista, 1 = sparita; pos: 0 = scheda in attesa, 1 = a posto */

const list = () => [...document.querySelectorAll("#hero-cycle, #view-oggi .mosaic > .glass")].filter((c) => { if (!c.offsetParent) return false; const r = c.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; });
const opening = () => [$("#hero-first"), $(".top"), $("#pay-card")];

function paint() {
  const rm = still.matches;
  for (const el of opening()) { el.style.opacity = (1 - num).toFixed(3); el.style.transform = rm ? "" : `translate3d(0,${(-40 * num).toFixed(2)}px,0)`; }
  const n = $("#num"); n.style.transform = rm ? "" : `scale(${(1 - .06 * num).toFixed(4)})`; n.style.filter = rm || !blur || num < .01 ? "" : `blur(${(8 * num).toFixed(2)}px)`;
  cards.forEach((c, i) => { c.style.opacity = pos[i].toFixed(3); c.style.transform = rm ? "" : `translate3d(0,${(60 * (1 - pos[i])).toFixed(2)}px,0)`; });
}
/** Fermi su una scena: niente stili lasciati a metà. */
function rest() {
  cancelAnimationFrame(raf); raf = 0;
  for (const el of [...opening(), $("#num"), ...cards]) el.style.opacity = el.style.transform = el.style.filter = "";
  cards = [];
  if (on && scene === 0) scrollTo({ top: 0, behavior: "instant" });
  $("#view-oggi").dataset.scena = scene;
  body.classList.toggle("scena-cifra", on && scene === 0); body.classList.toggle("scena-schede", on && scene === 1);
}
/** Prepara il movimento partendo dallo stato attuale. */
function wake() {
  if (cards.length) return;
  settle();
  num = scene; cards = list(); pos = cards.map(() => scene);
  body.classList.remove("scena-cifra", "scena-schede");
}
function run(to) {
  wake(); cancelAnimationFrame(raf);
  scene = to; ctx.pool.scene(to);
  const n0 = num, p0 = [...pos], rm = still.matches, last = cards.length - 1;
  const half = n0 >= .5 ? 0 : easeInv((.5 - n0) / (1 - n0)) * 620; /* le schede partono con la cifra a metà dissolvenza */
  const nt = rm ? [0, 200] : to ? [0, 620] : [40, 460];
  const ct = cards.map((_, i) => (rm ? [0, 200] : to ? [half + 70 * Math.min(i, 3), 750 - half - 70 * Math.min(last, 3)] : [Math.min(200, 30 * (last - i)), 300]));
  const total = Math.max(nt[0] + nt[1], ...ct.map((c) => c[0] + c[1])), f = rm ? cl : ease;
  let t0 = 0, frames = 0;
  const step = (now) => {
    if (!t0) t0 = now;
    const t = now - t0; frames++;
    num = n0 + (to - n0) * f((t - nt[0]) / nt[1]);
    pos = p0.map((p, i) => p + (to - p) * f((t - ct[i][0]) / ct[i][1]));
    paint();
    if (t < total) { raf = requestAnimationFrame(step); return; }
    if (blur && frames > 5 && t / frames > 26) blur = false; /* telefono in affanno: la prima cosa a cadere è la sfocatura */
    rest();
  };
  raf = requestAnimationFrame(step);
}

/** Va a una scena con il movimento; `set` ci va subito. */
export function go(to) { if (on && to !== scene) run(to); }
export function set(to) { scene = to; cards.forEach((c) => { c.style.opacity = c.style.transform = ""; }); ctx.pool.scene(to); rest(); }
/** La guida indica un elemento: apre la scena che lo contiene. */
export const setFor = (el) => { sync(); if (on && el.closest("#view-oggi, .top")) set(el.closest("#hero-first, .top, #pay-card") ? 0 : 1); };

/** Attiva solo in Oggi, e solo con uno stipendio registrato. */
function sync() {
  const v = $("#view-oggi"), now = !v.classList.contains("hidden") && !v.classList.contains("is-setup");
  if (now === on) return;
  on = now; body.classList.toggle("oggi", on); rest();
  dispatchEvent(new Event("scroll"));
}

/* ---------- dito ---------- */
const free = (e) => on && !anySheetOpen() && !root.classList.contains("touring") && !document.querySelector("dialog[open]") && !(e.target.closest && e.target.closest(".tabs, .toast, .sheet, #tour"));
const limit = () => innerHeight * .15;
let g = null, hold = 0;
const wait = () => { clearTimeout(hold); hold = setTimeout(() => { if (!g || g.done) return; g.held = true; run(scene); }, 180); }; /* dito fermo: mai a metà */

function start(e) {
  clearTimeout(hold); g = null;
  if (e.touches.length > 1 || !free(e)) { if (cards.length && !raf) run(scene); return; }
  /* verso le schede il tocco non ferma nulla: chi vuole già scorrere scorre subito */
  const t = e.touches[0], grab = raf !== 0 && scene === 0;
  g = { x: t.clientX, y: t.clientY, own: grab || scene === 0, grab, pts: [[e.timeStamp, 0]] };
  if (grab) { cancelAnimationFrame(raf); raf = 0; wait(); }
}
function move(e) {
  if (!g) { /* dito partito dalla barra in basso: con la cifra la pagina sotto resta ferma */
    if (on && scene === 0 && e.touches.length === 1 && e.cancelable && e.target.closest && e.target.closest(".tabs")) e.preventDefault();
    return;
  }
  const t = e.touches[0], dy = t.clientY - g.y, dx = t.clientX - g.x;
  if (!g.own) {
    /* finché la pagina scorre, il punto di partenza segue il dito: arrivati in cima, lo stesso gesto prosegue */
    if (scrollY >= 1 || dy < 0) { g.x = t.clientX; g.y = t.clientY; if (scrollY >= 1) g.late = true; return; }
    if (Math.max(dy, Math.abs(dx)) < 4) { if (dy > 0 && e.cancelable) e.preventDefault(); return; }
    if (Math.abs(dx) >= dy) { g = null; return; }
    g.own = true; g.pts = [[e.timeStamp, 0]];
    if (raf) { if (e.cancelable) e.preventDefault(); g.done = true; g.far = t.clientY; run(0); return; }
  }
  if (e.cancelable) e.preventDefault();
  if (g.done) { /* già partita: se il dito torna indietro, torna anche lei */
    g.far = scene ? Math.min(g.far, t.clientY) : Math.max(g.far, t.clientY);
    if (raf && Math.abs(t.clientY - g.far) > 40) { run(1 - scene); g.far = t.clientY; }
    return;
  }
  if (g.held) { g.y = t.clientY; g.pts = []; if (!raf) g.held = g.grab = false; return; }
  if (g.grab) { if (Math.abs(dy) >= 10) { g.done = true; g.far = t.clientY; run(dy < 0 ? 1 : 0); } return; }
  const d = scene ? dy : -dy;
  g.d = d; g.pts.push([e.timeStamp, d]); if (g.pts.length > 5) g.pts.shift();
  if (d >= limit()) { g.done = true; g.far = t.clientY; clearTimeout(hold); run(1 - scene); return; }
  if (still.matches || (d <= 0 && !cards.length)) return;
  wake(); wait();
  const q = cl(d / limit());
  if (scene) pos = pos.map(() => 1 - .3 * q); else num = .35 * q;
  paint();
}
function end(e) {
  clearTimeout(hold);
  const s = g; g = null;
  if (!s || !s.own || s.done || s.held) return;
  if (s.grab) { run(scene); return; }
  const a = s.pts[0], z = s.pts[s.pts.length - 1], v = z && z[0] > a[0] && e.timeStamp - z[0] < 80 ? (z[1] - a[1]) / (z[0] - a[0]) : 0;
  if (e.type === "touchend" && !s.late && s.d > 24 && s.d + v * 120 >= limit()) run(1 - scene); /* colpetto deciso */
  else if (cards.length) run(scene);
}

/* ---------- arriva lo stipendio: un filo di luce sulla cifra, una volta ---------- */
let waiting = false;
function play() {
  waiting = false;
  if (!on) return;
  set(0);
  if (still.matches) return;
  const n = $("#hero-num"), r = n.getBoundingClientRect();
  ctx.pool.ripple(r.left + r.width / 2, r.top + r.height / 2);
  n.classList.add("gala"); setTimeout(() => n.classList.remove("gala"), 1700);
}
export function gala() { if (anySheetOpen()) waiting = true; else setTimeout(() => (anySheetOpen() ? (waiting = true) : play()), 60); }

/** Nelle app dalla Home con iOS 26 gli elementi fissi partono sotto la barra di stato (vedi #pool in app.css): lo spostamento si misura e si toglie. */
const measure = () => root.style.setProperty("--fix", `${$("#sat-probe").getBoundingClientRect().top}px`);

export function initScene() {
  measure(); addEventListener("resize", measure);
  addEventListener("touchstart", start, { passive: true });
  addEventListener("touchmove", move, { passive: false });
  addEventListener("touchend", end); addEventListener("touchcancel", end);
  /* con la cifra la pagina resta in cima. Niente overflow nascosto: tolto quello, Safari ignora il primo scorrimento */
  addEventListener("scroll", () => { if (on && scene === 0 && !raf && scrollY > 0 && !root.classList.contains("touring")) scrollTo({ top: 0, behavior: "instant" }); }, { passive: true });
  /* mouse e tastiera */
  let wheelAt = 0, coda = false;
  addEventListener("wheel", (e) => {
    if (!free(e)) return;
    const quiet = e.timeStamp - wheelAt > 160; wheelAt = e.timeStamp;
    if (quiet) coda = false;
    if (raf || coda) { e.preventDefault(); return; }
    if (scene === 0 ? e.deltaY > 0 : scrollY < 1 && e.deltaY < 0) { e.preventDefault(); coda = true; run(1 - scene); }
  }, { passive: false });
  addEventListener("keydown", (e) => {
    if (!free(e) || raf || e.target.closest("button, a, input, select, textarea")) return;
    if (scene === 0 ? ["ArrowDown", "PageDown", " "].includes(e.key) : scrollY < 1 && ["ArrowUp", "PageUp"].includes(e.key)) { e.preventDefault(); run(1 - scene); }
  });
  $("#hero-down").addEventListener("click", () => go(1));
  onSheetsClosed(() => { if (waiting) setTimeout(play, 180); });
  new MutationObserver(sync).observe($("#view-oggi"), { attributes: true, attributeFilter: ["class"] });
  sync();
}
