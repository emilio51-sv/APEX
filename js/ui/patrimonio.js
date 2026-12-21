/**
 * Scheda "Patrimonio": tutti i soldi in una cifra, divisi per classe (conti, fondi protetti, investimenti,
 * altro, debiti), con i conti scritti a mano e lo spostamento di soldi tra Cassa e obiettivi.
 * Sotto restano le card di sempre (liquidità e Cassa risparmi), spostate qui dal Piano.
 * Nel Piano: "Dove va il risparmio", il collegamento tra quello che metti da parte e dove finirà.
 * I numeri vengono da core/patrimonio.js, core/cassa.js e core/liquidita.js.
 */
import { $, escapeHtml, shortDate } from "./dom.js";
import { ctx } from "./context.js";
import { formatValuta, centsToInput } from "../core/money.js";
import { parseLocalDateString, toLocalDateString } from "../core/dates.js";
import { computeFinancials } from "../core/budget.js";
import { computeForecast, forecastHistory } from "../core/forecast.js";
import { savingsLedger } from "../core/cassa.js";
import { totalLiquidity, anchorLiquidity } from "../core/liquidita.js";
import { ACCOUNT_KINDS, netWorth, moveEndpoints, checkMove, savingsFlow } from "../core/patrimonio.js";
import { parseAmountInput } from "../data/validate.js";
import { openSheet, closeAllModals } from "./sheets.js";
import { paletteTones } from "./icons.js";
import { renderLiquidita } from "./liquidita.js";
import { renderCassa } from "./cassa.js";
import { openLiquidity } from "./kpi.js";

const whole = (c) => (c < 0 ? "−" : "") + formatValuta(Math.round(Math.abs(c) / 100) * 100).replace(/,\d+/, "");
const pct = (r) => `${Math.round(r * 100)}%`;
const CHEV = `<span class="chev" aria-hidden="true">›</span>`;

/** Tutti i numeri del patrimonio di oggi. */
export function patrimonioNumbers(data = ctx.store.data, now = new Date()) {
  const fin = computeFinancials(data, now);
  const liq = anchorLiquidity(data);
  const ledger = savingsLedger(liq, data.cycleSnapshots, data.savingsMoves);
  const total = totalLiquidity(ledger, fin, liq, data.goals);
  const nw = netWorth({ liquidity: total, ledger, goals: data.goals, accounts: data.accounts });
  return { fin, ledger, total, nw };
}

/**
 * Colori delle classi. Con i toni della tinta: quattro gradi della tinta che si leggono in chiaro e in scuro
 * (pieno, verso l'inchiostro, velato, verso il grigio). Con i Classici: i primi toni della palette. Debiti in grigio.
 */
function classColors() {
  if (document.documentElement.dataset.palette !== "gioielli") {
    return {
      liq: "var(--acc)", inv: "color-mix(in srgb, var(--acc) 48%, var(--ink))",
      prot: "color-mix(in srgb, var(--acc) 42%, transparent)", altro: "color-mix(in srgb, var(--acc) 30%, var(--ink3))", debt: "var(--ink3)"
    };
  }
  const t = paletteTones();
  return { liq: t[0], prot: t[1], inv: t[2], altro: t[3], debt: "var(--ink3)" };
}

/** Barra a capsule per classe (solo attività). */
export function classBar(nw) {
  const col = classColors();
  const parts = nw.classes.filter((c) => c.key !== "debt" && c.cents > 0);
  return parts.map((c) => `<i style="flex-grow:${(c.cents / Math.max(1, nw.assetsCents)).toFixed(4)};--c:${col[c.key]}"></i>`).join("");
}

export function renderPatrimonio() {
  const { nw } = patrimonioNumbers();
  const col = classColors();
  const sum = $("#pt-summary");
  if (!nw.known) {
    sum.innerHTML = `<p class="eyebrow" id="pt-title">Patrimonio netto</p>`
      + `<p class="pt-empty">Scrivi una volta quanto hai sul conto: da lì APEX stima conto e Cassa risparmi a ogni stipendio. Poi aggiungi, se vuoi, conto titoli, crypto, buoni o debiti.</p>`
      + `<button type="button" class="btn btn-primary btn-block" data-pt-liq>Scrivi quanto hai sul conto</button>`;
  } else {
    const label = nw.classes.filter((c) => c.key !== "debt" && c.cents > 0).map((c) => `${c.label} ${pct(c.cents / Math.max(1, nw.assetsCents))}`).join(", ");
    sum.innerHTML = `<p class="eyebrow" id="pt-title">Patrimonio netto</p>`
      + `<p class="pt-big money">${whole(nw.netCents)}</p>`
      + `<p class="pt-sub money">${nw.debtCents ? `${whole(nw.assetsCents)} di attività, ${whole(nw.debtCents)} di debiti` : "stima di oggi, tra conto, fondi e investimenti"}</p>`
      + `<div class="pt-bar" role="img" aria-label="${escapeHtml(label)}">${classBar(nw)}</div>`;
  }

  /* classi: una riga ciascuna, si apre per vedere le voci (progressive disclosure) */
  const shown = nw.classes.filter((c) => c.items.length);
  $("#pt-classes").innerHTML = shown.length ? `<div class="glass card pt-list">${shown.map((c) => {
    const share = c.key === "debt" ? "" : `<small>${pct(c.cents / Math.max(1, nw.assetsCents))}</small>`;
    const items = c.items.map((i) => {
      const go = i.ref.startsWith("acc:") ? `data-acc="${escapeHtml(i.ref.slice(4))}"` : i.ref.startsWith("goal:") ? `data-goal="${escapeHtml(i.ref.slice(5))}"` : `data-sub="${i.ref === "investiti" ? "sub-cassa" : "sub-liquidita"}"`;
      const when = i.date ? ` · aggiornato il ${shortDate(parseLocalDateString(i.date))}` : "";
      return `<li><button type="button" class="pt-item" ${go}><span class="pt-item-t"><b>${escapeHtml(i.label)}</b><small>${escapeHtml(i.sub)}${when}</small></span><span class="money">${c.key === "debt" ? "−" : ""}${whole(i.cents)}</span>${CHEV}</button></li>`;
    }).join("");
    return `<details class="pt-cls" data-k="${c.key}"><summary><span class="pt-dot" style="--c:${col[c.key]}" aria-hidden="true"></span>`
      + `<span class="pt-cls-t"><b>${c.label}</b><small>${c.sub}</small></span><span class="pt-cls-v"><b class="money">${c.key === "debt" ? "−" : ""}${whole(c.cents)}</b>${share}</span></summary>`
      + `<ul class="pt-items">${items}</ul></details>`;
  }).join("")}</div>` : "";

  renderLiquidita();
  renderCassa();
}

/* ================= PIANO: DOVE VA IL RISPARMIO ================= */
export function renderPlanFlow() {
  const data = ctx.store.data;
  const now = new Date();
  const fin = computeFinancials(data, now);
  const fc = computeForecast(fin, forecastHistory(data, fin.cycle), now);
  const flow = savingsFlow(fin, data.goals, fc.projectedRemainder);
  const body = $("#plan-flow-body");
  if (!flow.rows.length) {
    body.innerHTML = `<p class="pt-empty">Imposta un risparmio mensile o un obiettivo: qui vedi dove finiranno i soldi in Patrimonio.</p>`;
    return;
  }
  const where = { obiettivo: "Obiettivi", investimento: "Investimenti", cassa: "Cassa risparmi" };
  body.innerHTML = `<p class="pt-flow-total"><b class="money">${whole(flow.totalCents)}</b><small>in Patrimonio da questo ciclo</small></p>`
    + `<ul class="pt-flow">${flow.rows.map((r) => `<li><span><b>${escapeHtml(r.label)}</b><small>${escapeHtml(r.when)}</small></span><span class="pt-to">→ ${where[r.kind] || "Obiettivi"}</span><b class="money">${whole(r.cents)}</b></li>`).join("")}</ul>`
    + (fc.projectedRemainder < 0 ? `<p class="ef-foot">Al ritmo di oggi il ciclo chiude in rosso di <span class="money">${whole(-fc.projectedRemainder)}</span>: verrebbero presi dalla Cassa.</p>` : "")
    + `<p class="ef-foot">Nella Cassa restano liquidi: in Patrimonio decidi tu se investirne una parte o metterli in un obiettivo.</p>`;
}

/* ================= FOGLIO: SPOSTA SOLDI ================= */
let endpoints = [];
const fillSelect = (sel, list, value) => {
  sel.innerHTML = list.map((e) => `<option value="${escapeHtml(e.ref)}">${escapeHtml(e.label)}${e.cents !== undefined ? ` · ${whole(e.cents)}` : ""}</option>`).join("");
  if (value && list.some((e) => e.ref === value)) sel.value = value;
};

export function openMove({ to = "", newFund = false } = {}) {
  const { total } = patrimonioNumbers();
  endpoints = moveEndpoints(total, ctx.store.data.goals);
  if (!endpoints.length) { openLiquidity(); return; }
  const from = endpoints.find((e) => e.cents > 0 && e.ref !== to) || endpoints[0];
  fillSelect($("#mv-from"), endpoints, from.ref);
  fillSelect($("#mv-to"), [...endpoints.map(({ ref, label }) => ({ ref, label })), { ref: "new", label: "Nuovo fondo…" }], newFund ? "new" : to || endpoints.find((e) => e.ref !== from.ref)?.ref || "new");
  $("#mv-amount").value = "";
  $("#mv-new-name").value = "";
  $("#mv-new-target").value = "";
  $$fields().forEach((f) => f.classList.remove("is-error"));
  syncMove();
  openSheet($("#modal-move"));
}
const $$fields = () => [...document.querySelectorAll("#form-move .field")];

function readMove() {
  const raw = $("#mv-amount").value.trim();
  const amount = raw ? parseAmountInput(raw) : { cents: 0, error: null };
  const from = $("#mv-from").value, to = $("#mv-to").value;
  return { from, to, amount };
}

function syncMove() {
  const { from, to, amount } = readMove();
  $("#mv-new").classList.toggle("hidden", to !== "new");
  const src = endpoints.find((e) => e.ref === from);
  const hint = $("#mv-hint");
  if (amount.error) { hint.textContent = amount.error; return; }
  if (from === to) { hint.textContent = "Scegli due posti diversi"; return; }
  if (!amount.cents) { hint.textContent = src ? `Disponibile in ${src.label}: ${formatValuta(src.cents)}` : ""; return; }
  const err = to === "new" ? checkMove([...endpoints, { ref: "new", label: "", cents: 0 }], from, "new", amount.cents) : checkMove(endpoints, from, to, amount.cents);
  hint.textContent = err || `Dopo: ${src.label} ${formatValuta(src.cents - amount.cents)}. Il patrimonio non cambia.`;
}

function saveMove(e) {
  e.preventDefault();
  const { store, actions } = ctx;
  let { from, to, amount } = readMove();
  const amountField = $("#mv-amount").parentElement;
  let err = amount.error || (!amount.cents ? "Scrivi un importo" : null);
  let created = null;
  if (!err && to === "new") {
    const name = $("#mv-new-name").value.trim();
    const rawT = $("#mv-new-target").value.trim();
    const target = rawT ? parseAmountInput(rawT) : { cents: 0, error: null };
    $("#mv-new-name").parentElement.classList.toggle("is-error", !name);
    $("#mv-new-target").parentElement.classList.toggle("is-error", Boolean(target.error));
    if (!name || target.error) { $("#mv-hint").textContent = !name ? "Dai un nome al nuovo fondo" : target.error; return; }
    err = checkMove([...endpoints, { ref: "new", label: name, cents: 0 }], from, "new", amount.cents);
    if (!err) {
      created = { id: `goal_${Date.now()}`, name: name.slice(0, 30), kind: "obiettivo", monthlyCents: 0, currentCents: 0, targetCents: target.cents || 0, deadline: null, fromSaving: false, creditedCycle: computeFinancials(store.data, store.now()).cycle.startStr };
      store.data.goals.push(created);
      to = `goal:${created.id}`;
    }
  } else if (!err) {
    err = checkMove(endpoints, from, to, amount.cents);
  }
  amountField.classList.toggle("is-error", Boolean(err));
  if (err) { $("#mv-hint").textContent = err; return; }
  const move = store.moveSavings({ from, to, amountCents: amount.cents });
  closeAllModals();
  actions.renderAll();
  const label = (ref) => (ref === "cassa" ? "Cassa" : (store.data.goals.find((g) => `goal:${g.id}` === ref) || { name: "obiettivo" }).name);
  actions.showToast(`${formatValuta(amount.cents)} da ${label(from)} a ${label(to)}${created ? " (nuovo fondo)" : ""}`, () => {
    store.undoMove(move.id);
    if (created && !(store.data.goals.find((g) => g.id === created.id) || {}).currentCents) store.remove("goals", created.id);
    actions.renderAll();
  });
}

/* ================= FOGLIO: CONTO SCRITTO A MANO ================= */
function openAccount(acc = null) {
  $("#ac-kind").innerHTML = Object.entries(ACCOUNT_KINDS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("");
  $("#ac-id").value = acc ? acc.id : "";
  $("#ac-kind").value = acc ? acc.kind : "titoli";
  $("#ac-name").value = acc ? acc.name : "";
  $("#ac-amount").value = acc ? centsToInput(acc.cents) : "";
  $("#modal-account-title").textContent = acc ? "Modifica conto" : "Nuovo conto";
  $("#ac-delete").classList.toggle("hidden", !acc);
  document.querySelectorAll("#form-account .field").forEach((f) => f.classList.remove("is-error"));
  syncAccount();
  openSheet($("#modal-account"));
}

function syncAccount() {
  const kind = ACCOUNT_KINDS[$("#ac-kind").value];
  const debt = kind && kind.cls === "debt";
  $("#ac-amount-label").textContent = debt ? "Debito residuo (€)" : kind && kind.cls === "inv" ? "Valore di oggi (€)" : "Saldo (€)";
  $("#ac-name").placeholder = kind ? kind.label : "";
  $("#ac-hint").textContent = debt ? "Si toglie dal patrimonio. APEX non si collega a questo conto: aggiorna il debito quando cambia."
    : kind && kind.cls === "inv" ? "Scrivi il valore che vedi nell'app della banca o del broker. APEX non legge i prezzi di mercato."
    : "APEX non si collega a questo conto: aggiorna il saldo quando cambia.";
}

function saveAccount(e) {
  e.preventDefault();
  const raw = $("#ac-amount").value.trim();
  const amount = raw ? parseAmountInput(raw, { allowZero: true }) : { cents: 0, error: null };
  $("#ac-amount").parentElement.classList.toggle("is-error", Boolean(amount.error));
  if (amount.error) { $("#ac-hint").textContent = amount.error; return; }
  const kind = $("#ac-kind").value;
  const id = $("#ac-id").value || `acc_${Date.now()}`;
  const name = $("#ac-name").value.trim().slice(0, 30) || ACCOUNT_KINDS[kind].label;
  ctx.store.upsert("accounts", { id, name, kind, cents: amount.cents, date: toLocalDateString(new Date()) });
  closeAllModals();
  ctx.actions.renderAll();
  ctx.actions.showToast(`${name}: ${formatValuta(amount.cents)}`);
}

function deleteAccount() {
  const id = $("#ac-id").value;
  const acc = ctx.store.data.accounts.find((a) => a.id === id);
  if (!acc) return;
  ctx.store.remove("accounts", id);
  closeAllModals();
  ctx.actions.renderAll();
  ctx.actions.showToast(`${acc.name} eliminato`, () => { ctx.store.upsert("accounts", acc); ctx.actions.renderAll(); });
}

export function initPatrimonio() {
  $("#btn-pt-move").addEventListener("click", () => openMove());
  $("#btn-pt-account").addEventListener("click", () => openAccount());
  $("#view-patrimonio").addEventListener("click", (e) => {
    if (e.target.closest("[data-pt-liq]")) { openLiquidity(); return; }
    const acc = e.target.closest("[data-acc]");
    if (acc) { openAccount(ctx.store.data.accounts.find((a) => a.id === acc.dataset.acc)); return; }
    const goal = e.target.closest("[data-goal]");
    if (goal) {
      const g = ctx.store.data.goals.find((x) => x.id === goal.dataset.goal);
      if (g && g.kind !== "investimento") openMove({ to: `goal:${g.id}` });
      else if (g) ctx.actions.openGoalModal(g);
      return;
    }
    const sub = e.target.closest("[data-sub]");
    if (sub) $(`#${sub.dataset.sub}`).scrollIntoView({ block: "start", behavior: "smooth" });
  });
  ["#mv-from", "#mv-to", "#mv-amount"].forEach((s) => $(s).addEventListener("input", syncMove));
  ["#mv-from", "#mv-to"].forEach((s) => $(s).addEventListener("change", syncMove));
  $("#form-move").addEventListener("submit", saveMove);
  $("#ac-kind").addEventListener("change", syncAccount);
  $("#form-account").addEventListener("submit", saveAccount);
  $("#ac-delete").addEventListener("click", deleteAccount);
  $("#btn-flow-pt").addEventListener("click", () => ctx.actions.switchTab("patrimonio"));
  ctx.actions.openMove = openMove;
}
