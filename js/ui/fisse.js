/** Scheda "Piano": riepilogo dello stipendio, spese fisse e piani di accumulo. */
import { $, $$, escapeHtml } from "./dom.js";
import { ctx } from "./context.js";
import { ICONS, INCOME_COLOR } from "./icons.js";
import { formatValuta } from "../core/money.js";
import { computeFinancials, getSavingSplit, SAVING_LATE_DAYS } from "../core/budget.js";
import { openSheet, closeAllModals } from "./sheets.js";
import { centsToInput } from "../core/money.js";
import { parseAmountInput } from "../data/validate.js";
import { goalElement, recurringElement } from "./items.js";
import { renderLimits } from "./limits.js";
import { renderSalary } from "./menu.js";
import { renderPlanFlow } from "./patrimonio.js";

function planRow(icon, color, title, sub, amount, cls = "", go = "", id = "") {
  const inner = `<span class="ic">${icon}</span><span class="item-meta"><span class="item-title">${title}</span><span class="item-sub">${sub}</span></span><span class="item-amt money ${cls}">${amount}</span>`;
  if (!go) return `<div class="item plan-row" style="--c:${color};cursor:default" role="listitem">${inner}</div>`;
  return `<div role="listitem"${id ? ` id="${id}"` : ""}><button type="button" class="item plan-row plan-go" style="--c:${color}" data-plan="${go}">${inner}<span class="chev" aria-hidden="true">›</span></button></div>`;
}

/** Riga del risparmio mensile nel riepilogo: la cifra, i dettagli e il tocco per cambiarla. */
function savingRow(fin) {
  const data = ctx.store.data;
  const set = data.settings.monthlySavingCents || 0;
  const s = getSavingSplit(data);
  const funded = (data.goals || []).filter((g) => g.fromSaving);
  const pending = data.settings.pendingSaving;
  const parts = [];
  if (pending) parts.push(`dal prossimo ciclo ${pending.cents ? formatValuta(pending.cents) : "nessuno"}`);
  if (s.exceedsCents) parts.push(`<span class="neg-txt">gli obiettivi collegati chiedono ${formatValuta(s.exceedsCents)} in più</span>`);
  else if (funded.length) parts.push(`dentro: ${funded.map((g) => escapeHtml(g.name)).join(", ")}`);
  if (!set && !funded.length) {
    return planRow(ICONS.saving || ICONS.goal, "#258460", "Risparmio mensile", parts.join(" · ") || "non ancora impostato", "Imposta", "muted", "saving", "sub-risparmio");
  }
  return planRow(ICONS.saving || ICONS.goal, "#258460", "Risparmio mensile", parts.join(" · ") || "va nella Cassa risparmi a fine ciclo", `−${formatValuta(fin.monthlySavingCents)}`, "", "saving", "sub-risparmio");
}

function renderPlanSummary() {
  const fin = computeFinancials(ctx.store.data, new Date());
  const inflow = fin.baseIncome + fin.extraIncomeCents;
  const rows = [
    planRow(ICONS.income, INCOME_COLOR, "Entrate del ciclo", fin.extraIncomeCents ? "stipendio ed extra" : "stipendio", `+${formatValuta(inflow)}`, "pos", "stipendio"),
    fin.debitoCents ? planRow(ICONS.varie, "#8E8E93", "Debito riportato", "dal ciclo precedente", `−${formatValuta(fin.debitoCents)}`) : "",
    planRow(ICONS.auto, "#236EEF", "Spese fisse", "quote mensili", `−${formatValuta(fin.monthlyFixedCents)}`, "", "fisse"),
    savingRow(fin),
    fin.monthlyGoalsCents ? planRow(ICONS.goal, "#257F93", "PAC e obiettivi", "a inizio ciclo", `−${formatValuta(fin.monthlyGoalsCents)}`, "", "pac") : ""
  ];
  const pz = formatValuta(fin.budgetVariabilePianificato).replace(/\s*€/, "").split(",");
  $("#plan-big").innerHTML = `${pz[0]}<sup>,${pz[1]} €</sup>`;
  $("#plan-say").textContent = `da spendere in ${fin.totalDays} giorni, tolto tutto il resto`;
  const el = $("#plan-summary");
  el.innerHTML = `<h2 class="plan-eyebrow">Come si divide lo stipendio</h2><div role="list">${rows.join("")}</div>`
    + `<div class="plan-result"><span>Spendibile nel ciclo<small>da spendere in ${fin.totalDays} giorni</small></span><b class="money">${formatValuta(fin.budgetVariabilePianificato)}</b></div>`;
}

const savingWhen = () => document.querySelector('input[name="saving-when"]:checked').value;

function openSaving() {
  const { settings } = ctx.store.data;
  const set = settings.monthlySavingCents || 0;
  const shown = settings.pendingSaving ? settings.pendingSaving.cents : set;
  $("#saving-input").value = shown ? centsToInput(shown) : "";
  const late = computeFinancials(ctx.store.data, new Date()).daysRemaining <= SAVING_LATE_DAYS;
  document.querySelector(`input[name="saving-when"][value="${late || settings.pendingSaving ? "next" : "now"}"]`).checked = true;
  $("#saving-input").parentElement.classList.remove("is-error");
  $("#btn-delete-saving").classList.toggle("hidden", !set && !settings.pendingSaving);
  savingHint();
  openSheet($("#modal-saving"));
  setTimeout(() => $("#saving-input").focus(), 140);
}

/** Anteprima: come cambia lo spendibile del ciclo con la cifra scritta. */
function savingHint() {
  const raw = $("#saving-input").value.trim();
  const { cents, error } = raw ? parseAmountInput(raw) : { cents: 0, error: null };
  if (error) { $("#saving-hint").textContent = ""; return; }
  const data = ctx.store.data;
  if (savingWhen() === "next") {
    const cur = computeFinancials(data, new Date());
    $("#saving-hint").textContent = `Questo ciclo resta com'è (ancora ${cur.daysRemaining} ${cur.daysRemaining === 1 ? "giorno" : "giorni"}). Dal prossimo stipendio metterai da parte ${formatValuta(cents)} a ciclo.`;
    return;
  }
  const fin = computeFinancials({ ...data, settings: { ...data.settings, monthlySavingCents: cents } }, new Date());
  const perDay = fin.availableCents > 0 ? Math.floor(fin.availableCents / fin.daysRemaining) : 0;
  $("#saving-hint").textContent = `Da subito: spendibile nel ciclo ${formatValuta(fin.budgetVariabilePianificato)}; per i ${fin.daysRemaining} giorni rimasti circa ${formatValuta(perDay)} al giorno.`;
}

function saveSaving(e) {
  e.preventDefault();
  const raw = $("#saving-input").value.trim();
  const { cents, error } = raw ? parseAmountInput(raw) : { cents: 0, error: null };
  $("#saving-input").parentElement.classList.toggle("is-error", Boolean(error));
  if (error) return;
  const { store } = ctx;
  const label = cents ? formatValuta(cents) : "nessun risparmio";
  if (savingWhen() === "next" && cents !== (store.data.settings.monthlySavingCents || 0)) {
    const afterCycle = computeFinancials(store.data, new Date()).cycle.startStr;
    store.setSetting("pendingSaving", { cents, afterCycle });
    ctx.actions.showToast(`Dal prossimo ciclo: ${label}`);
  } else {
    const same = cents === (store.data.settings.monthlySavingCents || 0) && savingWhen() === "next";
    store.data.settings.pendingSaving = null;
    store.setSetting("monthlySavingCents", cents);
    ctx.actions.showToast(same ? "Risparmio mensile invariato" : cents ? `Risparmio mensile: ${label}, da subito` : "Risparmio mensile tolto");
  }
  closeAllModals();
  ctx.actions.renderAll();
}

export function renderFisseView() {
  const { store } = ctx;
  renderPlanSummary();
  renderSalary();
  renderPlanFlow();
  const recList = $("#recurring-list");
  recList.innerHTML = "";
  const recs = store.data.recurring || [];
  $("#recurring-empty").classList.toggle("hidden", recs.length > 0);
  recs.forEach((r) => recList.appendChild(recurringElement(r)));

  const list = $("#goals-list");
  list.innerHTML = "";
  const goals = store.data.goals || [];
  $("#goals-empty").classList.toggle("hidden", goals.length > 0);
  goals.forEach((g) => list.appendChild(goalElement(g)));
  $("#sub-limiti").classList.toggle("hidden", Boolean(store.data.settings.quickMode));
  renderLimits();
}

/** Porta in vista una sezione del Piano o del Patrimonio, aprendo la scheda che la contiene. */
export function showSub(id) {
  const el = $(`#${id}`);
  if (!el) return;
  const tab = el.closest("#view-patrimonio") ? "patrimonio" : "fisse";
  if (ctx.state.activeTab !== tab) ctx.actions.switchTab(tab);
  if (el.tagName === "DETAILS") el.open = true;
  setTimeout(() => el.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
}

export function initFisse() {
  /* le spiegazioni stanno dietro una "i": chi apre l'app ogni giorno vede solo i numeri */
  ["#view-fisse", "#view-patrimonio"].forEach((v) => $(v).addEventListener("click", (e) => {
    const btn = e.target.closest(".info-btn");
    if (!btn) return;
    const note = document.getElementById(btn.getAttribute("aria-controls"));
    note.hidden = !note.hidden;
    btn.setAttribute("aria-expanded", String(!note.hidden));
  }));
  $("#plan-summary").addEventListener("click", (e) => {
    const go = e.target.closest("[data-plan]");
    if (!go) return;
    if (go.dataset.plan === "saving") openSaving();
    else showSub({ stipendio: "sub-stipendio", fisse: "sub-fisse", pac: "sub-pac" }[go.dataset.plan]);
  });
  $("#form-saving").addEventListener("submit", saveSaving);
  $("#saving-input").addEventListener("input", savingHint);
  document.querySelectorAll('input[name="saving-when"]').forEach((r) => r.addEventListener("change", savingHint));
  $("#btn-delete-saving").addEventListener("click", () => { $("#saving-input").value = ""; $("#form-saving").requestSubmit(); });
  $$("[data-goto]").forEach((b) => b.addEventListener("click", () => {
    ctx.actions.switchTab("fisse");
    showSub(b.dataset.goto === "pac" ? "sub-pac" : "sub-fisse");
  }));
}
