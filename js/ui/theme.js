/**
 * Tema (Lumen chiaro · Obsidian scuro), tinta dell'app e mascheramento degli importi.
 * Il primo tema è applicato da uno script inline nel <head>, prima del primo disegno;
 * questo modulo lo tiene allineato alle scelte successive e al tema di sistema.
 */
import { $, $$ } from "./dom.js";
import { ctx } from "./context.js";
import { EYE_ICON, EYE_OFF_ICON, setPalette } from "./icons.js";

/**
 * Sfondo di ogni tinta nei due temi (barra di stato) e colore del filo d'accento nel mercurio (0–1).
 * Accento e sfondo dell'interfaccia stanno in app.css, sotto :root[data-tint].
 */
export const TINT_COLORS = {
  rosso: { light: "#D8D9DC", dark: "#060607", acc: [1, 0.3, 0.36] },
  rosa: { light: "#EAD9DF", dark: "#0A0608", acc: [1, 0.35, 0.62] },
  viola: { light: "#DFDAEA", dark: "#08060C", acc: [0.66, 0.5, 1] },
  blu: { light: "#D7DEEA", dark: "#05070B", acc: [0.35, 0.52, 1] },
  turchese: { light: "#D3E4E3", dark: "#040908", acc: [0.2, 0.85, 0.66] },
  oro: { light: "#E6DFD2", dark: "#090806", acc: [1, 0.78, 0.35] },
  champagne: { light: "#EDE4DA", dark: "#0A0807", acc: [1, 0.7, 0.58] },
  titanio: { light: "#D9DADB", dark: "#050506", acc: [0.85, 0.87, 0.9] },
  notte: { light: "#D5D9E3", dark: "#04050A", acc: [0.3, 0.42, 0.9] },
  ossidiana: { light: "#D6DCDB", dark: "#030606", acc: [0.2, 0.6, 0.55] },
  ciano: { light: "#D5E3E8", dark: "#02070A", acc: [0, 0.82, 1] },
  fucsia: { light: "#E8D6E4", dark: "#0A0309", acc: [1, 0.17, 0.84] },
  volt: { light: "#E2E6D2", dark: "#070803", acc: [0.83, 1, 0] },
  laser: { light: "#D6DAEC", dark: "#03040C", acc: [0.24, 0.39, 1] }
};
/** Nome mostrato nella riga che apre la scelta. */
export const TINT_NAMES = {
  rosso: "Rubino",
  rosa: "Tormalina",
  viola: "Ametista",
  blu: "Zaffiro",
  turchese: "Smeraldo",
  oro: "Oro",
  champagne: "Champagne",
  titanio: "Titanio",
  notte: "Notte",
  ossidiana: "Ossidiana",
  ciano: "Ciano",
  fucsia: "Fucsia",
  volt: "Volt",
  laser: "Laser"
};
/** Accento di ogni tinta (come in app.css, tema chiaro): da qui nasce la palette Bicolore di icone e grafici. */
export const TINT_ACCENTS = {
  rosso: "#DD2E43", rosa: "#D72D7B", viola: "#8F50F0", blu: "#376CEF", turchese: "#258368",
  oro: "#8C6A1C", champagne: "#8A5E4A", titanio: "#2C2E33", notte: "#22336B", ossidiana: "#1F4E4A",
  ciano: "#00C8F5", fucsia: "#F01FC8", volt: "#D4FF00", laser: "#2F55FF"
};
export const tintOf = (settings) => (TINT_COLORS[settings.tint] ? settings.tint : "rosso");
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

/** Tema effettivo per una preferenza: "auto" segue il sistema. */
export const resolveTheme = (pref, systemDark) => (pref === "dark" || (pref === "auto" && systemDark) ? "dark" : "light");

export function applyTheme() {
  const pref = ctx.store.data.settings.theme || "auto";
  const theme = resolveTheme(pref, darkQuery.matches);
  const tint = tintOf(ctx.store.data.settings);
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (tint === "rosso") root.removeAttribute("data-tint"); else root.dataset.tint = tint;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = TINT_COLORS[tint][theme];
  $$('input[name="cfg-theme"]').forEach((r) => { r.checked = r.value === pref; });
  $$('input[name="cfg-tint"]').forEach((r) => { r.checked = r.value === tint; });
  const palette = ctx.store.data.settings.palette === "gioielli" ? "gioielli" : "bicolore";
  setPalette(palette, TINT_ACCENTS[tint]);
  root.dataset.palette = palette;
  $$('input[name="cfg-palette"]').forEach((r) => { r.checked = r.value === palette; });
  const now = $("#tint-current");
  if (now) now.textContent = TINT_NAMES[tint];
}

function watchSystemTheme() {
  const onChange = () => { if ((ctx.store.data.settings.theme || "auto") === "auto") applyTheme(); };
  if (darkQuery.addEventListener) darkQuery.addEventListener("change", onChange);
  else darkQuery.addListener(onChange);
}

export function applyMask() {
  const on = Boolean(ctx.store.data.settings.maskAmounts);
  document.body.classList.toggle("is-masked", on);
  const btn = $("#btn-mask");
  btn.setAttribute("aria-pressed", String(on));
  $("#cfg-mask").checked = on;
  btn.setAttribute("aria-label", on ? "Mostra importi" : "Nascondi importi");
  btn.innerHTML = on ? EYE_OFF_ICON : EYE_ICON;
}

export function initTheme() {
  watchSystemTheme();
  $("#cfg-mask").addEventListener("change", (e) => { ctx.store.setSetting("maskAmounts", e.target.checked); applyMask(); });
  $("#btn-mask").addEventListener("click", () => {
    ctx.store.setSetting("maskAmounts", !ctx.store.data.settings.maskAmounts);
    applyMask();
  });
  $$('input[name="cfg-theme"]').forEach((r) => r.addEventListener("change", () => {
    ctx.store.setSetting("theme", r.value);
    applyTheme();
  }));
  $$('input[name="cfg-tint"]').forEach((r) => r.addEventListener("change", () => {
    ctx.store.setSetting("tint", r.value);
    applyTheme();
    ctx.actions.renderAll(); /* icone e grafici seguono la tinta */
  }));
  $$('input[name="cfg-palette"]').forEach((r) => r.addEventListener("change", () => {
    ctx.store.setSetting("palette", r.value);
    applyTheme();
    ctx.actions.renderAll();
  }));
}
