/**
 * Piano: "Liquidità totale". Una cifra sola, quanti soldi sono pronti da usare oggi, e da dove vengono:
 * Cassa risparmi e stipendio del ciclo in corso. PAC, obiettivi e soldi investiti
 * stanno sotto, a parte, e non si sommano. I numeri vengono da `core/liquidita.js`.
 */
import { $, shortDate } from "./dom.js";
import { ctx } from "./context.js";
import { formatValuta } from "../core/money.js";
import { parseLocalDateString } from "../core/dates.js";
import { computeFinancials } from "../core/budget.js";
import { savingsLedger } from "../core/cassa.js";
import { totalLiquidity, liquidityShares, anchorLiquidity, plannedChargesCents } from "../core/liquidita.js";
import { openLiquidity } from "./kpi.js";

const whole = (c) => (c < 0 ? "−" : "") + formatValuta(Math.round(Math.abs(c) / 100) * 100).replace(/,\d+/, "");
const pct = (r) => `${Math.round(r * 100)}%`;

const LABELS = {
  cassa: ["Cassa risparmi", "liquidi, per spese grosse e imprevisti"],
  /* non "Questo mese": in Oggi il Saldo del ciclo è un'altra cifra, perché toglie anche risparmio, PAC e spese fisse in arrivo */
  ciclo: ["Stipendio non ancora speso", "entrate meno uscite registrate"]
};

export function renderLiquidita() {
  const body = $("#lq-body");
  const { data } = ctx.store;
  const fin = computeFinancials(data, new Date());
  const ledger = savingsLedger(anchorLiquidity(data), data.cycleSnapshots, data.savingsMoves);
  const t = totalLiquidity(ledger, fin, anchorLiquidity(data), data.goals);
  $("#btn-lq-fix").classList.toggle("hidden", !t);
  if (!t) {
    body.innerHTML = `<div class="ef-empty"><p>Scrivi una volta quanto hai su conto corrente e conto deposito: da lì l'app tiene aggiornata la liquidità a ogni stipendio.</p>`
      + `<button type="button" class="btn btn-soft btn-block" data-lq-liq>Scrivi quanto hai sul conto</button>`
      /* anteprima di cosa si sblocca: si sa perché vale la pena scriverlo */
      + `<ul class="ef-next" aria-label="Poi qui trovi"><li><b>Cassa risparmi</b><span>i soldi da parte e gli avanzi di ogni ciclo, pronti per spese grosse e imprevisti</span></li>`
      + `<li><b>Mesi coperti</b><span>quanti mesi senza stipendio puoi coprire</span></li>`
      + `<li><b>Dove stanno i soldi</b><span>conto, obiettivi, investimenti: un'unica barra</span></li></ul></div>`;
    return;
  }
  const planned = t.cycleIncluded ? plannedChargesCents(data, fin, new Date()) : 0;
  const shares = liquidityShares(t.parts);
  const bar = t.parts.map((p, i) => (shares[i] > 0 ? `<i data-k="${p.key}" style="flex-grow:${shares[i].toFixed(4)}"></i>` : "")).join("");
  const label = t.parts.map((p, i) => `${LABELS[p.key][0]} ${pct(shares[i])}`).join(", ");
  const covered = t.cover.fromCassaCents + t.cover.fromFundCents;
  const sub = (k) => (k === "ciclo" && covered
    ? `spese oltre le entrate del mese: ${whole(covered)} presi dalla Cassa`
    : LABELS[k][1]);
  const rows = t.parts.map((p, i) => `<div data-k="${p.key}"><dt><i aria-hidden="true"></i><span>${LABELS[p.key][0]}<small>${sub(p.key)}</small></span></dt>`
    + `<dd><b class="money">${whole(p.cents)}</b><small>${pct(shares[i])}</small></dd></div>`).join("");
  const out = [
    t.excluded.goalsCents ? `PAC e obiettivi <span class="money">${whole(t.excluded.goalsCents)}</span>` : "",
    t.excluded.investedCents ? `investiti dalla Cassa <span class="money">${whole(t.excluded.investedCents)}</span>` : ""
  ].filter(Boolean).join(", ");
  const liq = data.settings.liquidity;
  const cyclePart = t.parts.find((p) => p.key === "ciclo");
  body.innerHTML = `
    <p class="lq-big money">${whole(t.totalCents)}</p>
    <p class="cs-sub">sul conto in questo momento (stima)</p>
    ${planned ? `<p class="lq-after"><span>Dopo le spese previste<small>${whole(planned)} di spese fisse ancora da addebitare entro il ${shortDate(fin.cycle.end)}</small></span><b class="money">${whole(t.totalCents - planned)}</b></p>` : ""}
    <div class="lq-bar" role="img" aria-label="${label}">${bar}</div>
    <dl class="lq-rows">${rows}</dl>
    ${cyclePart && fin.availableCents < cyclePart.cents ? `<p class="ef-foot lq-out">Il Saldo del ciclo in Oggi (<span class="money">${whole(fin.availableCents)}</span>) è più basso di «Stipendio non ancora speso» perché toglie già anche risparmio, PAC e spese fisse in arrivo.</p>` : ""}
    ${out ? `<p class="ef-foot lq-out">Non contati, perché non sono pronti da usare: ${out}.</p>` : ""}
    <p class="ef-foot">Stima: parte dai <span class="money">${whole(liq.cents)}</span> che hai scritto il ${shortDate(parseLocalDateString(liq.date))} e segue stipendi, spese ed entrate. Se non torna con la banca, tocca Correggi.</p>`;
}

export function initLiquidita() {
  $("#sub-liquidita").addEventListener("click", (e) => {
    if (e.target.closest("[data-lq-liq]") || e.target.closest("#btn-lq-fix")) openLiquidity();
  });
}
