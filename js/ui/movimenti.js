/** Scheda "Movimenti": selettore ciclo, istogramma, filtri, lista raggruppata per giorno. */
import { $, shortDate } from "./dom.js";
import { drawBars } from "./charts.js";
import { ctx } from "./context.js";
import { formatValuta } from "../core/money.js";
import { parseLocalDateString, toLocalDateString } from "../core/dates.js";
import { transactionsToCsv } from "../core/csv.js";
import { computeFinancialsForOffset, computeTodayQuota, filterTransactions, groupByDay } from "../core/budget.js";
import { createTxElement } from "./items.js";
import { openSummary } from "./summary.js";
import { swipeable } from "./native.js";

export function renderMovimentiView() {
  const { store, state } = ctx;
  const fin = computeFinancialsForOffset(store.data, new Date(), state.monthOffset);
  /* il ciclo si chiama con le sue date: "novembre" per un ciclo quasi tutto di dicembre confondeva */
  $("#label-selected-month").textContent = `${shortDate(fin.cycle.start)} – ${shortDate(fin.cycle.end)}`;
  $("#label-selected-range").textContent = `stipendio di ${fin.cycle.start.toLocaleDateString("it-IT", { month: "long" })}${state.monthOffset === 0 ? " · in corso" : ""}`;
  const snap = (store.data.cycleSnapshots || []).find((x) => x.startDate === fin.cycle.startStr) || null;
  state.summarySnap = snap;
  $("#btn-open-summary").classList.toggle("hidden", !snap);
  const now = new Date();
  const current = state.monthOffset === 0;
  drawBars({ plot: $("#mc"), value: $("#mc-v"), sub: $("#mc-s") }, fin, current ? computeTodayQuota(fin, now).quotaCents : null);
  const nTx = fin.cycleTransactions.length;
  const [mi, md] = formatValuta(fin.variableExpensesCents).replace(/\s*€/, "").split(",");
  $("#mov-big").innerHTML = `${mi}<sup>,${md} €</sup>`;
  $("#mov-sub").textContent = `Spesi in questo ciclo${nTx ? `, in ${nTx} ${nTx === 1 ? "movimento" : "movimenti"}` : ""}${fin.fixedPostedCents ? `. Le spese fisse sono a parte: ${formatValuta(fin.fixedPostedCents)}` : ""}`;
  $("#mov-sum-out").textContent = formatValuta(fin.variableExpensesCents);
  $("#mov-sum-in").textContent = formatValuta(fin.extraIncomeCents);
  const days = Math.max(1, Math.min(fin.daysPassed || fin.totalDays, fin.totalDays));
  $("#mc-peek").textContent = nTx ? `in media ${formatValuta(Math.round(fin.variableExpensesCents / days))} al giorno` : "nessuna spesa in questo ciclo";

  renderArchive();
  const all = document.querySelector('input[name="mov-scope"]:checked').value === "all";
  $("#mov-cycle-chart").classList.toggle("hidden", all);
  $("#mov-stepper").classList.toggle("hidden", all);
  const filters = { query: $("#input-search-tx").value, categoryId: $("#select-category-filter").value, type: $("#select-type-filter").value };
  const filtered = filterTransactions(all ? store.data.transactions : fin.cycleTransactions, store.data.categories, filters);
  state.filteredTx = filtered;
  const active = all || filters.query.trim() || filters.categoryId !== "all" || filters.type !== "all";
  const net = filtered.reduce((a, t) => a + (t.type === "income" ? t.amountCents : -t.amountCents), 0);
  $("#mov-results").textContent = active ? `${filtered.length} ${filtered.length === 1 ? "risultato" : "risultati"} · saldo ${net > 0 ? "+" : ""}${formatValuta(net)}` : "";
  $("#btn-export-csv").disabled = !filtered.length;
  $("#btn-mov-filters").classList.toggle("on", all || filters.categoryId !== "all" || filters.type !== "all");

  const container = $("#all-transactions-grouped");
  container.innerHTML = "";
  const empty = $("#tx-empty-state");
  empty.classList.toggle("hidden", filtered.length > 0);
  if (!filtered.length) {
    /* vuoto perché i filtri non trovano nulla, oppure perché nel ciclo non c'è ancora niente: due messaggi diversi */
    empty.innerHTML = active
      ? `<b>Nessun movimento trovato</b>Prova un'altra parola, un'altra categoria o un altro ciclo.`
      : current
        ? `<b>Ancora nessun movimento</b>Quando registri una spesa o un'entrata la trovi qui, divisa per giorno.<button type="button" class="btn btn-field empty-cta" data-empty-add>Registra la prima spesa</button>`
        : `<b>Nessun movimento in questo ciclo</b>Usa le frecce per tornare agli altri cicli.`;
    const add = empty.querySelector("[data-empty-add]");
    if (add) add.addEventListener("click", () => $("#btn-open-modal").click());
  }
  const groups = groupByDay(filtered);
  const shown = state.showAllGroups ? groups : groups.slice(0, MAX_GROUPS);
  shown.forEach(({ date, items }) => {
    const raw = parseLocalDateString(date).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
    const label = raw.charAt(0).toUpperCase() + raw.slice(1);
    const head = document.createElement("p");
    head.className = "day-h";
    /* uscite ed entrate separate: un solo netto (es. "+228,11 €") mescolava le due cose */
    const outC = items.reduce((a, t) => a + (t.type === "income" ? 0 : t.amountCents), 0);
    const inC = items.reduce((a, t) => a + (t.type === "income" ? t.amountCents : 0), 0);
    const parts = [outC ? `−${formatValuta(outC)}` : "", inC ? `<span class="pos-txt">+${formatValuta(inC)}</span>` : ""].filter(Boolean);
    head.innerHTML = `<span>${label}</span><span class="money day-tot">${parts.join(" · ")}</span>`;
    const card = document.createElement("div");
    card.className = "glass card day-card";
    items.forEach((tx) => card.appendChild(swipeable(createTxElement(tx, { withDate: false }), () => ctx.actions.removeTxWithUndo(tx.id))));
    container.append(head, card);
  });
  if (shown.length < groups.length) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "cat-more";
    more.textContent = `Mostra altri ${groups.length - shown.length} giorni`;
    more.addEventListener("click", () => { state.showAllGroups = true; renderMovimentiView(); });
    container.append(more);
  }
}

/** Giorni mostrati prima di "Mostra altri" quando si cerca in tutti i cicli. */
const MAX_GROUPS = 60;

function exportCsv() {
  const list = ctx.state.filteredTx || [];
  if (!list.length) return;
  const csv = transactionsToCsv(list, ctx.store.data.categories);
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `finanze-movimenti-${toLocalDateString(new Date())}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  ctx.actions.showToast(`Esportati ${list.length} movimenti in CSV`);
}

/* ---------- archivio dei cicli chiusi ---------- */
const ARCHIVE_SHOWN = 4;
function renderArchive() {
  const { store, state } = ctx;
  const snaps = [...(store.data.cycleSnapshots || [])].sort((a, b) => b.startDate.localeCompare(a.startDate));
  /* i cicli passati stanno nel selettore del periodo: si aprono toccando le date al centro */
  const btn = $("#btn-cycles");
  btn.disabled = !snaps.length;
  btn.classList.toggle("has-list", snaps.length > 0);
  const open = snaps.length > 0 && Boolean(state.showArchive);
  btn.setAttribute("aria-expanded", String(open));
  $("#cycles-archive").classList.toggle("hidden", !open);
  if (!snaps.length) return;
  $("#cycles-count").textContent = `${snaps.length} ${snaps.length === 1 ? "ciclo" : "cicli"}`;
  const shown = state.showAllCycles ? snaps : snaps.slice(0, ARCHIVE_SHOWN);
  $("#cycles-list").innerHTML = shown.map((s) => {
    const start = parseLocalDateString(s.startDate), end = parseLocalDateString(s.endDate);
    const month = start.toLocaleDateString("it-IT", { month: "long", year: "numeric" });
    const cls = s.balanceCents < 0 ? "neg-txt" : s.balanceCents > 0 ? "pos-txt" : "";
    const sign = s.balanceCents > 0 ? "+" : s.balanceCents < 0 ? "−" : "";
    const saldo = s.balanceCents < 0 ? `disavanzo di ${formatValuta(-s.balanceCents)}` : `avanzo di ${formatValuta(s.balanceCents)}`;
    return `<button type="button" class="item cycle-row" data-snap="${s.startDate}" aria-label="Ciclo di ${month}, dal ${shortDate(start)} al ${shortDate(end)}: ${saldo}, spese ${formatValuta(s.expensesCents)}. Apri il riepilogo">
      <span class="item-meta"><span class="item-title">${shortDate(start)} – ${shortDate(end)}</span><span class="item-sub">spese ${formatValuta(s.expensesCents)}</span></span>
      <span class="item-amt money ${cls}">${sign}${formatValuta(Math.abs(s.balanceCents))}</span><span class="chev" aria-hidden="true">›</span></button>`;
  }).join("");
  $("#cycles-more").classList.toggle("hidden", snaps.length <= ARCHIVE_SHOWN);
  $("#cycles-more").textContent = state.showAllCycles ? "Mostra meno" : `Mostra tutti (${snaps.length})`;
}

export function initMovimenti() {
  $("#cycles-list").addEventListener("click", (e) => {
    const row = e.target.closest("[data-snap]");
    if (!row) return;
    openSummary((ctx.store.data.cycleSnapshots || []).find((s) => s.startDate === row.dataset.snap));
  });
  $("#btn-cycles").addEventListener("click", () => { ctx.state.showArchive = !ctx.state.showArchive; renderArchive(); });
  /* il grafico si disegna quando il riquadro è aperto: chiuso non ha larghezza */
  $("#mov-chart").addEventListener("toggle", () => { if ($("#mov-chart").open) renderMovimentiView(); });
  $("#cycles-more").addEventListener("click", () => { ctx.state.showAllCycles = !ctx.state.showAllCycles; renderArchive(); });
  const { state } = ctx;
  $("#btn-open-summary").addEventListener("click", () => openSummary(state.summarySnap));
  $("#btn-month-prev").addEventListener("click", () => { state.monthOffset--; renderMovimentiView(); });
  $("#btn-month-next").addEventListener("click", () => { state.monthOffset++; renderMovimentiView(); });
  $("#input-search-tx").addEventListener("input", renderMovimentiView);
  $("#select-category-filter").addEventListener("change", renderMovimentiView);
  $("#select-type-filter").addEventListener("change", renderMovimentiView);
  document.querySelectorAll('input[name="mov-scope"]').forEach((r) => r.addEventListener("change", () => { state.showAllGroups = false; renderMovimentiView(); }));
  $("#btn-export-csv").addEventListener("click", exportCsv);
  /* Tipo e Categoria stanno dietro un tasto: la lista parte più in alto. Un pallino dice se un filtro è attivo. */
  $("#btn-mov-filters").addEventListener("click", (e) => {
    const open = $("#mov-filters").classList.toggle("hidden") === false;
    e.currentTarget.setAttribute("aria-expanded", String(open));
  });
}
