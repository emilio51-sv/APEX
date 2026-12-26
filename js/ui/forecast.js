/**
 * Foglio "Come è calcolata" della stima a fine ciclo (l'avanzo previsto si legge nel Piano, in «Dove va il risparmio»).
 * I numeri arrivano da core/forecast.js; qui solo la presentazione.
 * Le stime sono mostrate in euro interi: i centesimi darebbero una precisione che non c'è.
 */
import { $, escapeHtml } from "./dom.js";
import { ctx } from "./context.js";
import { openSheet } from "./sheets.js";
import { formatValuta } from "../core/money.js";
import { parseLocalDateString } from "../core/dates.js";

const eur = (c) => formatValuta(Math.round(c / 100) * 100).replace(/,\d+/, "");

let last = null;

/** Il riquadro separato non c'è più: l'avanzo previsto è nel Piano, il conto nel foglio. @param fin computeFinancials · @param fc computeForecast */
export function renderForecast(fin, fc) {
  last = { fin, fc };
}

function sheetHTML({ fin, fc }) {
  const days = fc.completedDays;
  const confidence = fc.confidence === "solid"
    ? `Stima affidabile: ${days} giorni di questo ciclo e ${fc.historyCycles} cicli precedenti.`
    : fc.historyCycles
      ? `Stima indicativa: ${days < 5 ? `solo ${days === 1 ? "1 giorno chiuso" : `${days} giorni chiusi`} in questo ciclo` : "un solo ciclo precedente da confrontare"}. Diventa più precisa con i giorni.`
      : `Stima indicativa: non ci sono ancora cicli passati con spese, quindi il riferimento è il tuo piano (spendibile ÷ giorni del ciclo).`;
  const prior = fc.prior === "history"
    ? `abituale ${eur(fc.priorRateCents)} negli ultimi ${fc.historyCycles === 1 ? "ciclo" : `${fc.historyCycles} cicli`}`
    : `da piano ${eur(fc.priorRateCents)}`;
  const ahead = fc.projectedExpenses - fin.variableExpensesCents;
  const cats = ctx.store.data.categories;
  const oneOff = fc.oneOffs.length
    ? fc.oneOffs.map((t) => {
      const name = t.note || cats.find((c) => c.id === t.categoryId)?.nome || "Spesa";
      const d = parseLocalDateString(t.date).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
      return `${escapeHtml(name)} ${eur(t.amountCents)} (${d})`;
    }).join(", ")
    : "";
  return `
    <p class="fc-conf">${confidence}</p>
    <div class="fc-eq money">
      <span>Già spesi</span><b>${formatValuta(fin.variableExpensesCents)}</b>
      <span>Resto di oggi e prossimi ${fc.daysAfterToday} giorni<em>circa ${eur(fc.rateCents)} al giorno: il ritmo di questo ciclo (${days ? eur(fc.rateNowCents) : "ancora nessun giorno chiuso"}) pesato con quello ${prior}</em></span><b>+${eur(ahead)}</b>
      ${oneOff ? `<span>Spese una tantum<em>${oneOff}: già incluse, non si ripetono</em></span><b class="muted">0 €</b>` : ""}
      <hr>
      <span>Spese previste nel ciclo</span><b>≈ ${eur(fc.projectedExpenses)}</b>
      <span>Forchetta delle spese</span><b>${eur(fc.lowCents)} – ${eur(fc.highCents)}</b>
      <hr>
      <span class="tot">A fine ciclo ${fc.projectedRemainder >= 0 ? "avanzano" : "mancano"}<em>saldo del ciclo ${eur(fin.availableCents)} meno le spese ancora previste; tra ${eur(fc.remainderLowCents)} e ${eur(fc.remainderHighCents)}</em></span><b class="tot${fc.projectedRemainder < 0 ? " neg-txt" : ""}">≈ ${eur(Math.abs(fc.projectedRemainder))}</b>
    </div>
    <p class="fc-foot-note">Una spesa conta come una tantum quando è molto più alta del solito (da ${eur(fc.thresholdCents)} in su, circa sei giorni di spesa abituale). Spese fisse e risparmi sono già tolti dallo spendibile e non entrano nella stima.</p>`;
}

export function initForecast() {
  $("#btn-fc-how").addEventListener("click", () => {
    if (!last) return;
    $("#forecast-body").innerHTML = sheetHTML(last);
    openSheet($("#modal-forecast"));
  });
}
