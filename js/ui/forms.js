/** Fogli di inserimento: movimento (con voce), spesa fissa, piano di accumulo. */
import { $, $$, escapeHtml } from "./dom.js";
import { ctx } from "./context.js";
import { BACKSPACE_ICON, catColor, catIcon } from "./icons.js";
import { todayQuota, previewHero, rippleHero, heroStatus } from "./home.js";
import { limitNotice, spentByCategory } from "./limits.js";
import { notifyLogged } from "./reminder.js";
import { confirmAction } from "./native.js";
import { openSheet, closeAllModals, onSheetsClosed } from "./sheets.js";
import { formatValuta, centsToInput, groupThousands } from "../core/money.js";
import { toLocalDateString, isDateString, parseLocalDateString, addDays } from "../core/dates.js";
import { nextDueDate } from "../core/recurring.js";
import { getPayrollCycle } from "../core/cycle.js";
import { goalPlan } from "../core/goals.js";
import { monthlyShare } from "../core/budget.js";
import { parseItalianSpokenAmount } from "../core/voice.js";
import { frequentExpenses, categoriesByUse, categoryForNote } from "../core/suggest.js";
import { parseAmountInput } from "../data/validate.js";
import { previewClosedChange, describeClosedChange, isInClosedCycle, rebuildSnapshots } from "../core/closed.js";

const newId = (prefix) => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${prefix}_${Date.now()}`);

/* =========================================================
   MOVIMENTO: tastierino, anteprima sulla quota di oggi, categorie
   ========================================================= */
let buf = "";

/** Centesimi dal testo del tastierino ("12,5" → 1250). */
const bufCents = () => {
  if (!buf) return 0;
  const [e, d = ""] = buf.split(",");
  return Number(e || 0) * 100 + Number((d + "00").slice(0, 2));
};
const txType = () => document.querySelector('input[name="tx-type"]:checked').value;

function clearAmountError() {
  $("#tx-amount").classList.remove("is-error");
  $("#tx-amount").removeAttribute("aria-invalid");
  $("#tx-amount-error").textContent = "";
}
function showAmountError(message) {
  const box = $("#tx-amount");
  box.classList.remove("is-error"); void box.offsetWidth;
  box.classList.add("is-error");
  box.setAttribute("aria-invalid", "true");
  $("#tx-amount-error").textContent = message;
}

/** Il movimento come verrebbe salvato, per l'anteprima e per il salvataggio. */
function draftTx() {
  const { store } = ctx;
  const editId = $("#tx-edit-id").value;
  const existing = editId ? store.findTx(editId) : null;
  const isQuick = Boolean(store.data.settings.quickMode);
  const picked = document.querySelector('input[name="tx-category"]:checked')?.value || "varie";
  const type = txType();
  return {
    id: editId || newId("tx"),
    type,
    amountCents: bufCents(),
    /* un'entrata extra non ha categoria: non pesa su categorie, limiti e spese */
    ...(type === "income" ? {} : { categoryId: isQuick ? (existing?.categoryId || "varie") : picked }),
    date: $("#tx-date").value || toLocalDateString(new Date()),
    note: $("#tx-note").value.trim(),
    createdAt: existing?.createdAt || Date.now(),
    ...(existing?.recurringId ? { recurringId: existing.recurringId } : {})
  };
}

/**
 * Anteprima sui cicli già chiusi: il movimento in preparazione (o la sua eliminazione)
 * tocca un ciclo chiuso? Allora ne ricalcolo il saldo e il riporto.
 * @returns {object|null} null se non tocca cicli chiusi
 */
function closedPreview(draft, remove = false) {
  const data = ctx.store.data, now = new Date();
  const existing = data.transactions.find((t) => t.id === draft.id);
  const touches = isInClosedCycle(data, draft.date, now) || (existing && isInClosedCycle(data, existing.date, now));
  if (!touches) return null;
  return previewClosedChange(data, (d) => {
    d.transactions = d.transactions.filter((t) => t.id !== draft.id);
    if (!remove && draft.amountCents) d.transactions.unshift(draft);
  }, now);
}

/** Dopo un annullamento: le fotografie tornano a seguire i movimenti. */
function resyncClosed() { ctx.store.setSnapshots(rebuildSnapshots(ctx.store.data, new Date())); }

/** Quota di oggi se il movimento in preparazione fosse già registrato. */
function quotaWith(draft) {
  const data = ctx.store.data;
  const others = data.transactions.filter((t) => t.id !== draft.id);
  return todayQuota({ ...data, transactions: draft.amountCents ? [draft, ...others] : others });
}

function updateTx() {
  const c = bufCents();
  const [e, d] = buf.split(",");
  const amt = $("#tx-amount");
  amt.textContent = buf ? `${groupThousands(Number(e || 0))}${d !== undefined ? "," + d : ""}\u00A0€` : "0,00\u00A0€";
  amt.classList.toggle("zero", !c);
  if (c) clearAmountError();
  const income = txType() === "income";
  amt.classList.toggle("is-income", income);
  if (income && c) amt.textContent = `+${amt.textContent}`;
  amt.setAttribute("aria-label", income ? "Importo dell’entrata" : "Importo della spesa");
  $("#modal-category-group").classList.toggle("hidden", income);

  const editing = Boolean($("#tx-edit-id").value);
  const now = todayQuota();
  const draft = draftTx();
  const next = quotaWith(draft);
  const after = $("#tx-after");
  after.dataset.s = heroStatus(next, next.availableCents);
  const touchesToday = c && (next.remainingCents !== now.remainingCents);
  $("#tx-after-text").innerHTML = now.quotaCents <= 0 && !touchesToday ? "Oggi non c’è quota disponibile"
    : !touchesToday && now.remainingCents < 0 ? `Hai superato la quota di oggi di <b class="money">${formatValuta(-now.remainingCents)}</b>`
    : !touchesToday ? `Oggi ti restano <b class="money">${formatValuta(now.remainingCents)}</b> su <span class="money">${formatValuta(now.quotaCents)}</span>`
    : next.remainingCents >= 0 ? `${editing ? "Con questa modifica" : income ? "Con questa entrata" : "Dopo questa spesa"} ti restano <b class="money">${formatValuta(next.remainingCents)}</b> per oggi`
    : `Superi la quota di oggi di <b class="money">${formatValuta(-next.remainingCents)}</b>${next.tomorrowCents !== null ? ` · da domani <span class="money">${formatValuta(next.tomorrowCents)}</span> al giorno` : ""}`;
  const q = Math.max(1, now.quotaCents);
  const w0 = Math.max(0, Math.min(1, now.remainingCents / q)), w1 = Math.max(0, Math.min(1, next.remainingCents / q));
  $("#tx-mini-i").style.clipPath = `inset(0 ${100 - Math.min(w0, w1) * 100}% 0 0 round 4px)`;
  $("#tx-mini-u").style.clipPath = `inset(0 ${100 - Math.max(w0, w1) * 100}% 0 ${Math.min(w0, w1) * 100}%)`;
  previewHero(touchesToday ? next : null);

  const pv = closedPreview(draft);
  const note = $("#tx-closed-note");
  note.classList.toggle("hidden", !pv);
  if (pv) {
    const text = c ? describeClosedChange(pv) : "";
    note.innerHTML = `<b>Data in un ciclo già chiuso.</b> ${c ? (text ? `Salvando: ${escapeHtml(text)}.` : "Il saldo di quel ciclo non cambia.") : "Salvando, il saldo di quel ciclo e il riporto si ricalcolano."}`;
  }

  const save = $("#btn-save-tx");
  save.disabled = !c;
  save.textContent = !c ? "Inserisci l’importo" : editing ? `Salva ${formatValuta(c)}` : income ? `Registra entrata di ${formatValuta(c)}` : `Registra ${formatValuta(c)}`;
}

function keyIn(k) {
  if (k === "del") buf = buf.slice(0, -1);
  else if (k === ",") { if (!buf.includes(",")) buf = (buf || "0") + ","; }
  else {
    if (buf.includes(",") && buf.split(",")[1].length >= 2) return;
    if (!buf.includes(",") && buf.replace(/^0+/, "").length >= 7) return;
    buf = (buf === "0" ? "" : buf) + k;
  }
  updateTx();
}

function syncTxTitle() {
  if ($("#tx-edit-id").value) return;
  $("#modal-tx-title").textContent = txType() === "income" ? "Nuova entrata extra" : "Nuova spesa";
}

/**
 * Apre il foglio del +. Con `tx` modifica quel movimento; con `{ asNew: true }` lo usa solo per
 * riempire i campi di un movimento nuovo (per esempio una spesa proposta dall'assistente).
 */
export function openTxModal(tx = null, { asNew = false } = {}) {
  renderCategoryChips();
  clearAmountError();
  const delBtn = $("#btn-delete-tx");
  if (tx) {
    $("#modal-tx-title").textContent = "Modifica movimento";
    $("#tx-edit-id").value = asNew ? "" : tx.id;
    buf = centsToInput(tx.amountCents).replace(/,00$/, "");
    $("#tx-date").value = tx.date;
    $("#tx-note").value = tx.note || "";
    delBtn.classList.toggle("hidden", asNew);
    $("#tx-auto-note").classList.toggle("hidden", !tx.recurringId);
    const rad = document.querySelector(`input[name="tx-type"][value="${tx.type}"]`);
    if (rad) rad.checked = true;
    /* un'entrata non ha categoria: se diventa uscita parte dalla prima */
    const catRad = $$('input[name="tx-category"]').find((r) => r.value === tx.categoryId) || $$('input[name="tx-category"]')[0];
    if (catRad) catRad.checked = true;
    if (asNew) syncTxTitle();
  } else {
    $("#tx-edit-id").value = "";
    $("#tx-auto-note").classList.add("hidden");
    buf = "";
    $("#tx-date").value = toLocalDateString(new Date());
    $("#tx-note").value = "";
    delBtn.classList.add("hidden");
    const exp = document.querySelector('input[name="tx-type"][value="expense"]');
    if (exp) exp.checked = true;
    const first = orderCategoryChips();
    if (first) first.checked = true;
    syncTxTitle();
  }
  catTouched = Boolean(tx);
  renderFrequent(!tx);
  $("#voice-status").textContent = "";
  updateTx();
  openSheet($("#modal-add"));
}

function submitTx(e) {
  e.preventDefault();
  const { store, actions } = ctx;
  const { error } = parseAmountInput(buf || "0");
  if (error) { showAmountError(error === "Inserisci un importo valido" ? "Inserisci un importo maggiore di zero" : error); return; }
  const txData = draftTx();
  const editing = Boolean($("#tx-edit-id").value);
  const spentBefore = spentByCategory();
  const pv = closedPreview(txData);
  const closedText = pv ? describeClosedChange(pv) : "";
  if (editing) {
    store.updateTx(txData);
    if (pv) store.setSnapshots(pv.data.cycleSnapshots);
    actions.showToast(closedText ? `Movimento aggiornato · ${closedText}` : "Movimento aggiornato");
  } else {
    store.addTx(txData);
    if (pv) store.setSnapshots(pv.data.cycleSnapshots);
    if (txData.date === toLocalDateString(new Date())) notifyLogged();
    const cat = store.data.categories.find((c) => c.id === txData.categoryId);
    const label = txData.type === "income" ? "Entrata" : (store.data.settings.quickMode || !cat ? "Spesa" : cat.nome);
    const notice = txData.type === "expense" ? limitNotice(spentBefore, txData.categoryId) : "";
    actions.showToast(`${formatValuta(txData.amountCents)} · ${label}${notice}${closedText ? ` · ${closedText}` : ""}`, () => {
      store.removeTx(txData.id);
      if (pv) resyncClosed();
      actions.renderAll();
    });
  }
  try { navigator.vibrate && navigator.vibrate(10); } catch (err) { /* non supportato */ }
  closeAllModals();
  actions.renderAll();
  if (!editing && txData.type === "expense") rippleHero(txData.amountCents);
}

function deleteTx() { removeTxWithUndo($("#tx-edit-id").value); }

/** Elimina un movimento, dal foglio o scorrendo la riga: stesso percorso, sempre con Annulla. */
export function removeTxWithUndo(id) {
  const { store, actions } = ctx;
  const tx = id && store.findTx(id);
  const pv = tx ? closedPreview(tx, true) : null;
  const res = id && store.removeTx(id);
  if (!res) return;
  if (pv) store.setSnapshots(pv.data.cycleSnapshots);
  const closedText = pv ? describeClosedChange(pv) : "";
  closeAllModals();
  actions.renderAll();
  actions.showToast(closedText ? `Movimento eliminato · ${closedText}` : "Movimento eliminato", () => {
    store.restoreTx(res);
    if (pv) resyncClosed();
    actions.renderAll();
  });
}

function initKeypad() {
  $("#tx-keys").innerHTML = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "del"].map((k) =>
    `<button type="button" data-k="${k}" aria-label="${k === "del" ? "Cancella" : k === "," ? "Virgola" : k}">${k === "del" ? BACKSPACE_ICON : k}</button>`).join("");
  $("#tx-keys").addEventListener("click", (e) => { const b = e.target.closest("[data-k]"); if (b) keyIn(b.dataset.k); });
  /* tastiera fisica, solo quando il cursore non è in un campo di testo */
  document.addEventListener("keydown", (e) => {
    if (!$("#modal-add").classList.contains("open") || e.metaKey || e.ctrlKey) return;
    if (e.target.matches && e.target.matches("input[type=text], input[type=date], textarea")) return;
    if (/^[0-9]$/.test(e.key)) keyIn(e.key);
    else if (e.key === "," || e.key === ".") keyIn(",");
    else if (e.key === "Backspace") keyIn("del");
    else if (e.key === "Enter" && !e.target.closest("button")) { e.preventDefault(); $("#form-add-transaction").requestSubmit(); }
  });
}

/* ---------- voce ---------- */
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;

function stopVoice() {
  if (recognition) { try { recognition.abort(); } catch (e) { /* già fermo */ } recognition = null; }
  $("#voice-input-btn").classList.remove("listening");
}

function toggleVoice() {
  const voiceBtn = $("#voice-input-btn");
  const voiceStatus = $("#voice-status");
  if (!SpeechRecognition) { voiceStatus.textContent = "Il riconoscimento vocale non è disponibile in questo browser."; return; }
  if (recognition) { stopVoice(); return; }
  recognition = new SpeechRecognition();
  recognition.lang = "it-IT";
  recognition.interimResults = false;
  recognition.maxAlternatives = 3;
  voiceBtn.classList.add("listening");
  voiceStatus.textContent = "Sto ascoltando…";
  recognition.onresult = (event) => {
    const alts = Array.from(event.results[0]);
    let amount = "";
    for (const a of alts) { amount = parseItalianSpokenAmount(a.transcript); if (amount) break; }
    if (amount) {
      buf = amount.replace(".", ",").replace(/,00$/, "");
      updateTx();
      voiceStatus.textContent = `Rilevato: ${amount} €`;
    } else {
      voiceStatus.textContent = `Non ho capito l’importo (“${alts[0].transcript}”). Riprova.`;
    }
  };
  recognition.onerror = () => { voiceStatus.textContent = "Non sono riuscito a riconoscere l’importo. Riprova."; };
  recognition.onend = () => { voiceBtn.classList.remove("listening"); recognition = null; };
  try { recognition.start(); } catch (e) { stopVoice(); }
}

/* ---------- spese frequenti e categoria suggerita ---------- */
let catTouched = false;
let frequent = [];

/** Categorie in ordine d'uso recente: la più usata è la prima e parte già scelta. */
function orderCategoryChips() {
  const container = $("#category-chips-list");
  const labels = new Map($$("#category-chips-list .chip").map((l) => [l.querySelector("input").value, l]));
  const order = categoriesByUse([...labels.keys()], ctx.store.data.transactions, new Date());
  order.forEach((id) => container.appendChild(labels.get(id)));
  container.scrollLeft = 0;
  const firstShown = order.find((id) => !labels.get(id).hidden) || order[0];
  return labels.get(firstShown)?.querySelector("input") || null;
}

function checkCategory(id) {
  const rad = $$('input[name="tx-category"]').find((r) => r.value === id);
  if (!rad) return;
  rad.checked = true;
  rad.closest(".chip").hidden = false; /* una categoria nascosta riappare se il movimento la usa */
  rad.closest(".chip").scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Importo breve per il pulsante: "1,30", "60". */
const shortAmount = (cents) => centsToInput(cents).replace(/,00$/, "");

function renderFrequent(show) {
  const box = $("#tx-freq");
  frequent = show ? frequentExpenses(ctx.store.data.transactions, new Date()) : [];
  box.classList.toggle("hidden", !frequent.length);
  const cats = ctx.store.data.categories;
  $("#tx-freq-list").innerHTML = frequent.map((f, i) => {
    const cat = cats.find((c) => c.id === f.categoryId);
    const name = f.note || (cat ? cat.nome : "Spesa");
    return `<button type="button" class="fq" data-i="${i}" aria-pressed="false" style="--c:${catColor(cat || "varie")}" aria-label="${escapeHtml(name)}, ${escapeHtml(formatValuta(f.amountCents))}">`
      + `<span class="ic" aria-hidden="true">${catIcon(cat)}</span><span>${escapeHtml(name)}</span><b class="money">${escapeHtml(shortAmount(f.amountCents))} €</b></button>`;
  }).join("");
  $("#tx-freq-list").scrollLeft = 0;
}

function pickFrequent(i) {
  const f = frequent[i];
  if (!f) return;
  buf = shortAmount(f.amountCents);
  $("#tx-note").value = f.note;
  checkCategory(f.categoryId);
  catTouched = true;
  $$("#tx-freq-list .fq").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.i === String(i))));
  updateTx();
}

/** Categorie nel foglio movimento e nel filtro di "Movimenti"; si ridisegnano quando cambiano categorie o colori. */
export function renderCategoryChips() {
  const container = $("#category-chips-list");
  const filterSelect = $("#select-category-filter");
  const keep = filterSelect.value;
  container.innerHTML = "";
  filterSelect.querySelectorAll('option:not([value="all"])').forEach((o) => o.remove());
  const first = (ctx.store.data.categories.find((c) => !c.hidden) || ctx.store.data.categories[0] || {}).id;
  ctx.store.data.categories.forEach((cat) => {
    const label = document.createElement("label");
    label.className = "chip";
    label.hidden = Boolean(cat.hidden);
    label.style.setProperty("--c", catColor(cat));
    label.innerHTML = `<input type="radio" name="tx-category" value="${escapeHtml(cat.id)}" ${cat.id === first ? "checked" : ""}><span><span class="ic">${catIcon(cat)}</span>${escapeHtml(cat.nome)}</span>`;
    container.appendChild(label);
    const opt = document.createElement("option");
    opt.value = cat.id;
    opt.textContent = cat.nome;
    filterSelect.appendChild(opt);
  });
  filterSelect.value = [...filterSelect.options].some((o) => o.value === keep) ? keep : "all";
}

/* =========================================================
   SPESA FISSA
   ========================================================= */
function updateRecHint() {
  const { cents, error } = parseAmountInput($("#rec-amount").value);
  const f = $("#rec-frequency").value;
  $("#rec-monthly-hint").textContent = !error && f !== "monthly" ? `Accantonamento mensile: ${formatValuta(monthlyShare({ amountCents: cents, frequency: f }))}` : "";
}

export function openRecurringModal(rec = null) {
  const delBtn = $("#btn-delete-recurring");
  const catSelect = $("#rec-category");
  catSelect.innerHTML = ctx.store.data.categories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.nome)}</option>`).join("");
  $$("#form-recurring .field").forEach((f) => f.classList.remove("is-error"));
  if (rec) {
    $("#modal-recurring-title").textContent = "Modifica spesa fissa";
    $("#rec-edit-id").value = rec.id;
    $("#rec-name").value = rec.name;
    $("#rec-amount").value = centsToInput(rec.amountCents);
    $("#rec-frequency").value = rec.frequency;
    $("#rec-start").value = nextDueDate(rec, new Date()) || "";
    $("#rec-auto").checked = Boolean(rec.autoPost);
    catSelect.value = rec.categoryId;
    delBtn.classList.remove("hidden");
  } else {
    $("#modal-recurring-title").textContent = "Nuova spesa fissa";
    $("#rec-edit-id").value = "";
    $("#rec-name").value = "";
    $("#rec-amount").value = "";
    $("#rec-frequency").value = "monthly";
    $("#rec-start").value = "";
    $("#rec-auto").checked = true;
    delBtn.classList.add("hidden");
  }
  updateRecHint();
  openSheet($("#modal-recurring"));
  if (!rec) setTimeout(() => $("#rec-name").focus(), 140);
}

function submitRecurring(e) {
  e.preventDefault();
  const { store, actions } = ctx;
  const editId = $("#rec-edit-id").value;
  const name = $("#rec-name").value.trim();
  const { cents, error } = parseAmountInput($("#rec-amount").value);
  $("#rec-name").parentElement.classList.toggle("is-error", !name);
  $("#rec-amount").parentElement.classList.toggle("is-error", Boolean(error));
  const start = $("#rec-start").value;
  $("#rec-start").parentElement.classList.toggle("is-error", !isDateString(start));
  if (!name || error || !isDateString(start)) return;
  const prev = editId ? store.data.recurring.find((r) => r.id === editId) : null;
  const dayBefore = toLocalDateString(addDays(parseLocalDateString(start), -1));
  /* la data scelta diventa il primo addebito; gli addebiti già registrati non si ripetono */
  const postedThrough = !prev || !prev.postedThrough || dayBefore > prev.postedThrough ? dayBefore : prev.postedThrough;
  store.upsert("recurring", {
    id: editId || `rec_${Date.now()}`,
    name,
    amountCents: cents,
    frequency: $("#rec-frequency").value,
    day: parseLocalDateString(start).getDate(),
    categoryId: $("#rec-category").value,
    active: prev ? prev.active !== false : true,
    autoPost: $("#rec-auto").checked,
    startDate: start,
    postedThrough
  });
  const posted = store.postDueRecurring();
  closeAllModals();
  actions.renderAll();
  actions.showToast(posted.length ? `${name} registrata in automatico` : editId ? "Spesa fissa aggiornata" : "Spesa fissa aggiunta");
}

async function deleteRecurring() {
  const id = $("#rec-edit-id").value;
  if (id && await confirmAction({ title: "Eliminare questa spesa fissa?", text: "I movimenti già registrati restano.", action: "Elimina spesa fissa" })) {
    ctx.store.remove("recurring", id);
    closeAllModals();
    ctx.actions.renderAll();
  }
}

/* =========================================================
   PIANO DI ACCUMULO
   ========================================================= */
export function openGoalModal(goal = null) {
  const delBtn = $("#btn-delete-goal");
  $$("#form-goal .field").forEach((f) => f.classList.remove("is-error"));
  if (goal) {
    $("#modal-goal-title").textContent = "Modifica piano";
    $("#goal-edit-id").value = goal.id;
    $("#goal-name").value = goal.name;
    $("#goal-monthly").value = centsToInput(goal.monthlyCents || 0);
    $("#goal-current").value = centsToInput(goal.currentCents || 0);
    $("#goal-target").value = goal.targetCents ? centsToInput(goal.targetCents) : "";
    $("#goal-deadline").value = goal.deadline || "";
    $("#goal-from-saving").checked = goal.fromSaving === true;
    document.querySelector(`input[name="goal-kind"][value="${goal.kind === "investimento" ? "investimento" : "obiettivo"}"]`).checked = true;
    delBtn.classList.remove("hidden");
  } else {
    $("#modal-goal-title").textContent = "Nuovo piano di accumulo";
    $("#goal-edit-id").value = "";
    $("#goal-name").value = "";
    $("#goal-monthly").value = "";
    $("#goal-current").value = "";
    $("#goal-target").value = "";
    $("#goal-deadline").value = "";
    $("#goal-from-saving").checked = (ctx.store.data.settings.monthlySavingCents || 0) > 0;
    document.querySelector('input[name="goal-kind"][value="obiettivo"]').checked = true;
    delBtn.classList.add("hidden");
  }
  updateGoalSuggest();
  openSheet($("#modal-goal"));
  if (!goal) setTimeout(() => $("#goal-name").focus(), 140);
}

/** Suggerimento dal vivo: quanto mettere da parte a ciclo per arrivare in tempo. */
let suggestedCents = 0;
function updateGoalSuggest() {
  const val = (id) => { const r = parseAmountInput($(id).value, { allowZero: true }); return r.error ? 0 : r.cents; };
  const deadline = $("#goal-deadline").value;
  const plan = goalPlan({ targetCents: val("#goal-target"), currentCents: val("#goal-current"), monthlyCents: val("#goal-monthly"), deadline: isDateString(deadline) ? deadline : null }, new Date());
  const box = $("#goal-suggest");
  suggestedCents = plan.neededCents || 0;
  const show = plan.neededCents !== null && plan.status !== "done";
  box.classList.toggle("hidden", !show);
  if (!show) return;
  $("#goal-suggest-text").textContent = plan.status === "late"
    ? "La data è già passata: scegline una futura."
    : `Per arrivarci: ${formatValuta(plan.neededCents)} a ciclo per ${plan.cyclesLeft} ${plan.cyclesLeft === 1 ? "ciclo" : "cicli"}.`;
  $("#btn-goal-use").classList.toggle("hidden", plan.status === "late" || val("#goal-monthly") === plan.neededCents);
}

/** Campo facoltativo: vuoto o non valido vale zero; oltre il limite è un errore. */
function optionalCents(input) {
  const { cents, error } = parseAmountInput(input.value, { allowZero: true });
  const tooBig = Boolean(error) && cents > 0;
  input.parentElement.classList.toggle("is-error", tooBig);
  return { cents: error ? 0 : cents, tooBig };
}

function submitGoal(e) {
  e.preventDefault();
  const { store, actions } = ctx;
  const editId = $("#goal-edit-id").value;
  const name = $("#goal-name").value.trim();
  const monthly = parseAmountInput($("#goal-monthly").value);
  $("#goal-name").parentElement.classList.toggle("is-error", !name);
  $("#goal-monthly").parentElement.classList.toggle("is-error", Boolean(monthly.error));
  const current = optionalCents($("#goal-current"));
  const target = optionalCents($("#goal-target"));
  if (!name || monthly.error || current.tooBig || target.tooBig) return;
  store.upsert("goals", {
    id: editId || `goal_${Date.now()}`,
    name,
    monthlyCents: monthly.cents,
    currentCents: current.cents,
    targetCents: target.cents,
    deadline: isDateString($("#goal-deadline").value) ? $("#goal-deadline").value : null,
    fromSaving: $("#goal-from-saving").checked,
    kind: document.querySelector('input[name="goal-kind"]:checked')?.value === "investimento" ? "investimento" : "obiettivo",
    /* il saldo scritto è quello di oggi: la quota del ciclo in corso è già dentro */
    creditedCycle: getPayrollCycle(store.data.settings, store.now()).startStr
  });
  closeAllModals();
  actions.renderAll();
  actions.showToast(editId ? "Piano aggiornato" : "Piano aggiunto");
}

async function deleteGoal() {
  const id = $("#goal-edit-id").value;
  if (id && await confirmAction({ title: "Eliminare questo piano?", text: "I soldi già accantonati non compariranno più nel Patrimonio.", action: "Elimina piano" })) {
    ctx.store.remove("goals", id);
    closeAllModals();
    ctx.actions.renderAll();
  }
}

export function initForms() {
  renderCategoryChips();
  onSheetsClosed(stopVoice);

  initKeypad();
  onSheetsClosed(() => previewHero(null));
  $$('input[name="tx-type"]').forEach((r) => r.addEventListener("change", () => { syncTxTitle(); updateTx(); }));
  $("#category-chips-list").addEventListener("change", (e) => { if (e.target.name === "tx-category") { catTouched = true; updateTx(); } });
  $("#tx-freq-list").addEventListener("click", (e) => { const b = e.target.closest(".fq"); if (b) pickFrequent(Number(b.dataset.i)); });
  $("#tx-note").addEventListener("input", () => {
    if (catTouched || $("#tx-edit-id").value) return;
    const id = categoryForNote(ctx.store.data.transactions, $("#tx-note").value);
    if (id) { checkCategory(id); updateTx(); }
  });
  $("#tx-date").addEventListener("change", updateTx);
  $("#btn-open-modal").addEventListener("click", () => openTxModal(null));
  $("#form-add-transaction").addEventListener("submit", submitTx);
  $("#btn-delete-tx").addEventListener("click", deleteTx);
  $("#voice-input-btn").addEventListener("click", toggleVoice);

  $("#rec-amount").addEventListener("input", updateRecHint);
  $("#rec-frequency").addEventListener("change", updateRecHint);
  $("#btn-open-recurring-modal").addEventListener("click", () => openRecurringModal(null));
  $("#form-recurring").addEventListener("submit", submitRecurring);
  $("#btn-delete-recurring").addEventListener("click", deleteRecurring);

  $("#btn-open-goal-modal").addEventListener("click", () => openGoalModal(null));
  ["#goal-target", "#goal-current", "#goal-monthly", "#goal-deadline"].forEach((id) => $(id).addEventListener("input", updateGoalSuggest));
  $("#goal-deadline").addEventListener("change", updateGoalSuggest);
  $("#btn-goal-use").addEventListener("click", () => { $("#goal-monthly").value = centsToInput(suggestedCents); updateGoalSuggest(); });
  $("#form-goal").addEventListener("submit", submitGoal);
  $("#btn-delete-goal").addEventListener("click", deleteGoal);
}
