/**
 * Menu › Categorie: crea, rinomina, cambia icona e colore, nascondi o elimina una categoria.
 * Eliminando, i movimenti e le spese fisse della categoria passano a quella scelta: nessun dato si perde.
 * Il colore si sceglie tra i dodici toni della palette in uso (Bicolore segue la tinta); ogni tono
 * porta il simbolo bianco ad almeno 3:1, quindi non serve un controllo del contrasto a parte.
 */
import { $, escapeHtml } from "./dom.js";
import { ctx } from "./context.js";
import { ICONS, CATEGORY_ICONS, catColor, catIcon, paletteTones } from "./icons.js";
import { openSheet, closeAllModals } from "./sheets.js";
import { renderCategoryChips } from "./forms.js";

const ICON_NAMES = {
  casa: "Casa", spesa: "Spesa", ristorante: "Ristorante", viaggi: "Viaggi", regali: "Regali", animali: "Animali",
  istruzione: "Istruzione", sport: "Sport", bambini: "Bambini", bollette: "Bollette", telefono: "Telefono", bellezza: "Cura di sé",
  carburante: "Benzina", auto: "Auto", svago: "Svago", shopping: "Acquisti", abbonamenti: "Servizi", salute: "Salute", lavoro: "Lavoro", varie: "Varie"
};

export function renderMenuCategories() {
  const { data } = ctx.store;
  const used = {};
  for (const t of data.transactions) used[t.categoryId] = (used[t.categoryId] || 0) + 1;
  $("#menu-cat-list").innerHTML = data.categories.map((c) => `<div role="listitem"><button type="button" class="item cat-row" data-cat="${escapeHtml(c.id)}" style="--c:${catColor(c)}">`
    + `<span class="ic" aria-hidden="true">${catIcon(c)}</span><span class="item-meta"><span class="item-title">${escapeHtml(c.nome)}</span>`
    + `<span class="item-sub">${used[c.id] ? `${used[c.id]} ${used[c.id] === 1 ? "movimento" : "movimenti"}` : "nessun movimento"}${c.hidden ? " · nascosta quando registri" : ""}</span></span>`
    + `<span class="chev" aria-hidden="true">›</span></button></div>`).join("");
}

let editing = null;
const pickedIcon = () => document.querySelector('input[name="cat-icon"]:checked')?.value || "varie";
const pickedTone = () => Number(document.querySelector('input[name="cat-tone"]:checked')?.value || 0);

function openCategory(cat = null) {
  editing = cat;
  const { categories } = ctx.store.data;
  const tones = paletteTones();
  const icon = cat ? cat.icon || cat.key : "casa";
  const tone = cat ? (Number.isInteger(cat.tone) ? cat.tone : tones.indexOf(catColor(cat))) : categories.length % tones.length;
  $("#cat-id").value = cat ? cat.id : "";
  $("#cat-name").value = cat ? cat.nome : "";
  $("#modal-category-title").textContent = cat ? "Modifica categoria" : "Nuova categoria";
  $("#cat-icons").innerHTML = CATEGORY_ICONS.map((k) => `<label title="${ICON_NAMES[k]}"><input type="radio" name="cat-icon" value="${k}"${k === icon ? " checked" : ""}><span class="ic" aria-hidden="true">${ICONS[k]}</span><span class="sr-only">${ICON_NAMES[k]}</span></label>`).join("");
  $("#cat-tones").innerHTML = tones.map((c, i) => `<label style="--c:${c}"><input type="radio" name="cat-tone" value="${i}"${i === Math.max(0, tone) ? " checked" : ""}><span class="dot" aria-hidden="true"></span><span class="sr-only">Colore ${i + 1}</span></label>`).join("");
  $("#cat-hidden").checked = Boolean(cat && cat.hidden);
  const others = categories.filter((c) => !cat || c.id !== cat.id);
  $("#cat-move").innerHTML = others.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.nome)}</option>`).join("");
  const varie = others.find((c) => c.key === "varie");
  if (varie) $("#cat-move").value = varie.id;
  $("#cat-del").classList.toggle("hidden", !cat || categories.length < 2);
  $("#cat-error").textContent = "";
  $("#cat-name").parentElement.classList.remove("is-error");
  preview();
  openSheet($("#modal-category"));
  if (!cat) setTimeout(() => $("#cat-name").focus(), 140);
}

function preview() {
  const c = { key: "custom", icon: pickedIcon(), tone: pickedTone() };
  const ic = $("#cat-preview-ic");
  ic.style.setProperty("--c", catColor(c));
  ic.innerHTML = catIcon(c);
  $("#cat-preview-name").textContent = $("#cat-name").value.trim() || "Categoria";
}

function saveCategory(e) {
  e.preventDefault();
  const nome = $("#cat-name").value.trim().slice(0, 24);
  const { store } = ctx;
  const dup = store.data.categories.some((c) => c.nome.toLowerCase() === nome.toLowerCase() && (!editing || c.id !== editing.id));
  const err = !nome ? "Scrivi un nome" : dup ? "C'è già una categoria con questo nome" : "";
  $("#cat-name").parentElement.classList.toggle("is-error", Boolean(err));
  $("#cat-error").textContent = err;
  if (err) return;
  const visible = store.data.categories.filter((c) => !c.hidden && (!editing || c.id !== editing.id)).length;
  const hidden = $("#cat-hidden").checked && visible > 0;
  store.saveCategory({
    id: editing ? editing.id : `cat_${Date.now().toString(36)}`,
    nome,
    key: editing ? editing.key : "custom",
    icon: pickedIcon(),
    tone: pickedTone(),
    hidden
  });
  closeAllModals();
  renderCategoryChips();
  ctx.actions.renderAll();
  ctx.actions.showToast(editing ? `${nome} aggiornata` : `Categoria ${nome} creata`);
}

function deleteCategory() {
  if (!editing) return;
  const to = $("#cat-move").value;
  const target = ctx.store.data.categories.find((c) => c.id === to);
  const res = ctx.store.removeCategory(editing.id, to);
  if (!res) return;
  closeAllModals();
  renderCategoryChips();
  ctx.actions.renderAll();
  ctx.actions.showToast(res.moved ? `${editing.nome} eliminata · ${res.moved} ${res.moved === 1 ? "movimento spostato" : "movimenti spostati"} in ${target.nome}` : `${editing.nome} eliminata`);
}

export function initCategorie() {
  $("#btn-new-category").addEventListener("click", () => openCategory());
  $("#menu-cat-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat]");
    if (b) openCategory(ctx.store.data.categories.find((c) => c.id === b.dataset.cat));
  });
  $("#form-category").addEventListener("input", preview);
  $("#form-category").addEventListener("change", preview);
  $("#form-category").addEventListener("submit", saveCategory);
  $("#cat-delete").addEventListener("click", deleteCategory);
}
