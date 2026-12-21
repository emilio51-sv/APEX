/** Righe riutilizzate in più schermate: movimento, piano di accumulo, spesa fissa. */
import { escapeHtml, shortDate } from "./dom.js";
import { ctx } from "./context.js";
import { ICONS, INCOME_COLOR, REPEAT_ICON, STATE_ICONS, catColor, catIcon } from "./icons.js";
import { goalPlan } from "../core/goals.js";
import { formatValuta } from "../core/money.js";
import { parseLocalDateString } from "../core/dates.js";
import { monthlyShare } from "../core/budget.js";
import { isAutoPosted, nextDueDate } from "../core/recurring.js";

const FALLBACK_CATEGORY = { nome: "Spesa", key: "varie" };
const findCategory = (id) => ctx.store.data.categories.find((c) => c.id === id);

function rowElement(className) {
  const el = document.createElement("div");
  el.className = className;
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  return el;
}

/** `withDate: false` quando la riga sta già sotto il titolo del suo giorno (Movimenti). */
export function createTxElement(tx, { withDate = true } = {}) {
  const el = rowElement("item");
  const cat = findCategory(tx.categoryId) || FALLBACK_CATEGORY;
  const isInc = tx.type === "income";
  const dateFormatted = shortDate(parseLocalDateString(tx.date));
  el.style.setProperty("--c", isInc ? INCOME_COLOR : catColor(cat));
  const title = tx.note || (isInc ? "Entrata extra" : cat.nome);
  const auto = isAutoPosted(tx);
  const kind = isInc ? "Entrata extra" : auto ? `<span class="auto-tag">${REPEAT_ICON}Fissa automatica</span>` : escapeHtml(cat.nome);
  el.innerHTML = `
        <span class="ic">${isInc ? ICONS.income : catIcon(cat)}</span>
        <span class="item-meta"><span class="item-title">${escapeHtml(title)}</span><span class="item-sub">${withDate ? `${kind} · ${dateFormatted}` : kind}</span></span>
        <span class="item-amt money ${isInc ? "pos" : ""}">${isInc ? "+" : "−"}${formatValuta(tx.amountCents)}</span>`;
  el.setAttribute("aria-label", `${title}, ${isInc ? "entrata" : auto ? "spesa fissa automatica" : "uscita"} di ${formatValuta(tx.amountCents)}, ${dateFormatted}. Modifica`);
  el.addEventListener("click", () => ctx.actions.openTxModal(tx));
  return el;
}

const monthYear = (str) => parseLocalDateString(str).toLocaleDateString("it-IT", { month: "long", year: "numeric" });

/** Una riga sullo stato dell'obiettivo: icona e parole, mai solo il colore. */
function goalPlanLine(g) {
  const p = goalPlan(g, new Date());
  const line = (s, html) => `<p class="goal-plan money" data-s="${s}">${STATE_ICONS[s]}<span>${html}</span></p>`;
  if (p.status === "done") return line("ok", "Obiettivo raggiunto");
  if (p.status === "late") return line("over", `Scadenza passata: mancano ${formatValuta(p.missingCents)}`);
  if (p.neededCents !== null) {
    return p.status === "on-track"
      ? line("ok", `In linea: servono ${formatValuta(p.neededCents)} a ciclo per ${p.cyclesLeft} ${p.cyclesLeft === 1 ? "ciclo" : "cicli"}`)
      : line("warn", g.monthlyCents > 0
        ? `Servono ${formatValuta(p.neededCents)} a ciclo: ${formatValuta(p.neededCents - g.monthlyCents)} più della quota di oggi`
        : `Per arrivarci in tempo servono ${formatValuta(p.neededCents)} a ciclo`);
  }
  return p.finishDate ? line("ok", `Con questa quota ci arrivi a ${monthYear(p.finishDate)}`) : "";
}

/** Quota dell'obiettivo in parole: "0,00 € a ciclo · dal risparmio mensile" sembrava dire che non riceve nulla. */
function goalQuota(g) {
  const q = formatValuta(g.monthlyCents || 0);
  if (g.fromSaving) return g.monthlyCents > 0 ? `${q} a ciclo dal risparmio mensile` : "Nel risparmio mensile, senza quota fissa";
  return g.monthlyCents > 0 ? `${q} a ciclo` : "Nessuna quota a ciclo";
}

export function goalElement(g) {
  const el = rowElement("goal");
  const cur = g.currentCents || 0;
  const hasTarget = g.targetCents > 0;
  const pct = hasTarget ? Math.min(100, Math.round((cur / g.targetCents) * 100)) : 0;
  el.innerHTML = `
        <div class="goal-head">
          <span class="ic">${ICONS.goal}</span>
          <span class="item-meta"><span class="item-title">${escapeHtml(g.name)}</span><span class="item-sub money">${goalQuota(g)}</span></span>
          <span class="item-amt money">${formatValuta(cur)}${hasTarget ? `<small>${pct}%</small>` : ""}</span>
        </div>
        ${hasTarget ? `<div class="bar"><i style="width:${pct}%"></i></div><div class="goal-foot money"><span>${formatValuta(cur)}</span><span>obiettivo ${formatValuta(g.targetCents)}${g.deadline ? ` entro ${monthYear(g.deadline)}` : ""}</span></div>${goalPlanLine(g)}` : ""}`;
  el.addEventListener("click", () => ctx.actions.openGoalModal(g));
  return el;
}

const FREQUENCY_LABEL = { annual: "Annuale", quarterly: "Trimestrale" };

function recurringSub(r) {
  const freq = FREQUENCY_LABEL[r.frequency] || "Mensile";
  const next = nextDueDate(r, new Date());
  /* corto, per stare su una riga: "Mensile · 2 gen · automatica" */
  const when = next ? shortDate(parseLocalDateString(next)) : `il ${r.day} · indica la data`;
  return `${freq} · ${when}${r.autoPost ? " · automatica" : ""}`;
}

export function recurringElement(r) {
  const el = rowElement("item");
  const cat = findCategory(r.categoryId) || { key: "varie" };
  el.style.setProperty("--c", catColor(cat));
  el.innerHTML = `
          <span class="ic">${catIcon(cat)}</span>
          <span class="item-meta"><span class="item-title">${escapeHtml(r.name)}</span><span class="item-sub">${recurringSub(r)}</span></span>
          <span class="item-amt money">${formatValuta(r.amountCents)}${r.frequency !== "monthly" ? `<small>${formatValuta(monthlyShare(r))}/mese</small>` : ""}</span>`;
  el.addEventListener("click", () => ctx.actions.openRecurringModal(r));
  return el;
}
