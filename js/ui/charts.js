/**
 * Grafici del ciclo: spesa giornaliera (barre contro la media prevista, esplorabili col dito) e
 * ciambella delle categorie. I numeri arrivano già calcolati da core/.
 */
import { formatValuta } from "../core/money.js";
import { addDays } from "../core/dates.js";
import { dailyExpenses } from "../core/budget.js";

const GSHORT = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dayLabel = (start, i) => { const d = addDays(start, i); return `${GSHORT[d.getDay()]} ${d.toLocaleDateString("it-IT", { day: "numeric", month: "short" })}`; };
const shortLabel = (start, i) => addDays(start, i).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
/** "1.450 €": importi interi per gli assi. */
const axisEur = (c) => formatValuta(Math.round(c / 100) * 100).replace(/,\d+/, "");

/** Indice di "oggi" nel ciclo; per i cicli conclusi è l'ultimo giorno. */
const lastIdx = (fin) => clamp(fin.daysPassed - 1, 0, fin.totalDays - 1);

function bindScrub(svg, onMove, onOut) {
  svg.addEventListener("pointerdown", onMove);
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerleave", onOut);
  svg.addEventListener("pointercancel", onOut);
  svg.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") onOut(); });
}

/**
 * Spesa giornaliera dell'intero ciclo contro la media prevista; oggi mostra anche la quota.
 * @param {{ plot: Element, value: Element, sub: Element }} els
 * @param {number|null} quotaCents quota di oggi (solo per il ciclo in corso)
 */
export function drawBars(els, fin, quotaCents = null) {
  const el = els.plot;
  const per = dailyExpenses(fin);
  const n = fin.totalDays, today = lastIdx(fin), current = quotaCents !== null;
  const plan = fin.budgetVariabilePianificato / n;
  const W = el.clientWidth || 340, H = 150, pr = 50, pt = 10, pb = 24;
  const max = Math.max(...per, quotaCents || 0, plan, 1000) * 1.08;
  const slot = (W - pr) / n, bw = Math.max(3, slot - 3.5);
  const Y = (v) => pt + (H - pt - pb) * (1 - v / max), base = Y(0);
  let b = "";
  for (let i = 0; i < n; i++) {
    const x = i * slot + (slot - bw) / 2, v = per[i];
    if (i > today) { b += `<circle class="fut" cx="${x + bw / 2}" cy="${base - 2}" r="1.6"/>`; continue; }
    if (current && i === today && quotaCents > 0) b += `<rect class="quota" x="${x - 1}" y="${Y(quotaCents)}" width="${bw + 2}" height="${base - Y(quotaCents)}" rx="${(bw + 2) / 2}"/>`;
    if (v > 0) {
      const h = Math.max(3, base - Y(v));
      b += `<rect class="bar-r${current && i === today ? " today" : ""}" x="${x}" y="${base - h}" width="${bw}" height="${h}" rx="${bw / 2}"/>`;
      if (plan > 0 && v > plan) b += `<rect class="hatch" x="${x}" y="${base - h}" width="${bw}" height="${Y(plan) - (base - h)}" rx="${bw / 2}"/>`;
    }
  }
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Spesa giornaliera del ciclo, media prevista ${formatValuta(Math.round(plan))} al giorno">
      <defs><pattern id="hp-${el.id}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.2" height="5" fill="var(--over)"/></pattern></defs>
      <line class="grid" x1="0" x2="${W - pr + 6}" y1="${base}" y2="${base}"/>${plan > 0 && base - Y(plan) < 14 ? "" : `<text class="ax" x="${W}" y="${base + 4}" text-anchor="end">0</text>`}
      ${b.replaceAll('class="hatch"', `class="hatch" fill="url(#hp-${el.id})"`)}
      ${plan > 0 ? `<line class="avg" x1="0" x2="${W - pr + 6}" y1="${Y(plan)}" y2="${Y(plan)}"/><text class="ax b" x="${W}" y="${Y(plan) + 4}" text-anchor="end">${axisEur(plan)}</text>` : ""}
      <text class="ax" x="0" y="${H - 6}">${shortLabel(fin.cycle.start, 0)}</text>
      ${current && today * slot > 50 && today * slot < W - pr - 56 ? `<text class="ax b" x="${today * slot + slot / 2}" y="${H - 6}" text-anchor="middle">oggi</text>` : ""}
      <text class="ax" x="${W - pr}" y="${H - 6}" text-anchor="end">${shortLabel(fin.cycle.start, n - 1)}</text>
      <rect class="sel" y="${pt - 4}" width="${slot}" height="${H - pt - pb + 4}" rx="${Math.min(slot / 2, 6)}" opacity="0"/>
    </svg>`;
  const realAvg = per.slice(0, today + 1).reduce((a, x) => a + x, 0) / (today + 1);
  const setHead = (i) => {
    if (i == null) {
      els.value.textContent = formatValuta(Math.round(realAvg));
      els.sub.innerHTML = `media reale al giorno · prevista ${formatValuta(Math.round(plan))}`;
      return;
    }
    if (i > today) { els.value.textContent = "—"; els.sub.textContent = `${dayLabel(fin.cycle.start, i)} · ancora da vivere`; return; }
    const v = per[i], dlt = v - plan;
    els.value.textContent = formatValuta(v);
    els.sub.innerHTML = `${dayLabel(fin.cycle.start, i)}${current && i === today ? ` (oggi, quota ${formatValuta(quotaCents)})` : ""} · ${dlt > 0 ? `<b class="neg">+${formatValuta(Math.round(dlt))}</b> sopra la media` : `${formatValuta(Math.round(-dlt))} sotto la media`}`;
  };
  setHead(null);
  const svg = el.querySelector("svg"), sel = svg.querySelector(".sel");
  bindScrub(svg, (e) => {
    const r = svg.getBoundingClientRect();
    const i = clamp(Math.floor((e.clientX - r.left) / slot), 0, n - 1);
    sel.setAttribute("x", i * slot);
    sel.setAttribute("opacity", 1);
    setHead(i);
  }, () => { sel.setAttribute("opacity", 0); setHead(null); });
}

/**
 * Ciambella delle categorie a capsule: ogni spicchio è un arco con le punte tonde, staccato dai vicini,
 * su un anello di fondo. Piatta, senza riflessi.
 * @param {Element} el
 * @param {Array<{ cents: number, color: string }>} slices
 * @param {string} label descrizione completa per VoiceOver
 */
export function drawDonut(el, slices, label) {
  const total = slices.reduce((t, s) => t + s.cents, 0);
  if (!el || total <= 0) return;
  const R = 84, W = 15;
  if (slices.length === 1) {
    el.innerHTML = `<svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="${R}" fill="none" stroke="${slices[0].color}" stroke-width="${W}"/></svg>`;
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", label);
    return;
  }
  /* Ogni capsula occupa il suo arco più le due punte tonde (W/2 per lato) e un respiro prima della
     successiva. Punte e respiri si tolgono dal giro prima di dividere il resto in proporzione:
     così anche uno spicchio piccolissimo resta un puntino al suo posto e non si accavalla ai vicini. */
  const cap = W / 2 / R, breath = 7 / R;
  const free = Math.max(0, Math.PI * 2 - slices.length * (2 * cap + breath));
  const pt = (a) => `${(100 + R * Math.cos(a)).toFixed(2)} ${(100 + R * Math.sin(a)).toFixed(2)}`;
  let at = -Math.PI / 2 + breath / 2;
  const arcs = slices.map((s) => {
    const sweep = Math.max(0.0001, (s.cents / total) * free);
    const a0 = at + cap, a1 = a0 + sweep;
    at = a1 + cap + breath;
    return `<path d="M${pt(a0)}A${R} ${R} 0 ${sweep > Math.PI ? 1 : 0} 1 ${pt(a1)}" fill="none" stroke="${s.color}" stroke-width="${W}" stroke-linecap="round"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 200 200" aria-hidden="true"><circle class="donut-track" cx="100" cy="100" r="${R}" fill="none" stroke-width="${W}"/>${arcs.join("")}</svg>`;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", label);
}
