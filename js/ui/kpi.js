/**
 * Card "I tuoi risparmi" in Oggi: quanto hai messo da parte, che parte di quello che guadagni
 * risparmi e per quanti mesi i soldi sul conto coprono le spese. Un solo dato da scrivere,
 * una volta sola: i soldi sul conto, che poi l'app stima da sola a ogni ciclo chiuso.
 */
import { $ } from "./dom.js";
import { computeFinancials } from "../core/budget.js";
import { ctx } from "./context.js";
import { STATE_ICONS } from "./icons.js";
import { openSheet, closeAllModals } from "./sheets.js";
import { formatValuta, centsToInput } from "../core/money.js";
import { toLocalDateString } from "../core/dates.js";
import { parseAmountInput } from "../data/validate.js";
import { setAmount } from "./motion.js";
import { cumulativeSavings } from "../core/summary.js";
import { goToFondo } from "./fondo.js";
import { patrimonioNumbers, classBar } from "./patrimonio.js";
import { savingsLedger } from "../core/cassa.js";
import { totalLiquidity, anchorLiquidity } from "../core/liquidita.js";
import { savingRateSummary, monthlyLivingCostCents, emergencyFund, estimateLiquidity, EMERGENCY_MIN_MONTHS } from "../core/kpi.js";

const pct = (r) => `${Math.round(r * 100)}%`;
const whole = (c) => formatValuta(Math.round(c / 100) * 100).replace(/,\d+/, "");
const months = (m) => {
  const v = m < 10 ? Math.round(m * 10) / 10 : Math.round(m);
  return `${v.toLocaleString("it-IT")} ${v === 1 ? "mese" : "mesi"}`;
};

function rateLine(fin) {
  const r = savingRateSummary(ctx.store.data.cycleSnapshots, fin);
  const el = $("#sv-rate");
  el.dataset.s = "";
  if (r.avg !== null && r.avg < 0) {
    el.dataset.s = "warn";
    el.innerHTML = `${STATE_ICONS.warn}<span>Negli ultimi mesi hai speso più di quello che guadagni</span>`;
  } else if (r.avg !== null) {
    el.innerHTML = `<span>Metti da parte il <b>${pct(r.avg)}</b> di quello che guadagni<small>media ${r.cycles === 1 ? "dell'ultimo mese" : `degli ultimi ${r.cycles} mesi`}</small></span>`;
  } else if (r.planned !== null) {
    el.innerHTML = `<span>Questo mese metti da parte il <b>${pct(r.planned)}</b> dello stipendio</span>`;
  } else {
    el.innerHTML = "";
  }
  el.classList.toggle("hidden", !el.innerHTML);
}

function monthsLine(fin) {
  const { data } = ctx.store;
  const el = $("#sv-months");
  const liq = estimateLiquidity(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves);
  el.dataset.s = "";
  if (!liq) {
    el.innerHTML = `<span>Per quanti mesi potresti vivere senza stipendio?<button type="button" class="sv-link" data-liq>Scrivi quanto hai sul conto</button></span>`;
    return;
  }
  const fix = `<button type="button" class="sv-link" data-liq>Correggi</button>`;
  const lg = savingsLedger(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves, monthlyLivingCostCents(data.cycleSnapshots, fin).cents, data.settings.emergencyMonths);
  const tot0 = totalLiquidity(lg, fin, anchorLiquidity(data), data.goals);
  /* mesi coperti: tutti i soldi sul conto adesso, con le spese e le entrate di questo mese */
  const fund = emergencyFund(tot0 ? tot0.totalCents : liq.cents, monthlyLivingCostCents(data.cycleSnapshots, fin).cents, data.settings.emergencyMonths);
  const more = `<button type="button" class="sv-link" data-fondo>${lg && lg.pendingCents > 0 ? `${whole(lg.pendingCents)} di risparmi da dividere` : "Cassa risparmi e fondo"}</button>`;
  const tot = tot0;
  const lq = tot ? `<button type="button" class="sv-link" data-lq>Liquidità totale circa <span class="money">${whole(tot.totalCents)}</span></button>` : "";
  if (!fund) {
    el.innerHTML = `<span>Sul conto hai circa <b class="money">${whole(tot ? tot.totalCents : liq.cents)}</b>${lq}${fix}</span>`;
    return;
  }
  const low = fund.status === "low";
  el.dataset.s = low ? "warn" : "";
  el.innerHTML = `<span>Con i soldi sul conto vivi <b>${months(fund.months)}</b> senza stipendio`
    + `<small>${low ? `${STATE_ICONS.warn}di solito si consiglia di averne almeno ${EMERGENCY_MIN_MONTHS}` : "di solito se ne consigliano da 3 a 6"}</small>${lq}${more}</span>`;
}

export function renderKpiTiles(fin) {
  /* in Oggi: il patrimonio netto, se è noto; altrimenti quanto hai messo da parte finora */
  const { nw } = patrimonioNumbers(ctx.store.data);
  const s = cumulativeSavings(ctx.store.data.cycleSnapshots, fin.cycle.startStr, fin.risparmiCents);
  setAmount($("#saved-total"), nw.known ? nw.netCents : s.totalCents);
  $("#saved-note").textContent = nw.known ? "netto, tra conto, fondi e investimenti"
    : s.cycles ? `messi da parte in ${s.cycles} ${s.cycles === 1 ? "mese" : "mesi"}` : "crescono a ogni stipendio";
  const bar = $("#oggi-pt-bar");
  bar.innerHTML = nw.known ? classBar(nw) : "";
  bar.classList.toggle("hidden", !nw.known);
  rateLine(fin);
  monthsLine(fin);
}

/* ---------- foglio: soldi sul conto ---------- */
export function openLiquidity() {
  const { data } = ctx.store;
  const liq = estimateLiquidity(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves);
  $("#liq-input").value = liq ? centsToInput(liq.cents) : "";
  $("#liq-input").parentElement.classList.remove("is-error");
  const fin = computeFinancials(data, new Date());
  const lg = savingsLedger(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves, monthlyLivingCostCents(data.cycleSnapshots, fin).cents, data.settings.emergencyMonths);
  $("#liq-fund").value = lg ? centsToInput(lg.fundCents) : "";
  $("#liq-fund").parentElement.classList.remove("is-error");
  $("#liq-hint").textContent = liq && liq.cycles ? `Stima di oggi: ${whole(liq.cents)} (${whole(liq.baseCents)} scritti da te, più quello che hai risparmiato dopo).` : "";
  $("#btn-delete-liq").classList.toggle("hidden", !liq);
  openSheet($("#modal-liquidity"));
  setTimeout(() => $("#liq-input").focus(), 140);
}

function saveLiquidity(e) {
  e.preventDefault();
  const raw = $("#liq-input").value.trim();
  const { store, actions } = ctx;
  if (!raw) {
    store.setSetting("liquidity", null);
    closeAllModals(); actions.renderAll(); actions.showToast("Soldi sul conto tolti");
    return;
  }
  const { cents, error } = parseAmountInput(raw, { allowZero: true });
  $("#liq-input").parentElement.classList.toggle("is-error", Boolean(error));
  if (error) { $("#liq-hint").textContent = error; return; }
  const rawFund = $("#liq-fund").value.trim();
  const fund = rawFund ? parseAmountInput(rawFund, { allowZero: true }) : { cents: null, error: null };
  const fundErr = fund.error || (fund.cents !== null && fund.cents > cents ? "Il fondo non può essere più dei soldi sul conto" : null);
  $("#liq-fund").parentElement.classList.toggle("is-error", Boolean(fundErr));
  if (fundErr) { $("#liq-hint").textContent = fundErr; return; }
  store.setSetting("liquidity", { cents, date: toLocalDateString(new Date()), at: Date.now(), ...(fund.cents !== null ? { fundCents: fund.cents } : {}) });
  closeAllModals();
  actions.renderAll();
  actions.showToast(fund.cents !== null ? `Salvato: ${whole(fund.cents)} nel fondo, ${whole(cents - fund.cents)} nella Cassa` : `Salvato: ${whole(cents)} sul conto`);
}

export function initKpi() {
  $("#savings-card").addEventListener("click", (e) => {
    if (e.target.closest("[data-liq]")) openLiquidity();
    else if (e.target.closest("[data-fondo]")) goToFondo();
    else if (e.target.closest("[data-lq]") || e.target.closest("[data-pt]")) ctx.actions.switchTab("patrimonio");
  });
  $("#form-liquidity").addEventListener("submit", saveLiquidity);
  $("#btn-delete-liq").addEventListener("click", () => { $("#liq-input").value = ""; $("#form-liquidity").requestSubmit(); });
}
