/** Cifre grandi, e il loro movimento quando cambiano. */
import { splitAmount } from "../core/money.js";

/** Una cifra grande: centesimi e simbolo piccoli, in alto. */
export function bigHTML(cents) {
  const { negative, int, dec } = splitAmount(cents);
  return `${negative ? '<span class="neg">−</span>' : ""}<span>${int}</span><span class="dec">${dec}</span><span class="cur">€</span>`;
}

/** Quando un importo cambia riappare in dissolvenza, senza mostrare valori intermedi falsi. */
export function focusIn(el) {
  if (!el || !el.animate || document.hidden || getComputedStyle(el).opacity < 1) return;
  el.animate([{ opacity: .15 }, { opacity: 1 }], { duration: 260, easing: "cubic-bezier(.23, 1, .32, 1)" });
}
