/** Foglio "Com'è andato il ciclo": si apre da solo dopo la chiusura e da Movimenti per i cicli passati. */
import { anchorLiquidity } from "../core/liquidita.js";
import { $, escapeHtml, shortDate } from "./dom.js";
import { ctx } from "./context.js";
import { openSheet, closeAllModals } from "./sheets.js";
import { formatValuta, splitAmount } from "../core/money.js";
import { parseLocalDateString } from "../core/dates.js";
import { cycleSummary, summaryToShow } from "../core/summary.js";
import { STATE_ICONS } from "./icons.js";
import { savingsLedger } from "../core/cassa.js";

const BULB = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg>`;

function big(cents) {
  const { int, dec } = splitAmount(Math.abs(cents));
  return `<span>${cents > 0 ? "+" : cents < 0 ? "−" : ""}${int}</span><span class="dec">${dec}</span><span class="cur">€</span>`;
}

function render(snap) {
  const s = cycleSummary(ctx.store.data, snap);
  const range = `${shortDate(parseLocalDateString(snap.startDate))} – ${shortDate(parseLocalDateString(snap.endDate))}`;
  const state = snap.balanceCents > 0 ? "ok" : snap.balanceCents < 0 ? "over" : "warn";
  const verdict = snap.balanceCents > 0 ? "di avanzo, già spostati nei risparmi"
    : snap.balanceCents < 0 ? "di disavanzo, riportati come debito nel ciclo successivo" : "in pari";
  const delta = (c) => {
    if (c.prevCents === null) return "";
    const d = c.cents - c.prevCents;
    if (Math.abs(d) < 100) return `<span class="delta">=</span>`;
    return `<span class="delta ${d > 0 ? "up" : "down"}">${d > 0 ? "↑ +" : "↓ −"}${formatValuta(Math.abs(d))}</span>`;
  };
  $("#summary-body").innerHTML = `
    <div class="sum-hero" data-s="${state}">
      <p class="eyebrow">${range} · ${s.days} giorni</p>
      <h3 class="big money">${big(snap.balanceCents)}</h3>
      <p>${verdict}</p>
    </div>
    <div class="kpis">
      <div class="kpi"><span class="k">Entrate</span><b class="v money">${formatValuta(snap.salaryCents + snap.otherIncomeCents)}</b></div>
      <div class="kpi"><span class="k">Spese variabili</span><b class="v money">${formatValuta(snap.expensesCents)}</b></div>
      <div class="kpi"><span class="k">Media al giorno</span><b class="v money">${formatValuta(s.dailyAvgCents)}</b></div>
    </div>
    ${incomeRows(snap)}
    ${s.categories.length ? `<div class="sum-cats" role="list" aria-label="Spese per categoria${s.prev ? ", rispetto al ciclo precedente" : ""}">${s.categories.slice(0, 5).map((c) => `<div class="row" role="listitem"><span>${escapeHtml(c.name)}${delta(c)}</span><b class="money">${formatValuta(c.cents)}</b></div>`).join("")}</div>` : `<p class="empty">Nessuna spesa variabile in questo ciclo.</p>`}
    ${savingLine(s.saving)}
    ${fundLine(snap)}
    <div class="tip"><span class="ic">${BULB}</span><p><b>Per il prossimo ciclo</b><br>${escapeHtml(s.tip.text)}</p></div>`;
}

/** Da cosa sono fatte le entrate del ciclo. Senza entrate extra il totale è già lo stipendio: niente righe in più. */
function incomeRows(snap) {
  if (!snap.otherIncomeCents) return "";
  const row = (label, cents) => `<div class="row" role="listitem"><span>${label}</span><b class="money">${formatValuta(cents)}</b></div>`;
  return `<div class="sum-cats" id="sum-income" role="list" aria-label="Come si dividono le entrate">${row("Stipendio", snap.salaryCents)}${row("Entrate extra", snap.otherIncomeCents)}</div>`;
}

function savingLine(sv) {
  if (!sv) return "";
  const icon = sv.respected ? STATE_ICONS.ok : STATE_ICONS.over;
  const text = sv.respected
    ? `Risparmio mensile rispettato: <b>${formatValuta(sv.targetCents)}</b> messi da parte.`
    : `Risparmio mensile non rispettato: dei <b>${formatValuta(sv.targetCents)}</b> ne restano <b>${formatValuta(sv.keptCents)}</b>, il resto è andato a coprire il disavanzo.`;
  return `<p class="sum-saving" data-s="${sv.respected ? "ok" : "over"}">${icon}<span>${text}</span></p>`;
}

/** I risparmi del ciclo entrati nella Cassa, da dividere nel Piano. */
function fundLine(snap) {
  const { data } = ctx.store;
  const l = savingsLedger(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves);
  const e = l && l.history.find((x) => (x.kind === "entrata" || x.kind === "rosso") && x.startDate === snap.startDate);
  if (!e) return "";
  const text = e.kind === "entrata"
    ? `Nella Cassa risparmi: <b>+${formatValuta(e.cassaCents)}</b>. Restano liquidi: in Patrimonio decidi se investirne una parte o metterli in un obiettivo.`
    : `Il ciclo in rosso è stato coperto con i risparmi: <b>−${formatValuta(-e.cassaCents)}</b> dalla Cassa.`;
  return `<p class="sum-saving" data-s="${e.kind === "entrata" ? "ok" : "warn"}">${e.kind === "entrata" ? STATE_ICONS.ok : STATE_ICONS.warn}<span>${text}</span></p>`;
}

export function openSummary(snap) {
  if (!snap) return;
  render(snap);
  const { store } = ctx;
  if (!store.data.settings.lastSummarySeen || store.data.settings.lastSummarySeen < snap.startDate) store.setSetting("lastSummarySeen", snap.startDate);
  openSheet($("#modal-summary"));
}

/** All'avvio o al ritorno in app: apre il riepilogo dell'ultimo ciclo chiuso, una sola volta. */
export function maybeShowSummary() {
  const snap = summaryToShow(ctx.store.data, new Date());
  if (snap) setTimeout(() => openSummary(snap), 500);
}

export function initSummary() {
  $("#btn-summary-ok").addEventListener("click", closeAllModals);
}
