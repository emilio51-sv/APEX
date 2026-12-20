/**
 * Assistente AI, attraverso il server dell'assistente (worker-ai/).
 *
 * Si attiva dal Menu scrivendo il codice di accesso del server: resta solo su questo telefono
 * (data/assistant-access.js). Le richieste vanno al server (data/ai-client.js), che tiene la chiave
 * Anthropic come secret e le inoltra. Nel browser non c'è nessuna chiave Anthropic.
 * Al modello arrivano solo totali (core/ai-privacy.js), mai i singoli movimenti.
 * Senza codice non cambia niente. Il tasto ✦ in alto a destra compare solo con il codice.
 * Le spese proposte si salvano solo dopo il tocco su Registra.
 */
import { $, $$, prefersReducedMotion } from "./dom.js";
import { ctx } from "./context.js";
import { openSheet, closeAllModals, onSheetsClosed } from "./sheets.js";
import { readAiAccess, readAiNotes, writeAiAccess, readSpend, addSpend, readCostStats, addCostStat } from "../data/assistant-access.js";
import { createAiClient, looksLikeCode } from "../data/ai-client.js";
import { AI_SERVER_URL } from "../config.js";
import { answer, toApiMessages } from "../core/assistant-ai.js";
import { redactSensitive } from "../core/ai-privacy.js";
import { readChats, writeChats, chatTitle } from "../data/assistant-chats.js";
import { buildAiContext, historyForServer, chatTurns, proposalToTx, richText, partialRichText, spendSummary, formatDollars, costProfile, formatCost } from "../core/assistant.js";
import { parseEuroToCents } from "../core/money.js";
import { formatValuta } from "../core/money.js";
import { toLocalDateString, parseLocalDateString } from "../core/dates.js";
import { ICONS, catColor, blockColors } from "./icons.js";
import { notifyLogged } from "./reminder.js";
import { isInClosedCycle, rebuildSnapshots } from "../core/closed.js";

const ICON = {
  pen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>`,
  ask: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.4A8.5 8.5 0 1 1 21 12z"/></svg>`,
  pie: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3v9l6.5 6"/></svg>`,
  info: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`
};
const SUGGESTIONS = [
  { icon: "pen", text: "«caffè 1,30» · «pieno 60 ieri»", tag: "Registra", fill: "" },
  { icon: "ask", text: "Quanto ho speso in svago rispetto al solito?" },
  { icon: "pie", text: "Come divido i risparmi di questo mese?" }
];
const ALLOC_COLORS = ["var(--ok-f)", "var(--ink)", "#A46722", "var(--bars)", "#236EEF"];

let busy = false;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const server = (codice) => ({ url: AI_SERVER_URL, codice });

function errorText(e) {
  if (e.type === "non_configurato") return "Il server dell'assistente non è ancora configurato.";
  if (e.timeout) return "Il server dell'assistente non ha risposto in tempo. Riprova tra poco.";
  if (!navigator.onLine || e.status === 0) return "Sei offline. Quando torna la connessione riprova; intanto puoi registrare dal +.";
  if (e.noCredit) return "Il credito dell'account Anthropic del server è finito. Ricaricalo su platform.claude.com, alla voce Billing.";
  if (e.serverKey) return "La chiave Anthropic sul server manca o non è valida. Aggiornala e rilancia l'attivazione del server.";
  if (e.badCode) return "Il codice di accesso non è valido. Aggiornalo dal Menu, in Assistente AI.";
  if (e.locked) return "Troppi codici sbagliati: il server è bloccato per un'ora.";
  if (e.limit) return "Hai raggiunto il limite di uso dell'assistente. Riprova più tardi.";
  if (e.status === 429) return "Troppe richieste in poco tempo. Riprova tra poco.";
  if (e.status === 529 || e.status >= 500) return "Claude è molto occupato in questo momento. Riprova tra poco.";
  return "Non riesco a raggiungere l'assistente. Riprova tra poco.";
}

/* ---------- tasto in alto ---------- */
export function renderAssistantButton() {
  const on = Boolean(readAiAccess());
  const notes = readAiNotes();
  $("#ai-activate-sub").textContent = !AI_SERVER_URL ? "Da configurare: serve il server dell'assistente"
    : notes?.migrata ? "Da riattivare: ora passa dal tuo server, scrivi il codice"
    : "Spese a parole e domande sui tuoi soldi";
  $("#btn-ai").classList.toggle("hidden", !on);
  $("#ai-menu-on").classList.toggle("hidden", !on);
  $("#ai-menu-off").classList.toggle("hidden", on);
  $("#menu-ai").classList.toggle("is-on", on);
  renderCredit();
}

/* ---------- credito dell'API (solo nel Menu, solo con il codice) ---------- */
let lastFit = null;
function renderCosts(residualCents) {
  const st = readCostStats();
  const q = costProfile(st.domanda, "domanda", residualCents);
  const a = costProfile(st.consiglio, "consiglio", residualCents);
  const nLabel = (p) => (p.measured ? `media di ${p.measured} ${p.measured === 1 ? "risposta" : "risposte"}` : "stima");
  $("#ai-cost-q").textContent = formatCost(q.micros, !q.measured);
  $("#ai-cost-q-n").textContent = nLabel(q);
  $("#ai-cost-a").textContent = formatCost(a.micros, !a.measured);
  $("#ai-cost-a-n").textContent = nLabel(a);
  const n = (v) => v.toLocaleString("it-IT");
  lastFit = q.perCredit;
  $("#ai-cost-fit").textContent = q.perCredit != null
    ? `Con il credito rimasto fai circa ${n(q.perCredit)} domande, oppure ${n(a.perCredit)} consigli. Dal secondo messaggio di una chat costano meno: prompt e dati sono già in memoria.`
    : "Il consiglio costa di più perché ragiona Sonnet, un modello più capace. Dal secondo messaggio di una chat si spende meno: prompt e dati sono già in memoria.";
}

function renderCredit() {
  const access = readAiAccess();
  if (!access) return;
  const today = toLocalDateString(new Date());
  const sum = spendSummary(readSpend(), access.credit, today);
  renderCosts(access.credit ? sum.residualCents : null);
  $("#ai-spent-month").textContent = formatDollars(sum.monthCents);
  const res = $("#ai-residual");
  if (!access.credit) {
    $("#ai-residual-label").textContent = "Credito rimasto";
    res.textContent = "Scrivi il credito";
    res.classList.toggle("low", false);
  } else {
    const d = parseLocalDateString(access.credit.date).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
    $("#ai-residual-label").textContent = `Credito rimasto, stima su ${formatDollars(access.credit.cents)} caricati ${/^(8|11) /.test(d) ? "l’" : "il "}${d}`;
    res.textContent = formatDollars(sum.residualCents);
    res.classList.toggle("low", sum.residualCents < 200);
  }
  /* riga del Menu: solo quello che serve sapere a colpo d'occhio */
  $("#ai-menu-sub").textContent = !access.credit
    ? "Scrivi il credito caricato per sapere quanto ti resta"
    : `Credito ${formatDollars(sum.residualCents)}${lastFit != null ? ` · ${lastFit.toLocaleString("it-IT")} domande` : ""}`;
}

function openAiSettings() {
  renderCredit();
  openSheet($("#modal-ai-settings"));
}

function saveCredit(e) {
  e.preventDefault();
  const access = readAiAccess();
  const raw = $("#ai-credit-input").value.trim();
  const cents = parseEuroToCents(raw);
  if (!access || !Number.isInteger(cents) || cents <= 0) { $("#ai-credit-input").focus(); return; }
  writeAiAccess({ ...access, credit: { cents, date: toLocalDateString(new Date()) } });
  $("#ai-credit-input").value = "";
  $("#ai-credit-input").blur();
  renderCredit();
  ctx.actions.showToast("Credito salvato: da oggi conto la spesa da qui");
}

/* ---------- chat salvate sul telefono ---------- */
let chats = [];          /* vedi data/assistant-chats.js */
let current = null;      /* chat aperta, null = nuova */
let view = "chat";       /* "chat" o "list" */

const persist = () => writeChats(chats);
const turnsOf = (chat) => (chat ? chatTurns(chat.items) : []);

function whenLabel(ms) {
  const d = new Date(ms);
  const today = toLocalDateString(new Date());
  const ds = toLocalDateString(d);
  if (ds === today) return d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (ds === toLocalDateString(y)) return "Ieri";
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}

/* Transizioni del foglio: solo opacità e spostamento, curva senza rimbalzo, come l'apertura. */
const EASE = "cubic-bezier(.32, .72, 0, 1)";
function motion(el, frames, ms = 260) {
  if (!el || prefersReducedMotion() || !el.animate) return null;
  return el.animate(frames, { duration: ms, easing: EASE, fill: "backwards" });
}
/* contenuto nuovo nel foglio: entra scorrendo di poco nel verso della navigazione */
const slideIn = (dir) => motion(log(), [{ opacity: 0, transform: `translateX(${dir * 14}px)` }, { opacity: 1, transform: "none" }]);

function setView(v) {
  view = v;
  const sheet = $("#modal-ai");
  sheet.classList.toggle("ai-listing", v === "list");
  const title = v === "list" ? "Le tue chat" : "Assistente";
  const t = $("#modal-ai-title").firstChild;
  if (t.textContent !== title) { t.textContent = title; motion($("#modal-ai-title"), [{ opacity: 0 }, { opacity: 1 }], 200); }
  $("#ai-chats").setAttribute("aria-pressed", String(v === "list"));
}

function renderList(dir = 0) {
  setView("list");
  if (dir) slideIn(dir);
  const l = log();
  if (!chats.length) {
    l.innerHTML = `<div class="ai-hello"><p>Nessuna chat salvata. Le chat restano solo su questo iPhone.</p></div>`;
    return;
  }
  l.innerHTML = `<ul class="ai-list">${chats.map((c) => `<li>
      <button type="button" class="ai-chat" data-open="${esc(c.id)}"><b>${esc(c.title)}</b><small>${whenLabel(c.updatedAt)}</small></button>
      <button type="button" class="ai-del" data-del="${esc(c.id)}" aria-label="Elimina la chat ${esc(c.title)}">${ICON.trash}</button></li>`).join("")}</ul>`;
  l.scrollTop = 0;
  l.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => openChat(b.dataset.open)));
  l.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => deleteChat(b.dataset.del)));
}

function openChat(id) {
  current = chats.find((c) => c.id === id) || null;
  renderChat(1);
}

function newChat() {
  current = null;
  renderChat(view === "list" ? 1 : -1);
  $("#ai-input").focus({ preventScroll: true });
}

function deleteChat(id) {
  const idx = chats.findIndex((c) => c.id === id);
  if (idx === -1) return;
  const [removed] = chats.splice(idx, 1);
  persist();
  if (current && current.id === id) current = null;
  const row = log().querySelector(`[data-del="${CSS.escape(id)}"]`)?.closest("li");
  const anim = row && motion(row, [{ opacity: 1, height: `${row.offsetHeight}px` }, { opacity: 0, height: "0px" }], 240);
  const redraw = () => { if (view === "list") renderList(); };
  if (anim) { row.style.overflow = "hidden"; anim.onfinish = redraw; anim.effect.updateTiming({ fill: "forwards" }); } else redraw();
  ctx.actions.showToast("Chat eliminata", () => {
    chats.splice(Math.min(idx, chats.length), 0, removed);
    persist();
    if (view !== "list") return;
    renderList();
    const back = log().querySelector(`[data-del="${CSS.escape(id)}"]`)?.closest("li");
    motion(back, [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], 260);
  });
}

function renderChat(dir = 0) {
  setView("chat");
  if (dir) slideIn(dir);
  log().innerHTML = "";
  if (!current || !current.items.length) { renderHello(); return; }
  current.items.forEach((it) => { if (it.role === "user") addMine(it.text); else renderReply(it); });
  scrollDown();
}

/* ---------- conversazione ---------- */
function log() { return $("#ai-log"); }
function scrollDown() { const l = log(); l.scrollTop = l.scrollHeight; }
/* segue il testo che si scrive solo se chi legge è già in fondo */
function keepBottom() { const l = log(); if (l.scrollHeight - l.scrollTop - l.clientHeight < 90) l.scrollTop = l.scrollHeight; }

/* Fa comparire il testo in arrivo con un ritmo costante: i pezzi dell'API arrivano a scatti,
   qui escono pochi caratteri per fotogramma, in base al tempo e non alla frequenza dello schermo. */
function typewriter(el) {
  let target = "", shown = 0, raf = 0, done = null, last = 0;
  const rm = prefersReducedMotion();
  const paint = () => { el.innerHTML = partialRichText(target.slice(0, shown)); keepBottom(); };
  const tick = (now) => {
    raf = 0;
    const left = target.length - shown;
    if (left <= 0) { last = 0; if (done) { done(); done = null; } return; }
    const dt = last ? Math.min(64, now - last) : 16;
    last = now;
    /* almeno 60 caratteri al secondo; con molto testo in attesa accelera e lo recupera in meno di un secondo */
    shown += Math.max(1, Math.round(dt * Math.max(0.06, left / 300)));
    paint();
    raf = requestAnimationFrame(tick);
  };
  return {
    get started() { return target.length > 0; },
    push(t) {
      if (!target) el.classList.remove("ai-wait");
      target += t;
      if (rm) { shown = target.length; paint(); } else if (!raf) raf = requestAnimationFrame(tick);
    },
    finish() {
      return new Promise((res) => {
        if (rm || shown >= target.length) { res(); return; }
        done = res;
        setTimeout(() => { if (done) { done(); done = null; } }, 4000); /* app in background: niente attese infinite */
      });
    },
    stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  };
}

/* gli elementi aggiunti da qui in poi entrano con una dissolvenza */
function fadeInFrom(count) { [...log().children].slice(count).forEach((n) => n.classList.add("ai-new")); }

function renderHello() {
  log().innerHTML = `<div class="ai-hello"><h3>Ciao.<br>Cosa ti serve?</h3><p>Scrivi una spesa come la diresti a voce, o fai una domanda sui tuoi soldi.</p>
    <div class="ai-sug">${SUGGESTIONS.map((s, i) => `<button type="button" data-sug="${i}">${ICON[s.icon]}<span>${esc(s.text)}</span>${s.tag ? `<i>${s.tag}</i>` : ""}</button>`).join("")}</div></div>`;
  log().querySelectorAll("[data-sug]").forEach((b) => b.addEventListener("click", () => {
    const s = SUGGESTIONS[Number(b.dataset.sug)];
    if (s.fill === "") { $("#ai-input").focus(); return; }
    send(s.text);
  }));
}

function addMine(text) {
  log().querySelector(".ai-hello")?.remove();
  const d = document.createElement("div");
  d.className = "ai-me"; d.textContent = text;
  log().append(d);
}

function addText(html, cls = "") {
  const d = document.createElement("div");
  d.className = `ai-it ${cls}`.trim(); d.innerHTML = html;
  log().append(d);
  return d;
}

function renderReply(item) {
  const reply = item.reply;
  if (reply.kind === "spese" && Array.isArray(reply.spese)) renderProposals(item);
  else if (reply.kind === "consiglio" && Array.isArray(reply.voci)) renderAdvice(reply);
  else addText(richText(reply.text || "Non ho una risposta."));
}

function dayLabel(dateStr) {
  const today = toLocalDateString(new Date());
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (dateStr === today) return "oggi";
  const d = parseLocalDateString(dateStr).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
  return dateStr === toLocalDateString(y) ? `ieri, ${d}` : d;
}

function txCard(tx, tag = "button") {
  const cats = ctx.store.data.categories;
  const cat = cats.find((c) => c.id === tx.categoryId);
  const isIncome = tx.type === "income";
  const color = isIncome ? null : blockColors(catColor(cat?.key || tx.categoryId));
  const icon = isIncome ? ICONS.income : (ICONS[cat?.key || tx.categoryId] || ICONS.varie);
  const what = isIncome ? "Entrata extra" : (cat?.nome || "Varie");
  const attrs = tag === "button" ? `type="button" aria-label="Modifica ${esc(tx.note || what)}"` : "";
  return `<${tag} ${attrs} class="ai-card ai-tx">
    <span class="ic" style="${isIncome ? "background:var(--ok-f);color:#fff" : `background:${color.bg};color:${color.ink}`}">${icon}</span>
    <div><b>${esc(tx.note || what)}</b><small>${esc(what)} · ${dayLabel(tx.date)}</small></div>
    <span class="money ${isIncome ? "pos" : ""}">${isIncome ? "+" : ""}${formatValuta(tx.amountCents)}</span></${tag}>`;
}

const doneHtml = (n, total) => `<p class="ai-done">${ICON.check}<span>${n === 1 ? "Registrata" : `Registrate ${n}`}${total ? ` · ${formatValuta(total)}` : ""}</span></p>`;

/** Schede da confermare. `item.saved` ricorda cosa è successo, così una chat riaperta non registra due volte. */
function renderProposals(item) {
  const { store } = ctx;
  const reply = item.reply;
  const today = toLocalDateString(new Date());
  let list = reply.spese.map((p) => proposalToTx(p, store.data.categories, today)).filter(Boolean);
  addText(richText(reply.text));
  const box = document.createElement("div");
  box.className = "ai-props";
  log().append(box);
  if (item.saved) {
    box.innerHTML = item.saved === "undone" ? `<p class="ai-muted">Annullato.</p>`
      : item.saved === "edited" ? `<p class="ai-muted">Aperta nel foglio del +.</p>`
      : `${(item.savedList || list).map((t) => txCard(t, "div")).join("")}${doneHtml((item.savedList || list).length, 0)}`;
    return;
  }

  const draw = () => {
    if (!list.length) { box.innerHTML = `<p class="ai-muted">Nessuna spesa da registrare.</p>`; return; }
    box.innerHTML = `${list.map((t) => txCard(t)).join("")}
      <p class="ai-muted">Tocca una spesa per cambiarla.</p>
      <div class="ai-acts"><button type="button" class="btn btn-primary" data-save>${list.length === 1 ? "Registra" : `Registra ${list.length} ${list.every((t) => t.type === "income") ? "entrate" : "spese"}`}</button></div>`;
    box.querySelectorAll(".ai-tx").forEach((b, i) => b.addEventListener("click", () => {
      const tx = list[i];
      list = list.filter((_, j) => j !== i);
      reply.spese = reply.spese.filter((_, j) => j !== i);
      if (!list.length) item.saved = "edited";
      persist();
      draw();
      ctx.actions.openTxModal({ ...tx, id: "" }, { asNew: true });
    }));
    box.querySelector("[data-save]").addEventListener("click", () => {
      const saved = list;
      list = [];
      saveAll(saved, box, item);
    });
  };
  draw();
}

function saveAll(list, box, item) {
  const { store, actions } = ctx;
  const today = toLocalDateString(new Date());
  const base = Date.now();
  const touchesClosed = list.some((t) => isInClosedCycle(store.data, t.date, new Date()));
  const resync = () => { if (touchesClosed) store.setSnapshots(rebuildSnapshots(store.data, new Date())); };
  const ids = list.map((tx, i) => {
    const id = crypto.randomUUID ? crypto.randomUUID() : `tx_${base}_${i}`;
    store.addTx({ ...tx, id, createdAt: base + i });
    return id;
  });
  resync();
  item.saved = "yes";
  item.savedList = list;
  persist();
  if (list.some((t) => t.date === today)) notifyLogged();
  try { navigator.vibrate && navigator.vibrate(10); } catch (e) { /* non supportato */ }
  actions.renderAll();
  const total = list.filter((t) => t.type === "expense").reduce((a, t) => a + t.amountCents, 0);
  box.innerHTML = doneHtml(list.length, total);
  actions.showToast(`${list.length === 1 ? "1 movimento registrato" : `${list.length} movimenti registrati`}`, () => {
    ids.forEach((id) => store.removeTx(id));
    resync();
    item.saved = "undone";
    persist();
    box.innerHTML = `<p class="ai-muted">Annullato.</p>`;
    actions.renderAll();
  });
}

function renderAdvice(reply) {
  const total = reply.voci.reduce((a, v) => a + v.euro, 0) || 1;
  if (reply.text) addText(richText(reply.text));
  const card = document.createElement("div");
  card.className = "ai-card";
  const head = reply.periodo || reply.origine
    ? `<div class="ai-alloc-h"><b class="money">${formatValuta(total * 100).replace(",00", "")}</b><span>${esc([reply.periodo, reply.origine].filter(Boolean).join(" · "))}</span></div>` : "";
  card.innerHTML = `<div class="ai-alloc">${head}
    <div class="stack" aria-hidden="true">${reply.voci.map((v, i) => `<i style="flex:${v.euro};background:${ALLOC_COLORS[i % ALLOC_COLORS.length]}"></i>`).join("")}</div>
    ${reply.voci.map((v, i) => `<div class="r"><b><span class="dot" style="background:${ALLOC_COLORS[i % ALLOC_COLORS.length]}"></span>${esc(v.nome)}</b><span class="money">${formatValuta(v.euro * 100).replace(",00", "")}</span><small>${esc(v.motivo)} <span class="sr-only">(${Math.round((v.euro / total) * 100)}%)</span></small></div>`).join("")}
    </div>${ctx.store.data.settings.liquidity ? `<button type="button" class="btn btn-primary btn-block ai-apply">Applica alla Cassa risparmi</button>` : ""}<p class="ai-note">${ICON.info}<span>Indicazioni generali sui tuoi numeri, non consulenza personalizzata. Non indico prodotti né il momento per comprare.</span></p>`;
  const apply = card.querySelector(".ai-apply");
  if (apply) apply.addEventListener("click", () => applyAdvice(reply));
  log().append(card);
}

/** Porta la divisione dell'assistente nel foglio "Dividi i risparmi", da confermare. */
function applyAdvice(reply) {
  const sum = (t) => reply.voci.filter((v) => v.tipo === t).reduce((a, v) => a + v.euro * 100, 0);
  closeAllModals();
  setTimeout(() => ctx.actions.openDestina?.({ amountCents: reply.voci.reduce((a, v) => a + v.euro * 100, 0), fundCents: sum("fondo"), investCents: sum("investimento"), voci: reply.voci }), 320);
}

/** Apre l'assistente in una chat nuova e fa subito la domanda (dalla Cassa risparmi). */
export function askAssistant(text) {
  if (!readAiAccess()) return;
  current = null;
  openAssistant();
  send(text);
}

async function send(text) {
  const access = readAiAccess();
  const q = String(text || "").trim();
  if (!q || busy || !access) return;
  busy = true;
  if (view === "list") renderChat(1);
  $("#ai-input").value = "";
  syncSend();
  addMine(q);
  if (!current) {
    current = { id: crypto.randomUUID ? crypto.randomUUID() : `chat_${Date.now()}`, title: chatTitle(q), updatedAt: Date.now(), items: [] };
    chats.unshift(current);
  }
  const chat = current;
  const history = toApiMessages(historyForServer([...turnsOf(chat), { role: "user", text: q }]));
  /* IBAN, numeri di carta e codici fiscali non partono: lo diciamo, la chat sul telefono resta com'è */
  const removed = redactSensitive(q).found;
  if (removed.length) addText(`<p>${esc(`Non ho inviato ${removed.join(", ")}: al server parte il messaggio senza.`)}</p>`, "ai-muted");
  const typing = addText(`<span class="ai-typing" aria-label="Sto scrivendo"><i></i><i></i><i></i></span>`, "ai-wait");
  [typing.previousElementSibling, typing].forEach((n) => n && n.classList.add("ai-new"));
  scrollDown();
  const tw = typewriter(typing);
  try {
    const reply = await answer(createAiClient(server(access.codice)), {
      about: access.about,
      messages: history,
      context: buildAiContext(ctx.store.data, new Date())
    }, { onText: (t) => tw.push(t) });
    addSpend(toLocalDateString(new Date()), reply.costMicros);
    addCostStat(reply.kind === "consiglio" ? "consiglio" : "domanda", reply.costMicros);
    const item = { role: "assistant", reply };
    chat.items.push({ role: "user", text: q }, item);
    chat.updatedAt = Date.now();
    persist();
    if (current === chat && view === "chat" && typing.isConnected) {
      if (reply.kind === "testo" && tw.started) {
        await tw.finish();
        typing.innerHTML = richText(reply.text);
      } else {
        tw.stop();
        const at = [...log().children].indexOf(typing);
        typing.remove();
        renderReply(item);
        fadeInFrom(at);
      }
    } else { tw.stop(); typing.remove(); }
  } catch (e) {
    tw.stop();
    typing.remove();
    if (!chat.items.length) { chats = chats.filter((c) => c !== chat); if (current === chat) current = null; }
    addText(`<p>${esc(errorText(e))}</p>`, "ai-err");
  } finally {
    busy = false;
    syncSend();
    scrollDown();
  }
}

function syncSend() { $("#ai-send").disabled = busy || !$("#ai-input").value.trim(); }

/* ---------- dettatura ---------- */
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function stopMic() { if (rec) { try { rec.abort(); } catch (e) { /* già fermo */ } rec = null; } $("#ai-mic").classList.remove("listening"); }
function toggleMic() {
  if (!SpeechRecognition) { $("#ai-input").placeholder = "Usa il microfono della tastiera"; $("#ai-input").focus(); return; }
  if (rec) { stopMic(); return; }
  rec = new SpeechRecognition();
  rec.lang = "it-IT";
  rec.interimResults = false;
  rec.onresult = (ev) => { const t = ev.results[0]?.[0]?.transcript || ""; $("#ai-input").value = t; syncSend(); if (t) send(t); };
  rec.onend = () => { $("#ai-mic").classList.remove("listening"); rec = null; };
  rec.onerror = () => stopMic();
  $("#ai-mic").classList.add("listening");
  try { rec.start(); } catch (e) { stopMic(); }
}

/* ---------- tastiera di iOS ----------
   Con la tastiera aperta iOS non accorcia 100dvh e sposta la pagina: il foglio va messo a mano
   nell'area visibile (visualViewport), altrimenti finisce sotto la tastiera o fuori posto. */
function fitToKeyboard() {
  const sheet = $("#modal-ai");
  const vv = window.visualViewport;
  if (!vv || !sheet.classList.contains("open")) return;
  const keyboard = window.innerHeight - vv.height > 120;
  sheet.classList.toggle("kb", keyboard);
  if (keyboard) {
    sheet.style.top = `${Math.round(vv.offsetTop + 8)}px`;
    sheet.style.height = `${Math.round(vv.height - 16)}px`;
  } else {
    sheet.style.top = "";
    sheet.style.height = "";
  }
  scrollDown();
}
function resetKeyboardFit() {
  const sheet = $("#modal-ai");
  sheet.classList.remove("kb");
  sheet.style.top = "";
  sheet.style.height = "";
}

/* ---------- apertura e codice ---------- */
export function openAssistant() {
  if (!readAiAccess()) return;
  chats = readChats();
  if (current) current = chats.find((c) => c.id === current.id) || null;
  renderChat();
  syncSend();
  openSheet($("#modal-ai"));
  scrollDown();
}

function openKeySheet() {
  const access = readAiAccess();
  const notes = readAiNotes();
  $("#ai-key-input").value = "";
  $("#ai-about").value = notes?.about || "";
  $("#ai-key-input").placeholder = access ? "Già salvato: lascia vuoto per tenerlo" : "Il codice scelto per il server";
  $("#ai-steps").classList.toggle("hidden", Boolean(access));
  $("#ai-key-off").classList.toggle("hidden", !access);
  $("#ai-key-save").textContent = access ? "Salva" : "Attiva";
  $("#ai-key-save").disabled = !AI_SERVER_URL;
  if (!AI_SERVER_URL) showKeyMsg("Il server dell'assistente non è ancora configurato: va attivato una volta da GitHub (worker-ai/LEGGIMI.md).");
  /* avviso informativo, non un errore: la chiave è già stata tolta dal telefono */
  else if (notes?.migrata && !access) showKeyMsg("La chiave Anthropic non sta più su questo iPhone: è stata cancellata. Ora l'assistente passa dal tuo server: scrivi il codice di accesso e revoca la vecchia chiave su platform.claude.com.", true);
  else showKeyMsg("");
  openSheet($("#modal-ai-key"));
}

function showKeyMsg(text, ok = false) {
  const m = $("#ai-key-msg");
  m.classList.toggle("hidden", !text);
  m.classList.toggle("ok", ok);
  m.innerHTML = text ? `${ok ? ICON.check : ""}<span>${esc(text)}</span>` : "";
}

async function saveKey(e) {
  e.preventDefault();
  if (!AI_SERVER_URL) return;
  const prev = readAiAccess();
  const notes = readAiNotes();
  const typed = $("#ai-key-input").value.trim();
  const codice = typed || prev?.codice || "";
  const about = $("#ai-about").value.trim();
  if (!codice) { showKeyMsg("Scrivi il codice di accesso del server."); return; }
  if (!looksLikeCode(codice)) { showKeyMsg("Il codice ha almeno 12 caratteri, senza spazi."); return; }
  const btn = $("#ai-key-save");
  btn.disabled = true;
  try {
    if (typed) await createAiClient(server(codice)).check();
    writeAiAccess({ codice, about, credit: prev?.credit || notes?.credit || null });
    renderAssistantButton();
    showKeyMsg(prev ? "Salvato." : "Codice valido. Assistente attivo: lo trovi in alto a destra.", true);
    $("#ai-key-off").classList.remove("hidden");
    setTimeout(closeAllModals, 1200);
  } catch (err) {
    showKeyMsg(err.badCode ? "Codice non valido. Controlla il secret AI_CODICE del server." : errorText(err));
  } finally { btn.disabled = false; }
}

function turnOff() {
  writeAiAccess(null);
  chats = []; current = null;
  writeChats([]);
  renderAssistantButton();
  closeAllModals();
  ctx.actions.showToast("Assistente disattivato: codice e chat cancellati da questo iPhone");
}

export function initAssistant() {
  renderAssistantButton();
  $("#btn-ai").addEventListener("click", openAssistant);
  $("#ai-chats").addEventListener("click", () => (view === "list" ? renderChat(1) : renderList(-1)));
  $("#ai-new").addEventListener("click", newChat);
  $("#ai-credit-form").addEventListener("submit", saveCredit);
  $$('[data-tab="impostazioni"]').forEach((b) => b.addEventListener("click", renderCredit));
  $("#ai-activate").addEventListener("click", openKeySheet);
  $("#ai-manage").addEventListener("click", openKeySheet);
  $("#ai-menu-on").addEventListener("click", openAiSettings);
  $("#ai-form").addEventListener("submit", (e) => { e.preventDefault(); send($("#ai-input").value); });
  $("#ai-input").addEventListener("input", syncSend);
  $("#ai-mic").addEventListener("click", toggleMic);
  $("#ai-key-form").addEventListener("submit", saveKey);
  $("#ai-key-off").addEventListener("click", turnOff);
  onSheetsClosed(() => { stopMic(); resetKeyboardFit(); });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fitToKeyboard);
    window.visualViewport.addEventListener("scroll", fitToKeyboard);
  }
  $("#ai-input").addEventListener("focus", () => setTimeout(fitToKeyboard, 50));
}
