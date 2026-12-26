/** Scheda "Menu": profilo, aspetto, modalità rapida, parametri ciclo, dati e salvataggio. */
import { confirmAction } from "./native.js";
import { $, shortDate } from "./dom.js";
import { ctx } from "./context.js";
import { applyTheme } from "./theme.js";
import { centsToInput, formatValuta } from "../core/money.js";
import { toLocalDateString } from "../core/dates.js";
import { saveBackup, saveBackupFlow, renderBackupSettings } from "./backup.js";
import { getPayrollPayments, getPayrollCycle, getCycleEndDay } from "../core/cycle.js";
import { parseAmountInput } from "../data/validate.js";
import { Store } from "../data/store.js";
import { renderReminder } from "./reminder.js";
import { renderBankSettings } from "./banca.js";
import { previewClosedChange, describeClosedChange } from "../core/closed.js";

/** Stipendio e ciclo: il riquadro sta nel Piano, la logica di salvataggio resta qui. */
export function renderSalary() {
  const { store } = ctx;
  const now = new Date();
  const todayStr = toLocalDateString(now);
  const latestPayment = getPayrollPayments(store.data.settings).filter((p) => p.date <= todayStr).pop();
  const dateInput = $("#cfg-salary-date");
  if (document.activeElement !== dateInput) dateInput.value = latestPayment?.date || todayStr;
  const salaryInput = $("#cfg-cycle-salary");
  if (document.activeElement !== salaryInput) salaryInput.value = latestPayment?.amountCents === undefined ? "" : centsToInput(latestPayment.amountCents);
  const endSel = $("#cfg-cycle-end-day");
  if (document.activeElement !== endSel) endSel.value = String(getCycleEndDay(store.data.settings) || 27);
  const cycle = getPayrollCycle(store.data.settings, now);
  /* stesso formato del resto dell'app: "27 nov – 26 dic" */
  const lbl = `Ciclo attuale: ${shortDate(cycle.start)} – ${shortDate(cycle.end)}`;
  $("#cfg-salary-cycle-label").textContent = lbl;
  $("#menu-cycle").textContent = lbl;
  const sub = $("#stip-sum-sub");
  /* il ciclo parte dal giorno dello stipendio: la data una volta sola, e il periodo non si spezza a metà */
  if (sub) sub.innerHTML = latestPayment ? `<span class="nowrap">${formatValuta(latestPayment.amountCents)}</span> · <span class="nowrap">ciclo ${shortDate(cycle.start)} – ${shortDate(cycle.end)}</span>` : "Registra lo stipendio quando arriva";
  renderSalaryNote();
}

export function renderImpostazioniView() {
  const { store } = ctx;
  renderSalary();
  $("#cfg-quick-mode").checked = Boolean(store.data.settings.quickMode);
  renderBackupSettings();
  applyTheme();
  renderReminder();
  renderBankSettings();
}

export function renderProfilePhoto() {
  const photo = ctx.store.data.settings.profilePhoto;
  /* senza foto l'elemento resta vuoto: la sagoma di una persona la disegna il CSS (:empty) */
  [$("#menu-avatar"), $("#header-avatar")].filter(Boolean).forEach((el) => {
    if (!photo) { el.textContent = ""; return; }
    /* la foto può arrivare da un backup: è solo l'indirizzo dell'immagine, mai HTML */
    const img = document.createElement("img");
    img.src = photo;
    img.alt = "";
    el.replaceChildren(img);
  });
}

export function applyQuickModeUI() {
  const isQuick = Boolean(ctx.store.data.settings.quickMode);
  $("#modal-category-group").classList.toggle("hidden", isQuick);
  $("#select-category-filter").classList.toggle("hidden", isQuick);
  $("#select-category-filter").parentElement.style.gridTemplateColumns = isQuick ? "1fr" : "";
  if (isQuick) $("#select-category-filter").value = "all";
}

/** Lo stipendio scritto nei campi, se valido. */
function salaryDraft() {
  const date = $("#cfg-salary-date").value;
  const raw = $("#cfg-cycle-salary").value.trim();
  if (!date || !raw) return null;
  const { cents, error } = parseAmountInput(raw, { allowZero: true });
  return error ? null : { date, amountCents: cents };
}

/** Cosa cambia nei cicli chiusi registrando questo stipendio (anche con data passata). */
function salaryPreview(payment) {
  if (!payment) return null;
  return previewClosedChange(ctx.store.data, (d) => {
    const list = (d.settings.payrollPayments || []).filter((p) => p.date !== payment.date);
    d.settings.payrollPayments = [...list, payment].sort((a, b) => a.date.localeCompare(b.date));
  }, new Date());
}

function renderSalaryNote() {
  const pv = salaryPreview(salaryDraft());
  const text = pv ? describeClosedChange(pv) : "";
  const note = $("#salary-closed-note");
  note.classList.toggle("hidden", !text);
  note.innerHTML = text ? `<b>Salvando:</b> ${text}.` : "";
}

function saveSalarySettings() {
  const { store, actions } = ctx;
  const salaryDate = $("#cfg-salary-date").value;
  const raw = $("#cfg-cycle-salary").value.trim();
  const field = $("#cfg-cycle-salary").parentElement;
  let cents = null;
  if (raw) {
    const parsed = parseAmountInput(raw, { allowZero: true });
    if (!salaryDate || parsed.error) {
      field.classList.add("is-error");
      actions.showToast(parsed.error && parsed.error.startsWith("L'importo massimo") ? parsed.error : "Inserisci una data e un importo stipendio validi");
      return;
    }
    cents = parsed.cents;
  }
  field.classList.remove("is-error");
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  if (raw) { registerSalary({ date: salaryDate, amountCents: cents }); return; }
  store.closeElapsedCycles();
  store.save();
  actions.renderAll();
  actions.showToast("Stipendio salvato");
}

/** Registra un accredito, ricalcola i cicli chiusi se serve, ridisegna e avvisa. */
export function registerSalary(payment) {
  const { store, actions } = ctx;
  const pv = salaryPreview(payment);
  store.upsertPayrollPayment(payment);
  if (pv && pv.changes.length) { store.setSnapshots(pv.data.cycleSnapshots); store.applyPendingSaving(); store.creditGoals(); }
  else store.closeElapsedCycles();
  store.save();
  actions.renderAll();
  const text = pv ? describeClosedChange(pv) : "";
  actions.showToast(text ? `Stipendio salvato · ${text}` : "Stipendio salvato");
}

async function importBackup(file) {
  const { store, actions } = ctx;
  const prepared = Store.prepareImport(await file.text(), new Date());
  if (!prepared.ok) { actions.showToast(prepared.error); return; }
  const skipped = prepared.rejected ? ` ${prepared.rejected} voci non valide saranno conservate a parte e non conteggiate.` : "";
  if (!await confirmAction({ title: "Sostituire i dati attuali?", text: `Il backup contiene ${prepared.count} movimenti.${skipped} L’operazione non è annullabile.`, action: "Sostituisci i dati" })) return;
  /* un backup senza Trade Republic acceso (per esempio dall'app vecchia) non spegne il controllo già attivo */
  const bank = store.data.settings.bank;
  if (bank?.enabled && !prepared.data.settings?.bank?.enabled) prepared.data.settings.bank = bank;
  if (!store.replaceAll(prepared.data)) return;
  await store.flush();
  location.reload();
}

function resizePhoto(file, size = 256) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const image = new Image();
      image.onerror = reject;
      image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = size; canvas.height = size;
        const s = Math.min(image.width, image.height);
        canvas.getContext("2d").drawImage(image, (image.width - s) / 2, (image.height - s) / 2, s, s, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.86));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function initMenu() {
  const { store, actions } = ctx;
  $("#btn-save-settings").addEventListener("click", saveSalarySettings);
  $("#cfg-salary-date").addEventListener("change", (event) => {
    const existing = getPayrollPayments(store.data.settings).find((p) => p.date === event.target.value);
    $("#cfg-cycle-salary").value = existing ? centsToInput(existing.amountCents) : "";
    renderSalaryNote();
  });
  $("#cfg-cycle-salary").addEventListener("input", renderSalaryNote);
  const endSel = $("#cfg-cycle-end-day");
  endSel.innerHTML = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">il ${i + 1} di ogni mese${i + 1 === 27 ? " (predefinito)" : ""}${i + 1 > 28 ? " (o l’ultimo giorno)" : ""}</option>`).join("");
  endSel.addEventListener("change", (e) => {
    const day = Number(e.target.value);
    store.setSetting("cycleEndDay", day);
    actions.renderAll();
    const c = getPayrollCycle(store.data.settings, new Date());
    actions.showToast(`Il ciclo ora finisce il ${shortDate(c.end)}`);
  });

  $("#cfg-quick-mode").addEventListener("change", (e) => {
    store.setSetting("quickMode", e.target.checked);
    applyQuickModeUI();
    actions.renderAll();
  });

  $("#btn-export-json").addEventListener("click", saveBackupFlow);
  $("#btn-import-json").addEventListener("click", () => $("#import-json-input").click());
  $("#import-json-input").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) importBackup(f).catch(() => actions.showToast("File non valido: non è un backup di APEX"));
  });

  $("#btn-reset-data").addEventListener("click", async () => {
    /* due passi: la copia parte prima, così il ricaricamento finale non può interromperla */
    if (!await confirmAction({ title: "Azzerare tutti i dati?", text: "Prima viene scaricata una copia di backup, poi ti chiedo un’ultima conferma.", action: "Scarica la copia e continua" })) return;
    await saveBackup({ share: false });
    if (!await confirmAction({ title: "Ultima conferma", text: "Tutti i dati di APEX su questo telefono saranno cancellati.", action: "Azzera tutto", typeWord: "AZZERA" })) { actions.showToast("Azzeramento annullato"); return; }
    store.clearAll();
    store.flush().then(() => location.reload());
  });

  const photoInput = $("#utility-profile-input");
  $("#menu-avatar").addEventListener("click", () => photoInput.click());
  $("#btn-change-photo").addEventListener("click", () => photoInput.click());
  photoInput.addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    resizePhoto(file).then((dataUrl) => {
      store.setSetting("profilePhoto", dataUrl);
      renderProfilePhoto();
      actions.showToast("Foto profilo aggiornata");
    }).catch(() => {});
  });
}
