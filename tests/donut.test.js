import { test } from "node:test";
import assert from "node:assert/strict";
import { drawDonut } from "../js/ui/charts.js";

/* Intervalli occupati da ogni capsula (arco + punte tonde), in radianti da mezzogiorno in senso orario. */
function capsules(cents) {
  const el = { innerHTML: "", setAttribute() {} };
  drawDonut(el, cents.map((c) => ({ cents: c, color: "#000" })), "spese");
  const cap = 7.5 / 84;
  const ang = (x, y) => { const t = Math.atan2(y - 100, x - 100) + Math.PI / 2; return t < 0 ? t + 2 * Math.PI : t; };
  return [...el.innerHTML.matchAll(/M([\d.]+) ([\d.]+)A84 84 0 \d 1 ([\d.]+) ([\d.]+)/g)].map((m) => {
    const s = ang(+m[1], +m[2]); let e = ang(+m[3], +m[4]); if (e < s) e += 2 * Math.PI;
    return [s - cap, e + cap];
  });
}

test("ciambella a capsule: anche uno spicchio piccolissimo non si accavalla ai vicini", () => {
  for (const set of [[7198, 6493, 4654, 448], [10000, 1, 1, 1, 1], [5000, 5000], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]]) {
    const iv = capsules(set);
    assert.equal(iv.length, set.length);
    for (let i = 1; i < iv.length; i++) assert.ok(iv[i][0] >= iv[i - 1][1] - 1e-3, `${set}: capsula ${i} sopra la ${i - 1}`);
    assert.ok(iv.at(-1)[1] <= iv[0][0] + 2 * Math.PI + 1e-3, `${set}: l'ultima capsula tocca la prima`);
  }
});
