/**
 * Gesti da app iPhone: risposta immediata al tocco, fogli che seguono il dito, conferme nello stile
 * dell'app e righe da scorrere a sinistra per eliminare. Gli stili stanno in fondo ad app.css.
 */
import { $, prefersReducedMotion } from "./dom.js";

/* ---------- risposta al tocco ---------- */
/* Classe messa da script e non :active, che Safari su iPhone a volte ignora. */
const PRESSABLE = ".item, .cat-row, .goal, .plan-go, .cat-more, .chip, .seg label, .setting:has(.switch), .sheet-close, .tab, .ibtn, .hg-k, .tile-link, .select-box, .tints label, .tint-pick summary, .stepper button, .backup-nav, .banca-toggle, .toast button, .swipe-del";
function initPress() {
  let el = null, x = 0, y = 0, timer = 0;
  const on = () => { clearTimeout(timer); timer = 0; if (el) el.classList.add("pressed"); };
  const off = (keep) => {
    if (!el) return;
    const e = el; el = null;
    if (timer && keep) e.classList.add("pressed"); /* tocco velocissimo: il segnale si vede lo stesso */
    clearTimeout(timer); timer = 0;
    setTimeout(() => e.classList.remove("pressed"), keep ? 110 : 0);
  };
  document.addEventListener("pointerdown", (e) => {
    off(false);
    if (!e.isPrimary || !e.target.closest) return;
    el = e.target.closest(PRESSABLE);
    if (!el || el.disabled) { el = null; return; }
    x = e.clientX; y = e.clientY;
    /* le righe aspettano un attimo: chi sta scorrendo la lista non deve vederle lampeggiare */
    if (el.matches(".item, .cat-row, .goal, .plan-go, .setting")) timer = setTimeout(on, 60); else on();
  }, { passive: true });
  document.addEventListener("pointermove", (e) => { if (el && Math.hypot(e.clientX - x, e.clientY - y) > 9) off(false); }, { passive: true });
  document.addEventListener("pointerup", () => off(true), { passive: true });
  document.addEventListener("pointercancel", () => off(false), { passive: true });
}

/* ---------- fogli ---------- */
/** Vero se il punto toccato sta in una zona già scorsa: lì il gesto verso il basso deve scorrere, non chiudere. */
function scrolledInside(el, sheet) {
  for (let n = el; n; n = n.parentElement) {
    if (n.scrollTop > 0 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return true;
    if (n === sheet) return false;
  }
  return false;
}
function enableTouchDrag(sheet, close) {
  const scrim = $("#modal-backdrop");
  let s = null;
  sheet.addEventListener("touchstart", (e) => {
    s = null;
    if (e.touches.length !== 1 || e.target.closest("textarea, input[type=range]")) return;
    const t = e.touches[0];
    s = { x: t.clientX, y: t.clientY, dy: 0, on: false, h: sheet.offsetHeight, pts: [[e.timeStamp, t.clientY]] };
  }, { passive: true });
  sheet.addEventListener("touchmove", (e) => {
    if (!s) return;
    if (e.touches.length !== 1) { finish(false, e.timeStamp); return; }
    const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (!s.on) {
      if (!dx && !dy) return;
      if (dy <= 0 || Math.abs(dx) >= dy || scrolledInside(e.target, sheet)) { s = null; return; }
      /* la prima mossa decide: se non si ferma qui, Safari prende il gesto per sé */
      e.preventDefault();
      if (dy < 6) return;
      s.on = true; s.y = t.clientY;
      if (sheet.contains(document.activeElement) && document.activeElement.matches("input, textarea, select")) document.activeElement.blur();
      sheet.classList.add("dragging"); scrim.style.transition = "none";
    }
    e.preventDefault();
    const raw = t.clientY - s.y;
    s.dy = raw > 0 ? raw : -Math.min(14, Math.sqrt(-raw) * 1.6); /* oltre il bordo: resistenza elastica */
    s.pts.push([e.timeStamp, t.clientY]); /* l'ora del gesto, non quella in cui lo script lo riceve */
    if (s.pts.length > 6) s.pts.shift();
    sheet.style.transform = `translateY(${s.dy}px)`;
    scrim.style.opacity = String(1 - Math.max(0, s.dy) / s.h);
  }, { passive: false });
  const finish = (mayClose, at) => {
    if (!s) return;
    const g = s; s = null;
    if (!g.on) return;
    const now = at, first = g.pts.find((p) => now - p[0] < 110), last = g.pts[g.pts.length - 1];
    const v = first && last[0] > first[0] ? (last[1] - first[1]) / (last[0] - first[0]) : 0; /* px al millisecondo */
    sheet.classList.remove("dragging");
    void sheet.offsetWidth;
    scrim.style.transition = ""; scrim.style.opacity = "";
    /* conta dove arriverebbe il foglio: un colpetto veloce chiude, un trascinamento lento a metà torna su */
    if (mayClose && v > -0.1 && g.dy + v * 320 > g.h * 0.34) close(); else sheet.style.transform = "";
  };
  sheet.addEventListener("touchend", (e) => finish(true, e.timeStamp));
  sheet.addEventListener("touchcancel", (e) => finish(false, e.timeStamp));
}

/* Con la tastiera aperta iOS non accorcia la pagina: il foglio si alza nell'area visibile (l'assistente lo fa già da sé). */
function initKeyboard(sheets) {
  const vv = window.visualViewport;
  if (!vv) return;
  const fit = () => {
    for (const s of sheets) {
      if (s.id === "modal-ai") continue;
      const kb = s.classList.contains("open") && vv.scale < 1.02 ? window.innerHeight - vv.height : 0;
      const up = kb > 120;
      s.style.bottom = up ? `${Math.max(8, Math.round(window.innerHeight - vv.height - vv.offsetTop + 8))}px` : "";
      s.style.maxHeight = up ? `${Math.round(vv.height - 16)}px` : "";
      if (up && s.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: "nearest" });
    }
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
}

/* ---------- conferme ---------- */
/**
 * Conferma nello stile dell'app. Si risolve con true solo se si tocca l'azione.
 * `typeWord`: parola da scrivere prima che l'azione si attivi (azzeramento).
 */
export function confirmAction({ title, text = "", action, typeWord = "" }) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "ask";
    d.innerHTML = `<div class="ask-box"><h2 id="ask-t"></h2><p id="ask-p"></p><input type="text" class="ask-in" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"><button type="button" class="ask-go"></button></div><button type="button" class="ask-no" autofocus>Annulla</button>`;
    d.setAttribute("aria-labelledby", "ask-t"); d.setAttribute("aria-describedby", "ask-p");
    d.querySelector("h2").textContent = title;
    d.querySelector("p").textContent = text;
    const go = d.querySelector(".ask-go"), input = d.querySelector(".ask-in");
    go.textContent = action;
    if (typeWord) {
      input.placeholder = `Scrivi ${typeWord}`; input.setAttribute("aria-label", `Scrivi ${typeWord} per confermare`);
      go.disabled = true;
      input.addEventListener("input", () => { go.disabled = input.value.trim().toUpperCase() !== typeWord; });
    } else input.remove();
    let done = false;
    const end = (ok) => {
      if (done) return;
      done = true;
      d.classList.remove("in");
      setTimeout(() => { d.close(); d.remove(); resolve(ok); }, prefersReducedMotion() ? 0 : 240);
    };
    go.addEventListener("click", () => end(true));
    d.querySelector(".ask-no").addEventListener("click", () => end(false));
    d.addEventListener("cancel", (e) => { e.preventDefault(); end(false); });
    d.addEventListener("click", (e) => { if (e.target === d) end(false); });
    document.body.append(d);
    d.showModal();
    void d.offsetWidth;
    d.classList.add("in");
  });
}

/* ---------- scorri a sinistra per eliminare ---------- */
const WIDTH = 92;
let openRow = null;
const setX = (w, x) => w.style.setProperty("--x", `${x}px`);
function closeRow() { if (openRow) { setX(openRow, 0); openRow.classList.remove("open"); openRow = null; } }

/** Avvolge una riga: scorrendo a sinistra compare Elimina; scorrendo fino in fondo elimina subito. */
export function swipeable(row, onDelete) {
  const w = document.createElement("div");
  w.className = "swipe";
  const b = document.createElement("button");
  b.type = "button"; b.className = "swipe-del"; b.tabIndex = -1; b.setAttribute("aria-hidden", "true"); b.textContent = "Elimina";
  w.append(row, b);
  let g = null, blockClick = false;
  const remove = () => {
    if (openRow === w) openRow = null;
    if (prefersReducedMotion()) { onDelete(); return; }
    w.style.height = `${w.offsetHeight}px`;
    void w.offsetHeight;
    setX(w, -w.offsetWidth);
    w.classList.add("gone");
    setTimeout(onDelete, 280);
  };
  b.addEventListener("click", (e) => { e.stopPropagation(); remove(); });
  row.addEventListener("click", (e) => {
    if (blockClick || openRow) { e.stopImmediatePropagation(); e.preventDefault(); blockClick = false; closeRow(); }
  }, true);
  w.addEventListener("pointerdown", (e) => {
    blockClick = false;
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0) || e.target === b) return;
    if (openRow && openRow !== w) closeRow();
    g = { x: e.clientX, y: e.clientY, from: openRow === w ? -WIDTH : 0, on: false, dx: 0, t: e.timeStamp, lx: e.clientX, v: 0 };
  });
  w.addEventListener("pointermove", (e) => {
    if (!g) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.on) {
      if (Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) { g = null; return; }
      if (Math.abs(dx) < 9) return;
      g.on = true; g.x = e.clientX;
      w.setPointerCapture(e.pointerId);
      w.classList.add("moving");
      return;
    }
    const now = e.timeStamp;
    if (now > g.t) g.v = 0.6 * ((e.clientX - g.lx) / (now - g.t)) + 0.4 * g.v;
    g.t = now; g.lx = e.clientX;
    g.dx = Math.min(0, g.from + e.clientX - g.x);
    w.classList.toggle("full", -g.dx > w.offsetWidth * 0.6);
    setX(w, g.dx);
  });
  const up = (e) => {
    if (!g) return;
    const s = g; g = null;
    if (!s.on) return;
    blockClick = true; setTimeout(() => { blockClick = false; }, 60);
    const full = w.classList.contains("full");
    w.classList.remove("moving", "full");
    if (e.type === "pointerup" && full) { remove(); return; }
    const open = e.type === "pointerup" && s.dx + s.v * 120 < -WIDTH / 2;
    if (open) { openRow = w; w.classList.add("open"); setX(w, -WIDTH); }
    else { setX(w, 0); w.classList.remove("open"); if (openRow === w) openRow = null; }
  };
  w.addEventListener("pointerup", up);
  w.addEventListener("pointercancel", up);
  return w;
}

/* ---------- avvio ---------- */
/** @param {HTMLElement[]} sheets tutti i fogli; `close` li chiude */
export function initNative(sheets, close) {
  initPress();
  sheets.forEach((s) => enableTouchDrag(s, close));
  initKeyboard(sheets);
  window.addEventListener("scroll", closeRow, { passive: true });
  document.addEventListener("pointerdown", (e) => { if (openRow && !openRow.contains(e.target)) closeRow(); }, { passive: true });
}
