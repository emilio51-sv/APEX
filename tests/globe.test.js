import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spherePoints, project } from "../js/ui/globe.js";

describe("globo dell'assistente", () => {
  test("i punti stanno tutti sulla sfera e sono bilanciati attorno al centro", () => {
    const pts = spherePoints(90);
    assert.equal(pts.length, 90);
    for (const [x, y, z] of pts) assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-9);
    for (const k of [0, 1, 2]) assert.ok(Math.abs(pts.reduce((s, p) => s + p[k], 0) / 90) < .03);
  });

  test("a ogni angolo il disegno resta dentro il cerchio e la vicinanza fra 0 e 1", () => {
    for (let a = 0; a < 7; a += .5) {
      for (const p of spherePoints(90)) {
        const { x, y, near } = project(p, a);
        assert.ok(Math.hypot(x, y) <= 1 + 1e-9);
        assert.ok(near >= -1e-9 && near <= 1 + 1e-9);
      }
    }
  });
});
