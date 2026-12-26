/**
 * "Liquidità totale": quanti soldi ci sono sul conto (stima) e come sono divisi: prima quanto si può
 * ancora spendere nel mese (la stessa cifra di Oggi), poi il risparmio del mese, poi la Cassa risparmi.
 * Le spese fisse sono già tolte a inizio ciclo. PAC, obiettivi e soldi investiti
 * stanno sotto, a parte, e non si sommano. I numeri vengono da `core/liquidita.js`.
 */
import { $, shortDate } from "./dom.js";
import { ctx } from "./context.js";
import { formatValuta } from "../core/money.js";
import { parseLocalDateString } from "../core/dates.js";
import { computeFinancials } from "../core/budget.js";
import { savingsLedger } from "../core/cassa.js";
import { totalLiquidity, liquidityShares, anchorLiquidity } from "../core/liquidita.js";
import { openLiquidity } from "./kpi.js";

const whole = (c) => (c < 0 ? "−" : "") + formatValuta(Math.round(Math.abs(c) / 100) * 100).replace(/,\d+/, "");
const pct = (r) => `${Math.round(r * 100)}%`;

const LABELS = {
  spendibile: ["Da spendere questo mese", "come il Saldo del ciclo in Oggi"],
  cassa: ["Cassa risparmi", "liquidi, per spese grosse e imprevisti"],
  impegnati: ["Risparmio del mese", "va nella Cassa a fine ciclo"]
};

export function renderLiquidita() {
  const body = $("#lq-body");
  const { data } = ctx.store;
  const fin = computeFinancials(data, new Date());
  const ledger = savingsLedger(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves);
  const t = totalLiquidity(ledger, fin, anchorLiquidity(data), data.goals);
  $("#btn-lq-fix").classList.toggle("hidden", !t);
  if (!t) {
    $("#lq-foot").innerHTML = "";
    body.innerHTML = `<div class="ef-empty"><p>Scrivi una volta quanto hai su conto corrente e conto deposito: da lì l'app tiene aggiornata la liquidità a ogni stipendio.</p>`
      + `<button type="button" class="btn btn-soft btn-block" data-lq-liq>Scrivi quanto hai sul conto</button>`
      /* anteprima di cosa si sblocca: si sa perché vale la pena scriverlo */
      + `<ul class="ef-next" aria-label="Poi qui trovi"><li><b>Cassa risparmi</b><span>i soldi da parte e gli avanzi di ogni ciclo, pronti per spese grosse e imprevisti</span></li>`
      + `<li><b>Mesi coperti</b><span>quanti mesi senza stipendio puoi coprire</span></li>`
      + `<li><b>Dove stanno i soldi</b><span>conto, obiettivi, investimenti: un'unica barra</span></li></ul></div>`;
    return;
  }
  /* la Cassa per ultima: sotto la sua riga stanno le azioni e lo storico (ui/cassa.js) */
  const parts = [...t.parts.filter((p) => p.key !== "cassa"), ...t.parts.filter((p) => p.key === "cassa")];
  const shares = liquidityShares(parts);
  const bar = parts.map((p, i) => (shares[i] > 0 ? `<i data-k="${p.key}" style="flex-grow:${shares[i].toFixed(4)}"></i>` : "")).join("");
  const label = parts.map((p, i) => `${LABELS[p.key][0]} ${pct(shares[i])}`).join(", ");
  const covered = t.cover.fromCassaCents;
  const sub = (k, cents) => {
    if (k === "spendibile" && cents < 0) return "hai speso più del previsto: il resto lo copre la Cassa a fine ciclo";
    if (k === "spendibile" && covered) return `spese oltre le entrate del mese: ${whole(covered)} presi dalla Cassa`;
    if (k === "impegnati" && fin.debitoCents > 0) return "con il rientro del ciclo in rosso";
    return LABELS[k][1];
  };
  const rows = parts.map((p, i) => `<div data-k="${p.key}"><dt><i aria-hidden="true"></i><span>${LABELS[p.key][0]}<small>${sub(p.key, p.cents)}</small></span></dt>`
    + `<dd><b class="money${p.cents < 0 ? " neg-txt" : ""}">${whole(p.cents)}</b><small>${pct(shares[i])}</small></dd></div>`).join("");
  const out = [
    t.excluded.goalsCents ? `PAC e obiettivi <span class="money">${whole(t.excluded.goalsCents)}</span>` : "",
    t.excluded.investedCents ? `investiti dalla Cassa <span class="money">${whole(t.excluded.investedCents)}</span>` : ""
  ].filter(Boolean).join(", ");
  const liq = data.settings.liquidity;
  body.innerHTML = `
    <p class="lq-big money">${whole(t.totalCents)}</p>
    <p class="cs-sub">sul conto in questo momento (stima)</p>
    <div class="lq-bar" role="img" aria-label="${label}">${bar}</div>
    <dl class="lq-rows">${rows}</dl>`;
  $("#lq-foot").innerHTML = `
    ${out ? `<p class="ef-foot lq-out">Non contati, perché non sono pronti da usare: ${out}.</p>` : ""}
    <p class="ef-foot">Stima: parte dai <span class="money">${whole(liq.cents)}</span> che hai scritto il ${shortDate(parseLocalDateString(liq.date))} e segue stipendi, spese ed entrate. Se non torna con la banca, tocca Correggi.</p>`;
}

export function initLiquidita() {
  $("#sub-liquidita").addEventListener("click", (e) => {
    if (e.target.closest("[data-lq-liq]") || e.target.closest("#btn-lq-fix")) openLiquidity();
  });
}
