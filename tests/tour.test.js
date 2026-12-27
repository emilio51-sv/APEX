import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TOUR_STEPS, SHORT_STEPS, placeTip, spotRect, nextVisible } from "../js/ui/tour-steps.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const TABS = ["oggi", "movimenti", "patrimonio", "fisse", "impostazioni"];

describe("guida interattiva", () => {
  test("ogni passo punta a un elemento che esiste, in una scheda valida", () => {
    for (const s of [...SHORT_STEPS, ...TOUR_STEPS]) {
      assert.ok(TABS.includes(s.tab), `${s.title}: scheda ${s.tab}`);
      const m = s.target.match(/^([#.])([\w-]+)$/);
      assert.ok(m, `${s.title}: selettore semplice`);
      const re = m[1] === "#" ? new RegExp(`id="${m[2]}"`) : new RegExp(`class="[^"]*\\b${m[2]}\\b`);
      assert.match(html, re, `${s.title}: ${s.target} manca in index.html`);
      assert.ok(s.title && s.text.length > 20, `${s.title}: testo`);
    }
  });

  test("attraversa tutte le sezioni e finisce sul tasto della guida", () => {
    for (const t of TABS) assert.ok(TOUR_STEPS.some((s) => s.tab === t), t);
    assert.equal(TOUR_STEPS.at(-1).target, "#btn-help");
  });

  test("guida breve: cinque passi, al primo avvio e dopo", () => {
    const start = ["#setup-card", "#hero-first"];
    assert.deepEqual(SHORT_STEPS.slice(0, 2).map((s) => s.target), start);
    for (const hidden of start) assert.equal(SHORT_STEPS.filter((s) => s.target !== hidden).length, 5);
    assert.match(html, /id="btn-help-full"/);
  });

  test("la vecchia scheda di benvenuto non c'è più", () => {
    assert.doesNotMatch(html, /onboard-card/);
    assert.match(html, /id="btn-help"/);
  });

  test("fumetto sotto, sopra o sovrapposto in base allo spazio", () => {
    assert.deepEqual(placeTip({ top: 100, bottom: 200 }, 180, 800, 40, 100), { top: 212, side: "below" });
    assert.deepEqual(placeTip({ top: 500, bottom: 640 }, 180, 800, 40, 100), { top: 308, side: "above" });
    assert.deepEqual(placeTip({ top: 60, bottom: 780 }, 180, 800, 40, 100), { top: 508, side: "over" });
  });

  test("il riflettore resta dentro lo schermo", () => {
    const r = spotRect({ top: -50, bottom: 1200, left: 16, width: 343 }, 800);
    assert.equal(r.top, 4);
    assert.equal(r.bottom, 796);
    assert.equal(r.height, 792);
    assert.equal(r.left, 10);
  });

  test("salta i passi nascosti in entrambe le direzioni", () => {
    const steps = [{ v: true }, { v: false }, { v: true }, { v: false }];
    const vis = (s) => s.v;
    assert.equal(nextVisible(0, 1, vis, steps), 2);
    assert.equal(nextVisible(2, 1, vis, steps), -1);
    assert.equal(nextVisible(2, -1, vis, steps), 0);
    assert.equal(nextVisible(-1, 1, vis, steps), 0);
  });
});
