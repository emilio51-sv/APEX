/**
 * «È arrivato lo stipendio?»: dal giorno in cui lo stipendio è atteso e finché non è registrato,
 * una scheda in cima a Oggi lo conferma con un tocco (data di oggi, importo dell'ultimo accredito).
 * "Non ancora" la nasconde fino a domani (solo in memoria: niente dati in più da salvare).
 */
import { gala } from "./scene.js";
import { $ } from "./dom.js";
import { ctx } from "./context.js";
import { getSalaryDue } from "../core/cycle.js";
import { toLocalDateString, parseLocalDateString } from "../core/dates.js";
import { formatValuta } from "../core/money.js";
import { registerSalary } from "./menu.js";
import { maybeShowSummary } from "./summary.js";
import { getPayrollPayments } from "../core/cycle.js";
import { parseAmountInput } from "../data/validate.js";

let snoozedOn = null;
let due = null;

/** Primo avvio (o dopo "Azzera"): finché non c'è uno stipendio, Oggi chiede solo quello. */
function renderSetup() {
  const setup = !getPayrollPayments(ctx.store.data.settings).some((p) => p.amountCents > 0);
  $("#view-oggi").classList.toggle("is-setup", setup);
  $("#setup-card").classList.toggle("hidden", !setup);
  if (setup && !$("#setup-date").value) $("#setup-date").value = toLocalDateString(new Date());
  return setup;
}

export function renderSalaryPrompt() {
  if (renderSetup()) { $("#pay-card").classList.add("hidden"); return; }
  const now = new Date();
  const todayStr = toLocalDateString(now);
  due = getSalaryDue(ctx.store.data.settings, now);
  const show = Boolean(due && due.amountCents > 0 && snoozedOn !== todayStr);
  $("#pay-card").classList.toggle("hidden", !show);
  if (!show) return;
  const when = due.daysLate === 0 ? "previsto oggi"
    : `previsto dal ${parseLocalDateString(due.expectedDate).toLocaleDateString("it-IT", { day: "numeric", month: "long" })}`;
  $("#pay-note").textContent = `Di solito ${formatValuta(due.amountCents)}, ${when}`;
  $("#pay-yes").textContent = `Sì, ${formatValuta(due.amountCents)}`;
}

export function initSalaryPrompt() {
  $("#setup-card").addEventListener("submit", (e) => {
    e.preventDefault();
    const date = $("#setup-date").value;
    const { cents, error } = parseAmountInput($("#setup-amount").value.trim());
    const field = $("#setup-amount").parentElement;
    if (error || !date || date > toLocalDateString(new Date())) {
      field.classList.add("is-error");
      $("#setup-error").textContent = !date || date > toLocalDateString(new Date()) ? "Scegli il giorno in cui è arrivato, oggi o prima" : error;
      return;
    }
    field.classList.remove("is-error");
    $("#setup-error").textContent = "";
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    registerSalary({ date, amountCents: cents });
  });
  $("#pay-yes").addEventListener("click", () => {
    if (!due) return;
    registerSalary({ date: toLocalDateString(new Date()), amountCents: due.amountCents });
    maybeShowSummary();
    gala();
  });
  $("#pay-other").addEventListener("click", () => {
    ctx.actions.switchTab("fisse");
    $("#cfg-salary-date").value = toLocalDateString(new Date());
    $("#cfg-salary-date").dispatchEvent(new Event("change"));
    const amount = $("#cfg-cycle-salary");
    if (due && !amount.value) amount.value = (due.amountCents / 100).toFixed(2).replace(".", ",");
    amount.scrollIntoView({ block: "center" });
    amount.focus();
    amount.select();
  });
  $("#pay-later").addEventListener("click", () => {
    snoozedOn = toLocalDateString(new Date());
    renderSalaryPrompt();
    ctx.actions.showToast("Te lo richiedo domani");
  });
}
