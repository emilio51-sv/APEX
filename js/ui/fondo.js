/**
 * Piano: "Cassa risparmi" e "Fondo di emergenza".
 * La Cassa riceve i risparmi di ogni ciclo chiuso; ogni mese la persona li divide fra fondo,
 * liquidi e investimento (da sola, con la proposta di base o con l'assistente) e può pagare
 * dai risparmi una spesa grossa. I numeri vengono da `core/cassa.js` e `core/kpi.js`: qui non si calcola.
 */
import { anchorLiquidity, totalLiquidity } from "../core/liquidita.js";
import { $, shortDate, escapeHtml } from "./dom.js";
import { ctx } from "./context.js";
import { STATE_ICONS } from "./icons.js";
import { openSheet, closeAllModals } from "./sheets.js";
import { formatValuta, centsToInput } from "../core/money.js";
import { addMonthsClamped, parseLocalDateString, toLocalDateString } from "../core/dates.js";
import { computeFinancials } from "../core/budget.js";
import { parseAmountInput } from "../data/validate.js";
import { monthlyLivingCostCents, emergencyFund, estimateLiquidity, monthlyGrowthCents, monthsToTarget, EMERGENCY_MIN_MONTHS } from "../core/kpi.js";
import { savingsLedger, baseProposal, spendFromFund } from "../core/cassa.js";
import { cycleMonthLabel } from "../core/assistant.js";
import { readAiAccess } from "../data/assistant-access.js";
import { openLiquidity } from "./kpi.js";

const whole = (c) => formatValuta(Math.round(c / 100) * 100).replace(/,\d+/, "");
const num = (m) => (m < 10 ? Math.round(m * 10) / 10 : Math.round(m)).toLocaleString("it-IT");
const monthWord = (n) => (n === 1 ? "mese" : "mesi");
const monthYear = (d) => d.toLocaleDateString("it-IT", { month: "long", year: "numeric" });
const monthsOf = (list) => {
  const names = list.map((p) => cycleMonthLabel(p.startDate));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}` : names[0] || "";
};
const cents = (raw) => (raw.trim() ? parseAmountInput(raw.trim(), { allowZero: true }) : { cents: 0, error: null });

/** Tutti i numeri di Cassa e fondo per i dati attuali; null se mancano i soldi sul conto. */
function numbers() {
  const { data } = ctx.store;
  const fin = computeFinancials(data, new Date());
  const liq = estimateLiquidity(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves);
  if (!liq) return null;
  const living = monthlyLivingCostCents(data.cycleSnapshots, fin);
  const target = data.settings.emergencyMonths || EMERGENCY_MIN_MONTHS;
  const anchor = anchorLiquidity(data);
  const raw = savingsLedger(anchor, data.cycleSnapshots, data.savingsMoves, living.cents, target);
  /* valori di adesso: se il mese in corso è andato oltre le entrate, Cassa e fondo coprono subito il buco */
  const t = totalLiquidity(raw, fin, anchor, data.goals);
  const fundNow = t.parts[0].cents;
  const cassaNow = t.parts[1].cents;
  const ledger = {
    ...raw, fundCents: fundNow, cassaCents: cassaNow, contoCents: t.totalCents, cover: t.cover,
    missingCents: Math.max(0, raw.targetCents - fundNow), full: raw.targetCents > 0 && fundNow >= raw.targetCents,
    pendingCents: Math.min(raw.pendingCents, Math.max(0, cassaNow))
  };
  const fund = living.cents > 0 ? emergencyFund(ledger.fundCents, living.cents, target) : null;
  const growth = monthlyGrowthCents(data.cycleSnapshots, fin.monthlySavingCents);
  return { fin, liq, living, ledger, fund, growth, target };
}

/* ================= CASSA RISPARMI ================= */
function historyRow(h) {
  const d = shortDate(parseLocalDateString(h.date));
  const undo = h.id ? `<button type="button" class="cs-undo" data-undo="${escapeHtml(h.id)}" aria-label="Annulla questo movimento">Annulla</button>` : "";
  if (h.kind === "entrata") return `<li><span>Risparmi di ${cycleMonthLabel(h.startDate)}<small>${d} · risparmio mensile e avanzo</small></span><b class="money pos">+${whole(h.cassaCents)}</b></li>`;
  if (h.kind === "rosso") return `<li><span>Ciclo di ${cycleMonthLabel(h.startDate)} in rosso<small>${d}${h.fundCents ? ` · ${whole(-h.fundCents)} presi dal fondo` : ""}</small></span><b class="money">−${whole(-(h.cassaCents + h.fundCents))}</b></li>`;
  if (h.kind === "destina") {
    const parts = [h.fundCents ? `${whole(h.fundCents)} al fondo` : "", h.investCents ? `${whole(h.investCents)} investiti` : ""].filter(Boolean);
    return `<li><span>Risparmi divisi<small>${d} · ${parts.join(", ") || "tenuti tutti liquidi"}</small>${undo}</span><b class="money">${h.cassaCents ? `−${whole(-h.cassaCents)}` : "="}</b></li>`;
  }
  if (h.kind === "sposta") {
    const name = (ref) => (ref === "cassa" ? "Cassa" : ref === "fondo" ? "fondo" : escapeHtml((ctx.store.data.goals.find((g) => `goal:${g.id}` === ref) || { name: "obiettivo" }).name));
    const delta = h.cassaCents || h.fundCents;
    return `<li><span>Spostati da ${name(h.from)} a ${name(h.to)}<small>${d}</small>${undo}</span><b class="money">${delta > 0 ? "+" : delta < 0 ? "−" : ""}${whole(Math.abs(delta))}</b></li>`;
  }
  const total = -(h.cassaCents + h.fundCents);
  return `<li><span>${escapeHtml(h.note || "Spesa dai risparmi")}<small>${d}${h.fundCents ? ` · ${whole(-h.fundCents)} dal fondo` : ""}</small>${undo}</span><b class="money">−${whole(total)}</b></li>`;
}

export function renderCassa() {
  const body = $("#cassa-body");
  const n = numbers();
  /* senza soldi sul conto la richiesta sta solo nella card della liquidità, qui sopra */
  $("#sub-cassa").classList.toggle("hidden", !n);
  if (!n) { body.innerHTML = ""; return; }
  const { ledger, fin } = n;
  const ai = Boolean(readAiAccess());
  let due = "";
  if (ledger.pendingCents > 0) {
    const p = baseProposal(ledger, ledger.pendingCents);
    due = `<div class="cs-due">
      <p class="cs-due-h"><b class="money">${whole(ledger.pendingCents)}</b> da dividere<small>risparmi di ${monthsOf(ledger.pending)}</small></p>
      <dl class="cs-plan" aria-label="Proposta di base">
        ${p.fundCents ? `<div><dt>Al fondo di emergenza</dt><dd class="money">${whole(p.fundCents)}</dd></div>` : ""}
        <div><dt>Resta liquido nella Cassa</dt><dd class="money">${whole(p.keepCents)}</dd></div>
      </dl>
      <p class="cs-why">${p.fundCents ? "Proposta di base: prima si completa il fondo, il resto resta liquido." : "Il fondo è pieno: puoi tenerli liquidi o investirne una parte."}${ai ? " Per una divisione che consideri anche l'investimento, chiedi all'assistente." : ""}</p>
      <div class="cs-actions">
        ${ai ? `<button type="button" class="btn btn-soft" data-cs-ai>✦ Chiedi all'assistente</button>` : ""}
        <button type="button" class="btn btn-primary" data-cs-split>Dividi</button>
      </div>
    </div>`;
  } else {
    due = `<p class="cs-next">Niente di nuovo da dividere. I prossimi risparmi entrano alla chiusura del ciclo, verso il <b>${shortDate(parseLocalDateString(fin.cycle.endStr))}</b>.</p>`;
  }
  const rows = ledger.history.slice(-4).reverse().map(historyRow).join("");
  /* il saldo della Cassa in testa, come i mesi del fondo: la card dice subito quanto c'è */
  const bal = `<div class="ef-head"><p class="ef-big"><span class="money">${whole(ledger.cassaCents)}</span><small>liquidi nella Cassa</small></p></div>`;
  body.innerHTML = `
    ${bal}
    ${due}
    <button type="button" class="btn btn-block cs-spend" data-cs-spend>Spesa dai risparmi</button>
    ${rows ? `<h3 class="cs-h">Ultimi movimenti della Cassa</h3><ul class="cs-list">${rows}</ul>` : ""}
    ${ledger.investedCents ? `<p class="ef-foot">Investiti dalla Cassa finora: <span class="money">${whole(ledger.investedCents)}</span>.</p>` : ""}`;
}

/* ================= FONDO DI EMERGENZA ================= */
function bar(fund) {
  const segs = Array.from({ length: fund.targetMonths }, (_, i) => Math.max(0, Math.min(1, fund.months - i)));
  const label = `${num(fund.months)} ${monthWord(fund.months)} coperti su ${fund.targetMonths}`;
  return `<div class="ef-bar" role="img" aria-label="${label}">${segs.map((p) => `<i style="--p:${p.toFixed(3)}"></i>`).join("")}</div>`
    + `<div class="ef-scale" aria-hidden="true">${segs.map((_, i) => `<span>${i + 1 === segs.length ? `${i + 1} mesi` : i + 1}</span>`).join("")}</div>`;
}

function stateChip(fund) {
  if (fund.reached) return `<span class="state" data-s="ok">${STATE_ICONS.ok}Pieno</span>`;
  if (fund.status === "low") return `<span class="state" data-s="warn">${STATE_ICONS.warn}Sotto i ${EMERGENCY_MIN_MONTHS} mesi</span>`;
  return `<span class="state" data-s="ok">${STATE_ICONS.ok}Minimo raggiunto</span>`;
}

function pathLine({ fund, growth, ledger }) {
  const line = (s, html) => `<p class="goal-plan ef-path" data-s="${s}">${STATE_ICONS[s]}<span>${html}</span></p>`;
  if (fund.reached) return line("ok", "Il fondo è pieno: i risparmi di ogni mese puoi tenerli liquidi o investirli. Usalo solo per le vere emergenze.");
  if (ledger.pendingCents >= ledger.missingCents) return line("ok", `Nella Cassa ci sono già <b class="money">${whole(ledger.pendingCents)}</b> da dividere: bastano per riempirlo.`);
  const k = monthsToTarget(ledger.missingCents - ledger.pendingCents, growth.cents);
  if (k === null) return line("warn", "Negli ultimi cicli non è rimasto niente da risparmiare: con un risparmio mensile il fondo cresce a ogni stipendio.");
  return line("ok", `Se ogni mese metti qui i <b class="money">${whole(growth.cents)}</b> che risparmi, lo riempi verso <b>${monthYear(addMonthsClamped(new Date(), k))}</b>.`);
}

export function renderFondo() {
  const body = $("#ef-body");
  const n = numbers();
  $("#btn-open-fondo").classList.toggle("hidden", !n || !n.fund);
  $("#sub-fondo").classList.toggle("hidden", !n);
  if (!n) { body.innerHTML = ""; return; }
  const { fund, ledger, living, fin } = n;
  if (!fund) {
    body.innerHTML = `<p class="ef-empty">Registra lo stipendio e le spese fisse per sapere quanti mesi copre.</p>`;
    return;
  }
  const variable = living.cents - (fin.monthlyFixedCents || 0);
  const avg = living.fromCycles ? `media ${living.fromCycles === 1 ? "dell'ultimo mese" : `degli ultimi ${living.fromCycles} mesi`}` : "budget di questo ciclo";
  body.innerHTML = `
    <div class="ef-head">
      <p class="ef-big"><span>${num(fund.months)}</span><small>${monthWord(fund.months)} di spese nel fondo</small></p>
      ${stateChip(fund)}
    </div>
    ${bar(fund)}
    <dl class="ef-rows">
      <div><dt>Obiettivo<small>${fund.targetMonths} mesi di spese</small></dt><dd class="money">${whole(ledger.targetCents)}</dd></div>
      ${fund.reached ? "" : `<div class="ef-miss"><dt>Manca</dt><dd class="money">${whole(ledger.missingCents)}</dd></div>`}
    </dl>
    ${ledger.cover.fromFundCents ? `<p class="goal-plan ef-path" data-s="warn">${STATE_ICONS.warn}<span>Questo mese le spese hanno superato tutte le entrate: <b class="money">${whole(ledger.cover.fromFundCents)}</b> sono presi dal fondo. Tornano solo se dividi nel fondo i prossimi risparmi.</span></p>` : ""}
    ${pathLine(n)}
    <p class="ef-foot">Un mese tipo costa <b class="money">${whole(living.cents)}</b>: ${whole(fin.monthlyFixedCents || 0)} di spese fisse e ${whole(Math.max(0, variable))} di variabili (${avg}). Il fondo si riempie con i risparmi che dividi dalla Cassa.</p>`;
}

/* ================= FOGLIO: DIVIDI I RISPARMI ================= */
let split = null; /* { amountCents, cycles, voci } */

/** Apre il foglio con una proposta: quella di base o quella dell'assistente (`fundCents`, `investCents`, `amountCents`, `voci`). */
export function openDestina(prop = {}) {
  const n = numbers();
  if (!n) { openLiquidity(); return; }
  const { ledger } = n;
  const amountCents = Math.min(prop.amountCents || ledger.pendingCents || ledger.cassaCents, ledger.cassaCents);
  /* i cicli da segnare come decisi: quelli in attesa, se la somma li copre */
  const cycles = amountCents + 100 >= ledger.pendingCents ? ledger.pending.map((p) => p.startDate) : [];
  split = { amountCents, cycles, voci: prop.voci || null };
  const base = prop.fundCents === undefined ? baseProposal(ledger, amountCents) : prop;
  $("#ds-amount").textContent = whole(amountCents);
  $("#ds-origin").textContent = ledger.pendingCents && cycles.length ? `risparmi di ${monthsOf(ledger.pending)}` : "dalla Cassa risparmi";
  $("#ds-fund").value = base.fundCents ? centsToInput(base.fundCents) : "";
  $("#ds-invest").value = base.investCents ? centsToInput(base.investCents) : "";
  const ai = $("#ds-ai");
  ai.classList.toggle("hidden", !prop.voci);
  if (prop.voci) {
    ai.innerHTML = `<p class="ds-ai-h">Proposta dell'assistente</p>` + prop.voci.map((v) => `<div><span>${escapeHtml(v.nome)}<small>${{ fondo: "al fondo", investimento: "da investire", liquido: "resta liquido" }[v.tipo] || "resta liquido"}</small></span><b class="money">${whole(v.euro * 100)}</b></div>`).join("");
  }
  destinaHint();
  openSheet($("#modal-destina"));
}

function destinaHint() {
  const f = cents($("#ds-fund").value);
  const i = cents($("#ds-invest").value);
  const n = numbers();
  const hint = $("#ds-hint");
  $("#ds-fund").parentElement.classList.toggle("is-error", Boolean(f.error));
  $("#ds-invest").parentElement.classList.toggle("is-error", Boolean(i.error));
  if (f.error || i.error || !n || !split) { hint.textContent = f.error || i.error || ""; $("#ds-save").disabled = true; return false; }
  const keep = split.amountCents - f.cents - i.cents;
  if (keep < 0) { hint.textContent = `Hai diviso ${whole(-keep)} in più dei ${whole(split.amountCents)} disponibili.`; $("#ds-save").disabled = true; return false; }
  const over = f.cents > n.ledger.missingCents ? ` Al fondo ne mancano solo ${whole(n.ledger.missingCents)}.` : "";
  hint.textContent = `Resta liquido nella Cassa: ${whole(keep)}.${over}`;
  $("#ds-save").disabled = false;
  return true;
}

function saveDestina(e) {
  e.preventDefault();
  if (!destinaHint()) return;
  const f = cents($("#ds-fund").value).cents;
  const i = cents($("#ds-invest").value).cents;
  const { store, actions } = ctx;
  const move = { id: `sv_${Date.now()}`, kind: "destina", date: toLocalDateString(new Date()), at: Date.now(), fundCents: f, investCents: i, cycles: split.cycles };
  if (split.voci) move.voci = split.voci.map((v) => ({ nome: v.nome, euro: v.euro, tipo: v.tipo }));
  store.data.savingsMoves.push(move);
  store.save();
  closeAllModals();
  actions.renderAll();
  actions.showToast(`Risparmi divisi: ${whole(f)} al fondo, ${whole(i)} investiti`, () => undoMove(move.id));
}

/* ================= FOGLIO: SPESA DAI RISPARMI ================= */
function openSpesa() {
  if (!numbers()) { openLiquidity(); return; }
  $("#sc-amount").value = "";
  $("#sc-note").value = "";
  $("#sc-date").value = toLocalDateString(new Date());
  $("#sc-fund-ok").checked = false;
  spesaHint();
  openSheet($("#modal-spesa-cassa"));
  setTimeout(() => $("#sc-amount").focus(), 140);
}

function spesaHint() {
  const n = numbers();
  const raw = $("#sc-amount").value.trim();
  const a = raw ? parseAmountInput(raw) : { cents: 0, error: null };
  const hint = $("#sc-hint");
  const row = $("#sc-fund-row");
  $("#sc-amount").parentElement.classList.toggle("is-error", Boolean(a.error));
  row.classList.add("hidden");
  if (!n || a.error || !a.cents) {
    hint.textContent = a.error || (n ? `Nella Cassa ci sono ${whole(n.ledger.cassaCents)}.` : "");
    $("#sc-save").disabled = true;
    return null;
  }
  const { ledger } = n;
  const saved = Math.max(0, ledger.fundCents) + Math.max(0, ledger.cassaCents);
  if (a.cents > saved) { hint.textContent = `Fra Cassa e fondo ci sono circa ${whole(saved)}: non bastano.`; $("#sc-save").disabled = true; return null; }
  const fromFund = spendFromFund(ledger, a.cents);
  if (!fromFund) {
    hint.textContent = `Esce dalla Cassa: restano ${whole(ledger.cassaCents - a.cents)}. La quota di ogni giorno non cambia.`;
    $("#sc-save").disabled = false;
    return { amountCents: a.cents, fromFundCents: 0 };
  }
  hint.textContent = `Nella Cassa ci sono solo ${whole(ledger.cassaCents)}: ne mancano ${whole(fromFund)}.`;
  $("#sc-fund-text").textContent = `Prendi ${whole(fromFund)} dal fondo di emergenza (nel fondo resterebbero ${whole(ledger.fundCents - fromFund)})`;
  row.classList.remove("hidden");
  $("#sc-save").disabled = !$("#sc-fund-ok").checked;
  return { amountCents: a.cents, fromFundCents: fromFund };
}

function saveSpesa(e) {
  e.preventDefault();
  const r = spesaHint();
  if (!r || (r.fromFundCents && !$("#sc-fund-ok").checked)) return;
  const { store, actions } = ctx;
  const date = $("#sc-date").value || toLocalDateString(new Date());
  const move = { id: `sv_${Date.now()}`, kind: "spesa", date, at: Date.now(), amountCents: r.amountCents, fromFundCents: r.fromFundCents, note: $("#sc-note").value.trim().slice(0, 40) || "Spesa dai risparmi" };
  store.data.savingsMoves.push(move);
  store.save();
  closeAllModals();
  actions.renderAll();
  actions.showToast(`${move.note}: ${whole(r.amountCents)} dai risparmi`, () => undoMove(move.id));
}

function undoMove(id) {
  if (!ctx.store.undoMove(id)) ctx.store.remove("savingsMoves", id);
  ctx.actions.renderAll();
}

/* ================= FOGLIO: OBIETTIVO IN MESI ================= */
function fondoHint() {
  const n = numbers();
  const sel = Number(document.querySelector('input[name="ef-months"]:checked')?.value || 3);
  if (!n || !n.fund) { $("#ef-hint").textContent = ""; return; }
  const target = sel * n.living.cents;
  $("#ef-hint").textContent = n.ledger.fundCents >= target
    ? `${sel} mesi di spese sono ${whole(target)}: li hai già nel fondo.`
    : `${sel} mesi di spese sono ${whole(target)}: nel fondo ne mancano ${whole(target - n.ledger.fundCents)}.`;
}

function openFondo() {
  const cur = ctx.store.data.settings.emergencyMonths || EMERGENCY_MIN_MONTHS;
  const input = document.querySelector(`input[name="ef-months"][value="${cur}"]`);
  if (input) input.checked = true;
  fondoHint();
  openSheet($("#modal-fondo"));
}

function saveFondo(e) {
  e.preventDefault();
  const months = Number(document.querySelector('input[name="ef-months"]:checked')?.value || EMERGENCY_MIN_MONTHS);
  ctx.store.setSetting("emergencyMonths", months);
  closeAllModals();
  ctx.actions.renderAll();
  ctx.actions.showToast(`Obiettivo del fondo: ${months} mesi di spese`);
}

/** Porta a Cassa e fondo, in Patrimonio. */
export function goToFondo() {
  ctx.actions.switchTab("patrimonio");
  setTimeout(() => $("#sub-cassa").scrollIntoView({ block: "start", behavior: "smooth" }), 60);
}

/** Domanda all'assistente sui risparmi da dividere. */
function askAi() {
  const n = numbers();
  if (!n || !ctx.actions.askAssistant) return;
  const { ledger } = n;
  ctx.actions.askAssistant(`Come divido i ${whole(ledger.pendingCents)} di risparmi di ${monthsOf(ledger.pending)} fra fondo di emergenza, liquidi e investimento?`);
}

export function initFondo() {
  ctx.actions.openDestina = openDestina;
  $("#btn-open-fondo").addEventListener("click", openFondo);
  $("#form-fondo").addEventListener("submit", saveFondo);
  document.querySelectorAll('input[name="ef-months"]').forEach((r) => r.addEventListener("change", fondoHint));
  $("#form-destina").addEventListener("submit", saveDestina);
  ["#ds-fund", "#ds-invest"].forEach((s) => $(s).addEventListener("input", destinaHint));
  $("#form-spesa-cassa").addEventListener("submit", saveSpesa);
  $("#sc-amount").addEventListener("input", spesaHint);
  $("#sc-fund-ok").addEventListener("change", spesaHint);
  const click = (e) => {
    if (e.target.closest("[data-ef-liq]")) openLiquidity();
    else if (e.target.closest("[data-cs-split]")) openDestina();
    else if (e.target.closest("[data-cs-ai]")) askAi();
    else if (e.target.closest("[data-cs-spend]")) openSpesa();
    else if (e.target.closest("[data-undo]")) {
      undoMove(e.target.closest("[data-undo]").dataset.undo);
      ctx.actions.showToast("Movimento della Cassa annullato");
    }
  };
  $("#sub-fondo").addEventListener("click", click);
  $("#sub-cassa").addEventListener("click", click);
}
