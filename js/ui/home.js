/**
 * Scheda "Oggi": quota del giorno, barra del budget del ciclo speso,
 * saldo del ciclo, indicatori, spesa giornaliera, risparmi, piani, categorie, composizione, ultimi movimenti.
 */
import { $, escapeHtml, prefersReducedMotion } from "./dom.js";
import { ctx } from "./context.js";
import { ICONS, STATE_ICONS, catColor } from "./icons.js";
import { formatValuta, splitAmount } from "../core/money.js";
import { renderHelpHint } from "./tour.js";
import { renderBackupCard } from "./backup.js";
import { renderBankCard } from "./banca.js";
import { renderSalaryPrompt } from "./salary.js";
import { renderKpiTiles } from "./kpi.js";
import {
  computeFinancials, computeTodayQuota, dayLeft, categoryBreakdown, getRecentTransactions, limitStatus
} from "../core/budget.js";
import { createTxElement } from "./items.js";
import { enterMosaic } from "./motion.js";
import { drawBalance } from "./charts.js";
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

  /* cifra grande: saldo del ciclo */
  setHeroAmount(fin.availableCents);
  const days = fin.daysRemaining;
  $("#hero-sub").innerHTML = fin.availableCents < 0
    ? "Sotto zero: il disavanzo passa al prossimo ciclo"
    : `da spendere in <b>${days} ${days === 1 ? "giorno" : "giorni"}</b>, oggi incluso`;

  /* riga secondaria: quota di oggi (la cifra si tinge di stato quando la quota è superata) */
  $("#today-v").classList.toggle("over-txt", !!overToday && q.quotaCents !== 0 && q.tomorrowCents === null);
  const tomorrow = q.tomorrowCents !== null ? q.tomorrowCents : null;
  const k = $("#today-k"), v = $("#today-v"), sub = $("#today-s");
  if (q.quotaCents === 0) {
    k.textContent = "Puoi spendere oggi";
    v.innerHTML = bigHTML(0);
    sub.innerHTML = `Il disponibile del ciclo è esaurito${q.spentTodayCents ? ` · spesi oggi <span class="money">${formatValuta(q.spentTodayCents)}</span>` : ""}`;
  } else if (overToday) {
    k.textContent = tomorrow !== null ? "Da domani, al giorno" : "Quota di oggi superata";
    v.innerHTML = bigHTML(tomorrow !== null ? tomorrow : -q.remainingCents);
    /* se il titolo dice già «Quota di oggi superata», la riga sotto spiega di quanto rispetto alla quota, senza ripetersi */
    sub.innerHTML = tomorrow !== null
      ? `Quota di oggi superata di <b class="money">${formatValuta(-q.remainingCents)}</b>`
      : `spesi oggi <span class="money">${formatValuta(q.spentTodayCents)}</span> su una quota di <b class="money">${formatValuta(q.quotaCents)}</b>`;
  } else {
    k.textContent = "Puoi spendere oggi";
    v.innerHTML = bigHTML(q.remainingCents);
    sub.innerHTML = `di <b class="money">${formatValuta(q.quotaCents)}</b> · già spesi oggi <span class="money">${formatValuta(q.spentTodayCents)}</span>`;
  }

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
  drawBalance({ plot: $("#lc"), value: $("#lc-v"), sub: $("#lc-s") }, fin, fc);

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
  renderRecentList(getRecentTransactions(store.data.transactions, 5));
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
    : d > 0 ? `In anticipo di <b class="money">${euro(d)}</b> sul previsto`
    : `Sopra il previsto di <b class="money">${euro(-d)}</b>`;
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
  const row = (name, catId, amount, sub) => `<div class="item" style="--c:${catColor(cat(catId).key)}"><span class="ic">${ICONS[cat(catId).key] || ICONS.varie}</span><span class="item-meta"><span class="item-title">${escapeHtml(name)}</span><span class="item-sub">${sub}</span></span><span class="item-amt money">−${formatValuta(amount)}</span></div>`;
  card.innerHTML = (tomorrow.length ? `<p class="eyebrow">Domani in automatico</p>${tomorrow.map(({ recurring: r }) => row(r.name, r.categoryId, r.amountCents, "spesa fissa · già accantonata")).join("")}` : "")
    + (today.length ? `<p class="eyebrow">Registrate oggi in automatico</p>${today.map((t) => row(t.note, t.categoryId, t.amountCents, "non riduce la quota di oggi")).join("")}` : "");
}

/* ---------- categorie ---------- */
/**
 * Righe con barre bianche. Prima le categorie oltre o vicino al limite, poi le altre per importo.
 * Senza limite la barra è relativa alla categoria più alta; con un limite la barra arriva al limite,
 * una tacca lo segna e lo sforamento è tratteggiato. Lo stato è scritto con icona e parole, mai solo col colore.
 * Chiuse si vedono le prime quattro più "Altre"; "Tutte le categorie" mostra anche quelle a zero.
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
  const all = rows.map((r) => {
    const lim = r.category.limitCents > 0 ? r.category.limitCents : null;
    return { ...r, lim, st: lim && r.cents > 0 ? limitStatus(r.cents, lim) : null };
  }).sort((a, b) => (weight[a.st] ?? 2) - (weight[b.st] ?? 2) || b.cents - a.cents);
  const spent = all.filter((r) => r.cents > 0);
  const pct = (v) => Math.round((v / total) * 100);
  const grouped = spent.length > 5;
  const shown = state.showAllCats ? all : grouped ? spent.slice(0, 4) : spent;
  const rest = state.showAllCats || !grouped ? [] : spent.slice(4);
  const restCents = rest.reduce((t, r) => t + r.cents, 0);

  const row = ({ category: c, cents: v, lim, st }) => {
    /* una regola sola: senza limite la barra è la quota sul totale speso (46% = barra al 46%), con limite è la strada verso il limite */
    const base = lim ? Math.max(lim, v) : total;
    const fill = (Math.min(v, lim || v) / base) * 100;
    const over = lim && v > lim ? ((v - lim) / base) * 100 : 0;
    const note = !lim ? (v ? `${pct(v)}% delle spese` : "nessuna spesa")
      : st === "over" ? `${STATE_ICONS.over}oltre il limite di ${formatValuta(v - lim)}`
      : st === "warn" ? `${STATE_ICONS.warn}restano ${formatValuta(lim - v)} su ${formatValuta(lim)}`
      : `restano ${formatValuta(lim - v)} su ${formatValuta(lim)}`;
    const aria = `${escapeHtml(c.nome)}: ${formatValuta(v)}${v ? `, ${pct(v)}% delle spese` : ""}${lim ? `, limite ${formatValuta(lim)}${st === "over" ? ", superato" : st === "warn" ? ", quasi raggiunto" : ""}` : ""}, apri i movimenti`;
    return `<div class="cr${v ? "" : " is-zero"}"${st ? ` data-s="${st}"` : ""} role="button" tabindex="0" data-cat-filter="${escapeHtml(c.id)}" aria-label="${aria}">
        <span class="cr-ic" style="--c:${catColor(c.key)}" aria-hidden="true">${ICONS[c.key] || ICONS.varie}</span>
        <span class="cr-main" aria-hidden="true"><span class="cr-l"><b>${escapeHtml(c.nome)}</b><span class="money">${formatValuta(v)}</span></span>
        <span class="cr-bar"><i style="width:${fill}%"></i>${over ? `<i class="ov" style="left:${fill}%;width:${over}%"></i>` : ""}${lim ? `<em style="left:${(lim / base) * 100}%"></em>` : ""}</span>
        <small class="cr-n">${note}</small></span></div>`;
  };
  const others = rest.length
    ? `<div class="cr is-rest" aria-label="Altre ${rest.length} categorie: ${formatValuta(restCents)}"><span class="cr-ic" style="--c:${catColor("varie")}" aria-hidden="true">${ICONS.varie}</span><span class="cr-main" aria-hidden="true"><span class="cr-l"><b>Altre ${rest.length} categorie</b><span class="money">${formatValuta(restCents)}</span></span><span class="cr-bar"><i style="width:${(restCents / total) * 100}%"></i></span><small class="cr-n">${rest.map((r) => escapeHtml(r.category.nome)).join(", ")}</small></span></div>`
    : "";
  const more = all.length > shown.length || state.showAllCats
    ? `<button type="button" class="cat-more" id="cat-more" aria-expanded="${state.showAllCats}">${state.showAllCats ? "Mostra meno" : "Tutte le categorie e i limiti"}</button>`
    : "";
  $("#rings-scroll-list").innerHTML = `<div class="crs">${shown.map(row).join("")}${others}</div>${more}`;
}

/* ---------- ultimi movimenti ---------- */
function renderRecentList(recentList) {
  const container = $("#recent-transactions-list");
  container.innerHTML = "";
  const n = ctx.store.data.transactions.length;
  $("#badge-totale-movimenti").textContent = `${n} ${n === 1 ? "totale" : "totali"}`;
  $("#recent-empty-state").classList.toggle("hidden", recentList.length > 0);
  recentList.forEach((tx) => container.appendChild(createTxElement(tx)));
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
