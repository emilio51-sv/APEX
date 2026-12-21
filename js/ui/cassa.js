/**
 * Patrimonio: "Cassa risparmi". Riceve i risparmi di ogni ciclo chiuso; ogni mese la persona decide
 * quanto investirne (da sola o con l'assistente) e il resto resta liquido nella Cassa, pronto per spese
 * grosse o imprevisti. Si può pagare dai risparmi una spesa grossa e spostare soldi verso un obiettivo.
 * Dalla v23 non c'è più un fondo di emergenza a parte: è confluito qui.
 * I numeri vengono da `core/cassa.js` e `core/liquidita.js`: qui non si calcola.
 */
import { anchorLiquidity, totalLiquidity } from "../core/liquidita.js";
import { $, shortDate, escapeHtml } from "./dom.js";
import { ctx } from "./context.js";
import { openSheet, closeAllModals } from "./sheets.js";
import { formatValuta, centsToInput } from "../core/money.js";
import { parseLocalDateString, toLocalDateString } from "../core/dates.js";
import { computeFinancials } from "../core/budget.js";
import { parseAmountInput } from "../data/validate.js";
import { savingsLedger } from "../core/cassa.js";
import { cycleMonthLabel } from "../core/assistant.js";
import { readAiAccess } from "../data/assistant-access.js";
import { openLiquidity } from "./kpi.js";

const whole = (c) => formatValuta(Math.round(c / 100) * 100).replace(/,\d+/, "");
const monthsOf = (list) => {
  const names = list.map((p) => cycleMonthLabel(p.startDate));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}` : names[0] || "";
};
const cents = (raw) => (raw.trim() ? parseAmountInput(raw.trim(), { allowZero: true }) : { cents: 0, error: null });

/** I numeri della Cassa per i dati attuali; null se mancano i soldi sul conto. */
function numbers() {
  const { data } = ctx.store;
  const anchor = anchorLiquidity(data);
  const raw = savingsLedger(anchor, data.cycleSnapshots, data.savingsMoves);
  if (!raw) return null;
  const fin = computeFinancials(data, new Date());
  /* valori di adesso: se il mese in corso è andato oltre le entrate, la Cassa copre subito il buco */
  const t = totalLiquidity(raw, fin, anchor, data.goals);
  const cassaNow = t.parts.find((p) => p.key === "cassa").cents;
  const ledger = { ...raw, cassaCents: cassaNow, cover: t.cover, pendingCents: Math.min(raw.pendingCents, Math.max(0, cassaNow)) };
  return { fin, ledger };
}

const goalName = (ref) => (ref === "cassa" ? "Cassa" : escapeHtml((ctx.store.data.goals.find((g) => `goal:${g.id}` === ref) || { name: "obiettivo" }).name));

function historyRow(h) {
  const d = shortDate(parseLocalDateString(h.date));
  const undo = h.id ? `<button type="button" class="cs-undo" data-undo="${escapeHtml(h.id)}" aria-label="Annulla questo movimento">Annulla</button>` : "";
  if (h.kind === "entrata") return `<li><span>Risparmi di ${cycleMonthLabel(h.startDate)}<small>${d} · risparmio mensile e avanzo</small></span><b class="money pos">+${whole(h.cassaCents)}</b></li>`;
  if (h.kind === "rosso") return `<li><span>Ciclo di ${cycleMonthLabel(h.startDate)} in rosso<small>${d}</small></span><b class="money">−${whole(-h.cassaCents)}</b></li>`;
  if (h.kind === "destina") {
    return `<li><span>Risparmi decisi<small>${d} · ${h.investCents ? `${whole(h.investCents)} investiti` : "tenuti tutti liquidi"}</small>${undo}</span><b class="money">${h.cassaCents ? `−${whole(-h.cassaCents)}` : "="}</b></li>`;
  }
  if (h.kind === "sposta") {
    const delta = h.cassaCents;
    return `<li><span>Spostati da ${goalName(h.from)} a ${goalName(h.to)}<small>${d}</small>${undo}</span><b class="money">${delta > 0 ? "+" : delta < 0 ? "−" : ""}${whole(Math.abs(delta))}</b></li>`;
  }
  return `<li><span>${escapeHtml(h.note || "Spesa dai risparmi")}<small>${d}</small>${undo}</span><b class="money">−${whole(-h.cassaCents)}</b></li>`;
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
    due = `<div class="cs-due">
      <p class="cs-due-h"><b class="money">${whole(ledger.pendingCents)}</b> nuovi risparmi<small>di ${monthsOf(ledger.pending)}, già nella Cassa</small></p>
      <p class="cs-why">Restano liquidi nella Cassa finché non decidi di investirne una parte o di metterli in un obiettivo.${ai ? " Per un consiglio, chiedi all'assistente." : ""}</p>
      <div class="cs-actions">
        ${ai ? `<button type="button" class="btn btn-soft" data-cs-ai>✦ Chiedi all'assistente</button>` : ""}
        <button type="button" class="btn btn-primary" data-cs-split>Decidi</button>
      </div>
    </div>`;
  } else {
    due = `<p class="cs-next">Niente di nuovo da decidere. I prossimi risparmi entrano alla chiusura del ciclo, verso il <b>${shortDate(parseLocalDateString(fin.cycle.endStr))}</b>.</p>`;
  }
  const rows = ledger.history.slice(-4).reverse().map(historyRow).join("");
  const bal = `<div class="ef-head"><p class="ef-big"><span class="money">${whole(ledger.cassaCents)}</span><small>liquidi nella Cassa</small></p></div>`;
  body.innerHTML = `
    ${bal}
    ${ledger.cover.fromCassaCents ? `<p class="ef-foot">Questo mese le spese hanno superato le entrate: <span class="money">${whole(ledger.cover.fromCassaCents)}</span> sono presi dalla Cassa.</p>` : ""}
    ${due}
    <button type="button" class="btn btn-block cs-spend" data-cs-spend>Spesa dai risparmi</button>
    ${rows ? `<h3 class="cs-h">Ultimi movimenti della Cassa</h3><ul class="cs-list">${rows}</ul>` : ""}
    ${ledger.investedCents ? `<p class="ef-foot">Investiti dalla Cassa finora: <span class="money">${whole(ledger.investedCents)}</span>.</p>` : ""}`;
}

/* ================= FOGLIO: DECIDI I RISPARMI ================= */
let split = null; /* { amountCents, cycles, voci } */

/** Apre il foglio con una proposta: vuota o quella dell'assistente (`investCents`, `amountCents`, `voci`). */
export function openDestina(prop = {}) {
  const n = numbers();
  if (!n) { openLiquidity(); return; }
  const { ledger } = n;
  const amountCents = Math.min(prop.amountCents || ledger.pendingCents || ledger.cassaCents, ledger.cassaCents);
  /* i cicli da segnare come decisi: quelli in attesa, se la somma li copre */
  const cycles = amountCents + 100 >= ledger.pendingCents ? ledger.pending.map((p) => p.startDate) : [];
  split = { amountCents, cycles, voci: prop.voci || null };
  $("#ds-amount").textContent = whole(amountCents);
  $("#ds-origin").textContent = ledger.pendingCents && cycles.length ? `risparmi di ${monthsOf(ledger.pending)}` : "dalla Cassa risparmi";
  $("#ds-invest").value = prop.investCents ? centsToInput(prop.investCents) : "";
  const ai = $("#ds-ai");
  ai.classList.toggle("hidden", !prop.voci);
  if (prop.voci) {
    ai.innerHTML = `<p class="ds-ai-h">Proposta dell'assistente</p>` + prop.voci.map((v) => `<div><span>${escapeHtml(v.nome)}<small>${v.tipo === "investimento" ? "da investire" : "resta nella Cassa"}</small></span><b class="money">${whole(v.euro * 100)}</b></div>`).join("");
  }
  destinaHint();
  openSheet($("#modal-destina"));
}

function destinaHint() {
  const i = cents($("#ds-invest").value);
  const hint = $("#ds-hint");
  $("#ds-invest").parentElement.classList.toggle("is-error", Boolean(i.error));
  if (i.error || !split) { hint.textContent = i.error || ""; $("#ds-save").disabled = true; return false; }
  const keep = split.amountCents - i.cents;
  if (keep < 0) { hint.textContent = `Hai scritto ${whole(-keep)} in più dei ${whole(split.amountCents)} disponibili.`; $("#ds-save").disabled = true; return false; }
  hint.textContent = `Resta liquido nella Cassa: ${whole(keep)}.`;
  $("#ds-save").disabled = false;
  return true;
}

function saveDestina(e) {
  e.preventDefault();
  if (!destinaHint()) return;
  const i = cents($("#ds-invest").value).cents;
  const { store, actions } = ctx;
  const move = { id: `sv_${Date.now()}`, kind: "destina", date: toLocalDateString(new Date()), at: Date.now(), fundCents: 0, investCents: i, cycles: split.cycles };
  if (split.voci) move.voci = split.voci.map((v) => ({ nome: v.nome, euro: v.euro, tipo: v.tipo }));
  store.data.savingsMoves.push(move);
  store.save();
  closeAllModals();
  actions.renderAll();
  actions.showToast(i ? `Risparmi decisi: ${whole(i)} investiti, il resto nella Cassa` : "Risparmi tenuti nella Cassa", () => undoMove(move.id));
}

/* ================= FOGLIO: SPESA DAI RISPARMI ================= */
function openSpesa() {
  if (!numbers()) { openLiquidity(); return; }
  $("#sc-amount").value = "";
  $("#sc-note").value = "";
  $("#sc-date").value = toLocalDateString(new Date());
  spesaHint();
  openSheet($("#modal-spesa-cassa"));
  setTimeout(() => $("#sc-amount").focus(), 140);
}

function spesaHint() {
  const n = numbers();
  const raw = $("#sc-amount").value.trim();
  const a = raw ? parseAmountInput(raw) : { cents: 0, error: null };
  const hint = $("#sc-hint");
  $("#sc-amount").parentElement.classList.toggle("is-error", Boolean(a.error));
  if (!n || a.error || !a.cents) {
    hint.textContent = a.error || (n ? `Nella Cassa ci sono ${whole(n.ledger.cassaCents)}.` : "");
    $("#sc-save").disabled = true;
    return null;
  }
  const have = Math.max(0, n.ledger.cassaCents);
  if (a.cents > have) { hint.textContent = `Nella Cassa ci sono circa ${whole(have)}: non bastano.`; $("#sc-save").disabled = true; return null; }
  hint.textContent = `Esce dalla Cassa: restano ${whole(have - a.cents)}. La quota di ogni giorno non cambia.`;
  $("#sc-save").disabled = false;
  return { amountCents: a.cents };
}

function saveSpesa(e) {
  e.preventDefault();
  const r = spesaHint();
  if (!r) return;
  const { store, actions } = ctx;
  const date = $("#sc-date").value || toLocalDateString(new Date());
  const move = { id: `sv_${Date.now()}`, kind: "spesa", date, at: Date.now(), amountCents: r.amountCents, note: $("#sc-note").value.trim().slice(0, 40) || "Spesa dai risparmi" };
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

/** Porta alla Cassa risparmi, in Patrimonio. */
export function goToCassa() {
  ctx.actions.switchTab("patrimonio");
  setTimeout(() => $("#sub-cassa").scrollIntoView({ block: "start", behavior: "smooth" }), 60);
}

/** Domanda all'assistente sui risparmi nuovi. */
function askAi() {
  const n = numbers();
  if (!n || !ctx.actions.askAssistant) return;
  const { ledger } = n;
  ctx.actions.askAssistant(`Ho ${whole(ledger.pendingCents)} di risparmi nuovi di ${monthsOf(ledger.pending)} nella Cassa: quanto tengo liquido e quanto investo?`);
}

export function initCassa() {
  ctx.actions.openDestina = openDestina;
  $("#form-destina").addEventListener("submit", saveDestina);
  $("#ds-invest").addEventListener("input", destinaHint);
  $("#form-spesa-cassa").addEventListener("submit", saveSpesa);
  $("#sc-amount").addEventListener("input", spesaHint);
  $("#sub-cassa").addEventListener("click", (e) => {
    if (e.target.closest("[data-cs-split]")) openDestina();
    else if (e.target.closest("[data-cs-ai]")) askAi();
    else if (e.target.closest("[data-cs-spend]")) openSpesa();
    else if (e.target.closest("[data-undo]")) {
      undoMove(e.target.closest("[data-undo]").dataset.undo);
      ctx.actions.showToast("Movimento della Cassa annullato");
    }
  });
}
