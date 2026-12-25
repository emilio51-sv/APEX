/**
 * Il globo dell'assistente: una sfera di punti nella tinta, nel tasto in alto e nella testata della chat.
 *
 * Gira piano di continuo finché l'app è aperta. Mentre l'assistente prepara la risposta gira veloce e ondeggia.
 * Per la batteria: a riposo disegna circa 30 volte al secondo, e si sospende quando l'app è in secondo
 * piano o il globo non si vede. Con «riduci movimento» resta fermo.
 */
import { $$, prefersReducedMotion } from "./dom.js";

const POINTS = 90;
const TILT = .35; /* inclinazione dell'asse, in radianti */
const RADIUS = .33; /* raggio della sfera, rispetto al lato del tasto */
const REST_FRAME_MS = 30; /* pausa minima fra due disegni a riposo: circa 30 al secondo */
const SLOW = .00045, FAST = .0026; /* radianti al millisecondo */

/** Punti distribuiti in modo uniforme sulla sfera di raggio 1 (spirale di Fibonacci). */
export function spherePoints(n = POINTS) {
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + .5)) / n;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });
}

/** Posizione sullo schermo (−1…1) e vicinanza (0 dietro, 1 davanti) di un punto con la sfera girata di `angle`. */
export function project([x, y, z], angle, tilt = TILT) {
  const rx = x * Math.cos(angle) + z * Math.sin(angle);
  const rz = z * Math.cos(angle) - x * Math.sin(angle);
  return {
    x: rx,
    y: y * Math.cos(tilt) - rz * Math.sin(tilt),
    near: (rz * Math.cos(tilt) + y * Math.sin(tilt) + 1) / 2
  };
}

const points = spherePoints();
let angle = .6, phase = 0, speed = 0, swell = 0;
let busy = false, last = 0, raf = 0;

/** Disegna i globi visibili; dice se nella pagina ce n'è almeno uno. */
function draw() {
  let shown = false;
  for (const c of $$(".ai-globe")) {
    const side = c.clientWidth;
    if (!side) continue;
    shown = true;
    if (c.getBoundingClientRect().bottom < 0) continue; /* scorso via in alto */
    const px = Math.round(side * Math.min(3, window.devicePixelRatio || 1));
    if (c.width !== px) c.width = c.height = px;
    const g = c.getContext("2d");
    g.clearRect(0, 0, px, px);
    g.fillStyle = getComputedStyle(c).color;
    for (const p of points) {
      const { x, y, near } = project(p, angle);
      const r = px * RADIUS * (1 + swell * .16 * Math.sin(phase + p[1] * 5));
      g.globalAlpha = .1 + .9 * near * near;
      g.beginPath();
      g.arc(px / 2 + x * r, px / 2 + y * r, px * (.01 + .025 * near), 0, Math.PI * 2);
      g.fill();
    }
  }
  return shown;
}

function frame(now) {
  raf = 0;
  if (document.hidden) return; /* al ritorno riparte da visibilitychange */
  if (!busy && swell < .01 && last && now - last < REST_FRAME_MS) { raf = requestAnimationFrame(frame); return; }
  const dt = Math.min(50, last ? now - last : 16);
  last = now;
  const target = prefersReducedMotion() ? 0 : busy ? FAST : SLOW;
  const k = 1 - Math.exp(-dt / 450); /* accelera e rallenta senza scatti */
  speed += (target - speed) * k;
  swell += ((busy && target ? 1 : 0) - swell) * k;
  angle += speed * dt;
  phase += dt * .008;
  /* senza chiave il tasto non c'è: ci si ferma, e il ResizeObserver riparte quando compare */
  if (draw() && target) raf = requestAnimationFrame(frame);
}

function wake() {
  if (raf) return;
  last = 0;
  if (prefersReducedMotion()) { speed = 0; swell = 0; draw(); } else raf = requestAnimationFrame(frame);
}

/** L'assistente sta preparando la risposta (true) o ha finito (false). */
export function setGlobeBusy(on) {
  busy = on;
  wake();
}

export function initGlobe() {
  /* prima comparsa, tasto che appare con la chiave, chat che si apre */
  const seen = new ResizeObserver(() => { draw(); wake(); });
  $$(".ai-globe").forEach((c) => seen.observe(c));
  /* tinta o tema cambiati con il globo fermo */
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-tint"] });
  window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", wake);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
  wake();
}
