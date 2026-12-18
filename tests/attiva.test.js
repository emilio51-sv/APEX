import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { findKvId, findWorkerUrl, patchWranglerToml, patchConfig } from "../worker/attiva-lib.mjs";
import { readFileSync } from "node:fs";

describe("attivazione del promemoria (npm run promemoria)", () => {
  test("trova l'id del KV anche con testo prima del JSON e titoli col prefisso", () => {
    const out = 'avviso\n[{"id":"aaa","title":"altro"},{"id":"bbb","title":"finanze-promemoria-SUBS"}]';
    assert.equal(findKvId(out, "SUBS"), "bbb");
    assert.equal(findKvId('[{"id":"ccc","title":"SUBS"}]', "SUBS"), "ccc");
    assert.equal(findKvId('[{"id":"ddd","title":"APEX_BANCA"}]\nnpm warn deprecated node-domexception@1.0.0: Use native DOMException', "APEX_BANCA"), "ddd");
    assert.equal(findKvId("niente", "SUBS"), null);
  });

  test("legge l'indirizzo workers.dev dall'output del deploy", () => {
    assert.equal(findWorkerUrl("Deployed finanze-promemoria triggers\n  https://finanze-promemoria.emilio.workers.dev\n  schedule: */15"), "https://finanze-promemoria.emilio.workers.dev");
    assert.equal(findWorkerUrl("nessun url"), null);
  });

  test("riempie wrangler.toml e config.js veri senza toccare il resto", () => {
    const toml = patchWranglerToml(readFileSync("worker/wrangler.toml", "utf8"), { kvId: "k1", publicKey: "PUB", subject: "https://x/" });
    assert.match(toml, /^id = "k1"$/m);
    assert.match(toml, /^VAPID_PUBLIC_KEY = "PUB"$/m);
    assert.match(toml, /^VAPID_SUBJECT = "https:\/\/x\/"$/m);
    assert.match(toml, /crons = \["\*\/15 \* \* \* \*"\]/);
    const cfg = patchConfig(readFileSync("js/config.js", "utf8"), { url: "https://s.workers.dev", publicKey: "PUB" });
    assert.match(cfg, /PUSH_SERVER_URL = "https:\/\/s\.workers\.dev";/);
    assert.match(cfg, /VAPID_PUBLIC_KEY = "PUB";/);
  });
});
