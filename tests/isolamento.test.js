/*
 * APEX vive sullo stesso dominio (emilio51-sv.github.io) dell'app pubblicata, Finanze, che è congelata.
 * Stesso dominio vuol dire stesso localStorage, stesso IndexedDB e stesse cache: qui si controlla
 * che APEX usi solo nomi suoi e non possa leggere, sovrascrivere o cancellare i dati di Finanze.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STORAGE_KEY, LEGACY_KEYS, PREMIGRATION_PREFIX } from "../js/data/schema.js";
import { REV_KEY, REV_MAX_KEY, DB_NAME, isAppKey } from "../js/data/persist.js";
import { AI_KEY, SPEND_KEY, COST_KEY } from "../js/data/assistant-access.js";
import { CHATS_KEY } from "../js/data/assistant-chats.js";
import { PUSH_SERVER_URL } from "../js/config.js";

const FINANZE_KEYS = [
  "finanze_pwa_master_v3", "finanze_pwa_data_v2", "finanze_pwa_data_v1", "finanze_pwa_rev", "finanze_pwa_rev_max",
  "finanze_pwa_premigration_v18", "apex_assistente_v1", "apex_assistente_v2", "apex_assistente_spesa_v1",
  "apex_assistente_costi_v1", "apex_assistente_chat_v1"
];

test("le chiavi dei dati sono tutte di APEX", () => {
  const keys = [STORAGE_KEY, ...LEGACY_KEYS, PREMIGRATION_PREFIX, REV_KEY, REV_MAX_KEY, AI_KEY, SPEND_KEY, COST_KEY, CHATS_KEY];
  for (const k of keys) assert.ok(k.startsWith("apex2_"), k);
  for (const k of FINANZE_KEYS) assert.equal(isAppKey(k), false, k);
});

test("database e cache non sono quelli di Finanze", () => {
  assert.notEqual(DB_NAME, "apex");
  const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(sw, /const CACHE = "apex2-[0-9a-f]{12}";/);
  assert.match(sw, /k\.startsWith\("apex2-"\)/, "all'attivazione si cancellano solo le cache di APEX");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(!html.includes("finanze_pwa"));
});

test("il promemoria non usa il server di Finanze", () => {
  assert.ok(!PUSH_SERVER_URL.includes("finanze-promemoria"));
  const toml = readFileSync(new URL("../worker/wrangler.toml", import.meta.url), "utf8");
  assert.match(toml, /^name = "apex-promemoria"$/m);
  assert.ok(!toml.includes("fd55a80d95714a089c02a5f81634d900"), "archivio KV di Finanze");
});
