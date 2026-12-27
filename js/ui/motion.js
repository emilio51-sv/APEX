/** Cifre grandi, e il loro movimento quando cambiano. */
import { prefersReducedMotion } from "./dom.js";
import { splitAmount } from "../core/money.js";

/** Una cifra grande: centesimi e simbolo piccoli, in alto. */
export function bigHTML(cents) {
  const { negative, int, dec } = splitAmount(cents);
  return `${negative ? '<span class="neg">−</span>' : ""}<span>${int}</span><span class="dec">${dec}</span><span class="cur">€</span>`;
}

/** Quando un importo cambia si rimette a fuoco, senza mostrare valori intermedi falsi. */
export function focusIn(el) {
  if (!el || !el.animate || document.hidden || getComputedStyle(el).opacity < 1) return;
  const blur = !prefersReducedMotion() && !document.body.classList.contains("is-masked");
  const from = blur ? { opacity: .15, filter: "blur(6px)" } : { opacity: .15 };
  const to = blur ? { opacity: 1, filter: "blur(0px)" } : { opacity: 1 };
  el.animate([from, to], { duration: 260, easing: "cubic-bezier(.23, 1, .32, 1)" });
}
