/**
 * Il globo dell'assistente: una sfera di punti nella tinta, nel tasto in alto e nella testata della chat.
 *
 * Gira piano per qualche secondo all'apertura, al ritorno nell'app e al tocco, poi rallenta e si ferma:
 * da fermo non disegna niente e non consuma batteria. Mentre l'assistente prepara la risposta gira veloce
 * e ondeggia. Con «riduci movimento» resta sempre fermo.
 */
import { $$, prefersReducedMotion } from "./dom.js";

const POINTS = 90;
const TILT = .35; /* inclinazione dell'asse, in radianti */
const RADIUS = .33; /* raggio della sfera, rispetto al lato del tasto */
const IDLE_MS = 8000;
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
let busy = false, idleUntil = 0, last = 0, raf = 0;

function draw() {
  for (const c of $$(".ai-globe")) {
    const side = c.clientWidth;
    if (!side) continue;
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
}

function frame(now) {
  raf = 0;
  if (document.hidden) return; /* al ritorno riparte da visibilitychange */
  const dt = Math.min(50, last ? now - last : 16);
  last = now;
  const target = prefersReducedMotion() ? 0 : busy ? FAST : now < idleUntil ? SLOW : 0;
  const k = 1 - Math.exp(-dt / 450); /* accelera e rallenta senza scatti */
  speed += (target - speed) * k;
  swell += ((busy && target ? 1 : 0) - swell) * k;
  angle += speed * dt;
  phase += dt * .008;
  draw();
  if (target || speed > SLOW / 50 || swell > .01) raf = requestAnimationFrame(frame);
}

function wake() {
  idleUntil = performance.now() + IDLE_MS;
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
  const seen = new ResizeObserver(draw);
  $$(".ai-globe").forEach((c) => {
    seen.observe(c);
    c.parentElement.addEventListener("pointerdown", wake);
  });
  /* tinta o tema cambiati mentre il globo è fermo */
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-tint"] });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
  wake();
}
