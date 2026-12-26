/**
 * Scheda "Oggi": quota del giorno, barra del budget del ciclo speso,
 * saldo del ciclo, indicatori, spesa giornaliera, risparmi, piani, categorie, composizione, ultimi movimenti.
 */
import { $, escapeHtml, prefersReducedMotion } from "./dom.js";
import { ctx } from "./context.js";
import { ICONS, STATE_ICONS, catColor, catIcon } from "./icons.js";
import { formatValuta, splitAmount } from "../core/money.js";
import { renderHelpHint } from "./tour.js";
import { renderBackupCard } from "./backup.js";
import { renderBankCard } from "./banca.js";
import { renderSalaryPrompt } from "./salary.js";
import { renderKpiTiles } from "./kpi.js";
import {
  computeFinancials, computeTodayQuota, dayPill, dayLeft, categoryBreakdown, getRecentTransactions, limitStatus
} from "../core/budget.js";
import { createTxElement } from "./items.js";
import { swipeable } from "./native.js";
import { enterMosaic } from "./motion.js";
import { drawDonut } from "./charts.js";
import { computeForecast, forecastHistory } from "../core/forecast.js";
import { renderForecast } from "./forecast.js";
import { upcomingDues, isAutoPosted } from "../core/recurring.js";
import { toLocalDateString } from "../core/dates.js";
import { saveNightlySummary } from "./reminder.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- cifra grande con conteggio animato ---------- */
let shownCents = null;
let numRaf = 0;
function bigHTML(cents) {
  const { negative, int, dec } = splitAmount(cents);
  return `${negative ? '<span class="neg">−</span>' : ""}<span>${int}</span><span class="dec">${dec}</span><span class="cur">€</span>`;
}
function setHeroAmount(target) {
  const el = $("#hero-num");
  cancelAnimationFrame(numRaf);
  if (shownCents === null || prefersReducedMotion() || shownCents === target) { el.innerHTML = bigHTML(target); shownCents = target; return; }
  const from = shownCents, t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 650), e = 1 - Math.pow(1 - k, 3);
    el.innerHTML = bigHTML(Math.round(from + (target - from) * e));
    if (k < 1) numRaf = requestAnimationFrame(step);
  };
  shownCents = target;
  numRaf = requestAnimationFrame(step);
}

/* ---------- hero ---------- */
let lastQuota = null;
let lastBudget = null;

/** Quota di oggi con i dati attuali (usata anche dall'anteprima nel foglio di inserimento). */
export function todayQuota(data = ctx.store.data, now = new Date()) {
  return computeTodayQuota(computeFinancials(data, now), now);
}

/**
 * Stato mostrato nell'hero. Il rosso è riservato al saldo del ciclo sotto zero:
 * superare la quota di un giorno (per esempio con una spesa grossa) è solo "Attenzione",
 * perché l'eccedenza è già spalmata sui giorni che restano.
 */
export const heroStatus = (q, availableCents) =>
  availableCents < 0 ? "over" : q.status === "over" ? "warn" : q.status;

/** Stato del ciclo, letto solo da VoiceOver: rosso sotto zero, arancio se spendi più del previsto o resta meno del 30%. */
const CYCLE_LABELS = { ok: "ci arrivi", warn: "margine stretto", over: "sforato" };
function cycleState(fin) {
  if (fin.availableCents < 0) return "over";
  const budget = fin.budgetVariabilePianificato;
  if (fin.differenzaRitmoCents < 0 || (budget > 0 && fin.availableCents / budget < .3)) return "warn";
  return "ok";
}

function renderHero(q, fin, now) {
  const hero = $("#hero");
  const prev = lastQuota;
  lastQuota = q;
  const status = heroStatus(q, fin.availableCents);
  const overToday = q.remainingCents < 0;
  hero.dataset.s = status;
  hero.dataset.today = overToday ? "over" : "";
  /* stato del ciclo solo per VoiceOver: il saldo si legge già dalla cifra */
  const cs = cycleState(fin);

  /* cifra grande: il saldo del ciclo, quanto resta da spendere fino allo stipendio; la quota di oggi sta nella riga sotto */
  const days = fin.daysRemaining;
  const tomorrow = q.tomorrowCents !== null ? q.tomorrowCents : null;
  $("#hero-eyebrow").textContent = "Saldo del ciclo";
  setHeroAmount(fin.availableCents);
  $("#hero-sub").innerHTML = fin.availableCents < 0
    ? "Sotto zero: il disavanzo passa al prossimo ciclo"
    : `da spendere in <b>${days} ${days === 1 ? "giorno" : "giorni"}</b>, oggi incluso`;

  /* riga secondaria: quanto puoi spendere oggi */
  const k = $("#today-k"), v = $("#today-v"), sub = $("#today-s");
  let dayCents;
  if (q.quotaCents === 0) {
    k.textContent = "Puoi spendere oggi";
    dayCents = 0;
    sub.innerHTML = `Il disponibile del ciclo è esaurito${q.spentTodayCents ? ` · spesi oggi <span class="money">${formatValuta(q.spentTodayCents)}</span>` : ""}`;
  } else if (overToday) {
    k.textContent = tomorrow !== null ? "Da domani, al giorno" : "Quota di oggi superata";
    dayCents = tomorrow !== null ? tomorrow : -q.remainingCents;
    sub.innerHTML = tomorrow !== null
      ? `Quota di oggi superata di <b class="money">${formatValuta(-q.remainingCents)}</b>`
      : `spesi oggi <span class="money">${formatValuta(q.spentTodayCents)}</span> su una quota di <b class="money">${formatValuta(q.quotaCents)}</b>`;
  } else {
    k.textContent = "Puoi spendere oggi";
    dayCents = q.remainingCents;
    sub.innerHTML = `di <b class="money">${formatValuta(q.quotaCents)}</b> · già spesi oggi <span class="money">${formatValuta(q.spentTodayCents)}</span>`;
  }
  v.innerHTML = bigHTML(dayCents);
  v.classList.toggle("over-txt", !!overToday && q.quotaCents !== 0 && tomorrow === null);

  const r = clamp(q.ratio, 0, 1);
  /* barra unica: quanto del budget del ciclo è già speso, con la tacca di dove dovresti essere oggi */
  const budget = fin.budgetVariabilePianificato, spent = fin.variableExpensesCents;
  const used = budget > 0 ? spent / budget : (spent > 0 ? 1 : 0);
  const expected = fin.totalDays > 0 ? clamp(fin.daysPassed / fin.totalDays, 0, 1) : 0;
  lastBudget = { budget, spent };
  const fill = $("#hg-fill");
  fill.style.setProperty("--v", clamp(used, 0, 1));
  fill.classList.toggle("zero", used <= 0);
  $("#hg-spent").textContent = formatValuta(spent);
  $("#hg-budget").textContent = formatValuta(budget);
  $("#hg-money-v").textContent = used > 1 ? `oltre il budget di ${formatValuta(spent - budget)}` : `${Math.round(used * 100)}% speso`;
  $("#hg-mark").style.setProperty("--m", expected);
  $("#hg-money").style.setProperty("--m", expected);
  /* la barra è divisa in giorni: ogni tacca è la quota media di un giorno del ciclo */
  $("#hg-money").style.setProperty("--n", Math.max(1, fin.totalDays || 30));
  $("#hg-mark-v").textContent = `previsto a oggi ${Math.round(expected * 100)}%`;
  $("#hg-money").setAttribute("aria-label", `Budget del ciclo: spesi ${formatValuta(spent)} di ${formatValuta(budget)}, ${Math.round(used * 100)} per cento. A oggi era previsto il ${Math.round(expected * 100)} per cento.`);
  const day = dayLeft(now);
  /* ritmo di oggi: tinge l'anello di Oggi quando si va più veloci della giornata o la quota è finita */
  const paceWarn = q.quotaCents > 0 && day.hoursLeft > 0 && (overToday || r < day.fraction);
  hero.dataset.pace = paceWarn ? "warn" : "ok";
  renderPace(fin);
  $("#hero-live").textContent = `Saldo del ciclo ${formatValuta(fin.availableCents)}. ${overToday
    ? `Quota di oggi superata di ${formatValuta(-q.remainingCents)}${tomorrow !== null ? `, da domani ${formatValuta(tomorrow)} al giorno` : ""}`
    : `Puoi spendere oggi ${formatValuta(Math.max(0, q.remainingCents))} su ${formatValuta(q.quotaCents)}`}. Ciclo: ${CYCLE_LABELS[cs]}.`;
  ctx.pool.set(r);

  /* goccia che sale dalla barra quando la quota cambia */
  if (prev && prev.remainingCents !== q.remainingCents && !prefersReducedMotion()) {
    fill.classList.remove("slosh"); void fill.offsetWidth; fill.classList.add("slosh");
    const tube = $("#hg-money");
    const d = document.createElement("span");
    d.className = "drip money";
    const delta = q.remainingCents - prev.remainingCents;
    d.textContent = `${delta > 0 ? "+" : ""}${formatValuta(delta)}`;
    d.style.left = `${tube.offsetLeft + tube.offsetWidth * clamp(used, 0.08, 0.92)}px`;
    $("#hourglass").appendChild(d);
    setTimeout(() => d.remove(), 1400);
  }
}

/** Le due cifre della capsula in alto: quota di oggi e saldo del ciclo, dall'ultimo disegno. */
export const heroPill = () => ({ day: dayPill(lastQuota), availableCents: lastQuota.availableCents });

/** Anteprima nella barra mentre si digita una spesa: il tratteggio è la parte di budget che verrebbe spesa. */
export function previewHero(next) {
  const g = $("#hg-ghost"), b = lastBudget;
  const add = next && lastQuota ? lastQuota.remainingCents - next.remainingCents : 0;
  if (!b || b.budget <= 0 || add <= 0) { g.classList.remove("on"); return; }
  const w0 = clamp(b.spent / b.budget, 0, 1), w1 = clamp((b.spent + add) / b.budget, 0, 1);
  g.style.setProperty("--g1", w0);
  g.style.setProperty("--gw", Math.max(0, w1 - w0));
  g.classList.toggle("on", w1 - w0 > 0);
  g.classList.toggle("over", b.spent + add > b.budget);
}

/** Onda sul mercurio dopo una registrazione. */
export function rippleHero(cents) {
  const q = lastQuota;
  if (!q) return;
  const r = $("#hg-money").getBoundingClientRect();
  const b = lastBudget, u = b && b.budget > 0 ? b.spent / b.budget : 0;
  ctx.pool.ripple(r.left + 4 + (r.width - 8) * clamp(u, 0.05, 1), r.top + r.height / 2, 4 + 10 * Math.min(1, cents / Math.max(1, q.quotaCents)));
}

/* ---------- rendering ---------- */
export function renderHome() {
  const { store } = ctx;
  const now = new Date();
  const fin = computeFinancials(store.data, now);
  const q = computeTodayQuota(fin, now);
  renderHero(q, fin, now);
  saveNightlySummary(fin, q, now);

  const fc = computeForecast(fin, forecastHistory(store.data, fin.cycle), now);
  renderForecast(fin, fc);

  /* stessi segni del Piano: + quello che entra, − quello che esce prima delle spese di ogni giorno */
  const minus = (c) => (c > 0 ? `−${formatValuta(c)}` : formatValuta(0));
  $("#val-sum-entrate").textContent = `+${formatValuta(fin.baseIncome + fin.extraIncomeCents)}`;
  const debt = $("#val-debito-precedente");
  debt.textContent = fin.debitoCents > 0 ? `−${formatValuta(fin.debitoCents)}` : formatValuta(0);
  debt.className = `money ${fin.debitoCents > 0 ? "neg-txt" : "muted"}`;
  $("#val-sum-saving").textContent = minus(fin.monthlySavingCents);
  $("#row-sum-saving").classList.toggle("hidden", !fin.monthlySavingCents);
  $("#val-sum-pac").textContent = minus(fin.monthlyGoalsCents);
  $("#val-sum-spendibile").textContent = formatValuta(fin.budgetVariabilePianificato);
  $("#val-sum-fisse").textContent = minus(fin.monthlyFixedCents);
  $("#val-sum-variabili").textContent = minus(fin.variableExpensesCents);
  renderKpiTiles(fin);

  renderHelpHint();
  renderBackupCard();
  renderBankCard();
  renderSalaryPrompt();

  renderUpcoming(now);
  renderCategories(fin);
  renderRecentList(getRecentTransactions(store.data.transactions, 3));
  enterMosaic($("#view-oggi .mosaic"));
}

/* ---------- ritmo: una frase sotto la barra, invece di un riquadro a parte ---------- */
const euro = (c) => formatValuta(Math.round(c / 100) * 100).replace(/,\d+/, "");
function renderPace(fin) {
  const el = $("#hero-pace");
  const d = fin.differenzaRitmoCents;
  const show = fin.budgetVariabilePianificato > 0 && fin.availableCents >= 0;
  el.classList.toggle("hidden", !show);
  if (!show) return;
  const s = Math.abs(d) < 100 ? "ok" : d > 0 ? "ok" : "warn";
  el.dataset.s = s;
  const text = Math.abs(d) < 100 ? "In linea con il previsto"
    : d > 0 ? `Hai speso <b class="money">${euro(d)}</b> meno del previsto`
    : `Hai speso <b class="money">${euro(-d)}</b> più del previsto`;
  el.innerHTML = `${STATE_ICONS[s]}<span>${text}</span>`;
}

/* ---------- addebiti automatici: oggi e domani ---------- */
function renderUpcoming(now) {
  const { data } = ctx.store;
  const todayStr = toLocalDateString(now);
  const today = data.transactions.filter((t) => isAutoPosted(t) && t.date === todayStr);
  const tomorrow = upcomingDues(data, now, 1);
  const card = $("#upcoming-card");
  card.classList.toggle("hidden", !today.length && !tomorrow.length);
  const cat = (id) => data.categories.find((c) => c.id === id) || { key: "varie" };
  const row = (name, catId, amount, sub) => `<div class="item" style="--c:${catColor(cat(catId))}"><span class="ic">${catIcon(cat(catId))}</span><span class="item-meta"><span class="item-title">${escapeHtml(name)}</span><span class="item-sub">${sub}</span></span><span class="item-amt money">−${formatValuta(amount)}</span></div>`;
  card.innerHTML = (tomorrow.length ? `<p class="eyebrow">Domani in automatico</p>${tomorrow.map(({ recurring: r }) => row(r.name, r.categoryId, r.amountCents, "spesa fissa · già accantonata")).join("")}` : "")
    + (today.length ? `<p class="eyebrow">Registrate oggi in automatico</p>${today.map((t) => row(t.note, t.categoryId, t.amountCents, "non riduce la quota di oggi")).join("")}` : "");
}

/* ---------- categorie ---------- */
/**
 * Ciambella con finitura metallica e legenda. Prima le categorie oltre o vicino al limite, poi le altre per importo.
 * Ogni voce dice quota e importo; lo stato del limite è scritto con icona e parole, mai solo col colore.
 * Oltre sei categorie le più piccole si raccolgono in "Altre"; "Tutte le categorie" le mostra tutte.
 * Un tocco su una voce apre Movimenti filtrati su quella categoria.
 */
export function renderCategories(fin) {
  const { store, state } = ctx;
  const section = $("#section-spese-categoria");
  if (store.data.settings.quickMode) { section.classList.add("hidden"); return; }
  section.classList.remove("hidden");
  const { rows, totalCents: total } = categoryBreakdown(fin, store.data.categories);
  $("#cat-total").textContent = total ? formatValuta(total) : "";
  if (!total) {
    $("#rings-scroll-list").innerHTML = `<p class="empty"><b>Nessuna spesa in questo ciclo</b>Le categorie si riempiono man mano che registri.</p>`;
    return;
  }
  const weight = { over: 0, warn: 1 };
  const spent = rows.filter((r) => r.cents > 0).map((r) => {
    const lim = r.category.limitCents > 0 ? r.category.limitCents : null;
    return { ...r, lim, st: lim ? limitStatus(r.cents, lim) : null };
  });
  const bySize = [...spent].sort((a, b) => b.cents - a.cents);
  const grouped = !state.showAllCats && bySize.length > 6;
  const main = grouped ? bySize.slice(0, 5) : bySize;
  const rest = grouped ? bySize.slice(5) : [];
  const restCents = rest.reduce((t, r) => t + r.cents, 0);
  const pct = (v) => Math.round((v / total) * 100);
  const slices = main.map((r) => ({ cents: r.cents, color: catColor(r.category) }));
  if (restCents) slices.push({ cents: restCents, color: "var(--ink3)" });
  const legend = [...main].sort((a, b) => (weight[a.st] ?? 2) - (weight[b.st] ?? 2) || b.cents - a.cents);

  const row = ({ category: c, cents: v, lim, st }) => {
    const note = !lim ? `${pct(v)}%`
      : st === "over" ? `${STATE_ICONS.over}oltre il limite di ${formatValuta(v - lim)}`
      : st === "warn" ? `${STATE_ICONS.warn}restano ${formatValuta(lim - v)}`
      : `${pct(v)}% · limite ${formatValuta(lim)}`;
    return `<li><div class="dl"${st ? ` data-s="${st}"` : ""} role="button" tabindex="0" data-cat-filter="${escapeHtml(c.id)}">
        <span class="dl-ic ic" style="--c:${catColor(c)}" aria-hidden="true">${catIcon(c)}</span>
        <span class="dl-t"><b>${escapeHtml(c.nome)}</b><small>${note}</small></span>
        <span class="dl-v money">${formatValuta(v)}<span class="sr-only">, apri i movimenti</span></span></div></li>`;
  };
  const others = rest.length
    ? `<li class="dl is-rest"><span class="dl-ic ic" style="--c:var(--ink3)" aria-hidden="true">${ICONS.varie}</span><span class="dl-t"><b>Altre ${rest.length}</b><small>${rest.map((r) => escapeHtml(r.category.nome)).join(", ")}</small></span><span class="dl-v money">${formatValuta(restCents)}</span></li>`
    : "";
  const more = grouped || state.showAllCats
    ? `<button type="button" class="cat-more" id="cat-more" aria-expanded="${Boolean(state.showAllCats)}">${state.showAllCats ? "Mostra meno" : "Tutte le categorie"}</button>`
    : "";
  /* prima il conto dei limiti: è la cosa su cui si può agire */
  const count = (st) => spent.filter((r) => r.st === st).length;
  const n1 = (n) => (n === 1 ? "vicina" : "vicine");
  const nOver = count("over"), nWarn = count("warn");
  const alerts = [["over", nOver, "oltre il limite"], ["warn", nWarn, n1(nWarn) + " al limite"]].filter(([, n]) => n)
    .map(([st, n, t]) => `<p class="cat-alert" data-s="${st}">${STATE_ICONS[st]}<span>${n} ${n === 1 ? "categoria" : "categorie"} ${t}</span></p>`).join("");
  $("#rings-scroll-list").innerHTML = `${alerts}<div class="donut-wrap"><div class="donut" id="cat-donut"></div>`
    + `<div class="donut-c" aria-hidden="true"><small>Speso</small><b class="money">${formatValuta(total)}</b></div></div>`
    + `<ul class="dls">${legend.map(row).join("")}${others}</ul>${more}`;
  drawDonut($("#cat-donut"), slices, `Spese del ciclo per categoria, totale ${formatValuta(total)}: ${bySize.map((r) => `${r.category.nome} ${pct(r.cents)}%`).join(", ")}`);
}

/* ---------- ultimi movimenti ---------- */
function renderRecentList(recentList) {
  const container = $("#recent-transactions-list");
  container.innerHTML = "";
  const n = ctx.store.data.transactions.length;
  $("#badge-totale-movimenti").textContent = `${n} ${n === 1 ? "totale" : "totali"}`;
  $("#recent-empty-state").classList.toggle("hidden", recentList.length > 0);
  recentList.forEach((tx) => container.appendChild(swipeable(createTxElement(tx), () => ctx.actions.removeTxWithUndo(tx.id))));
}

export function initHome() {
  const { state, actions } = ctx;
  $("#rings-scroll-list").addEventListener("click", (e) => {
    if (e.target.closest("#cat-more")) {
      state.showAllCats = !state.showAllCats;
      renderCategories(computeFinancials(ctx.store.data, new Date()));
      return;
    }
    const row = e.target.closest("[data-cat-filter]");
    if (!row) return;
    $("#select-category-filter").value = row.dataset.catFilter;
    state.monthOffset = 0;
    actions.switchTab("movimenti");
  });
  $("#oggi-pt").addEventListener("click", () => actions.switchTab("patrimonio"));
  $("#btn-all-mov").addEventListener("click", () => { state.monthOffset = 0; actions.switchTab("movimenti"); });
  $("#btn-comp").addEventListener("click", (e) => {
    const open = e.currentTarget.getAttribute("aria-expanded") !== "true";
    e.currentTarget.setAttribute("aria-expanded", String(open));
    $("#comp-card").classList.toggle("hidden", !open);
    if (open && !prefersReducedMotion()) $("#comp-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  /* la giornata scorre: aggiorno la clessidra ogni minuto mentre l'app è aperta */
  setInterval(() => { if (!document.hidden && state.activeTab === "oggi") { const n = new Date(), f = computeFinancials(ctx.store.data, n); renderHero(computeTodayQuota(f, n), f, n); } }, 60000);
  let w = window.innerWidth;
  window.addEventListener("resize", () => { if (window.innerWidth !== w) { w = window.innerWidth; actions.renderAll(); } });
}
