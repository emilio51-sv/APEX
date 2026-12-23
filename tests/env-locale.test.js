import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { caricaEnv } from "../worker/env-locale.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const cartella = (env) => {
  const dir = mkdtempSync(join(tmpdir(), "apex-env-"));
  if (env !== undefined) writeFileSync(join(dir, ".env"), env);
  return dir;
};

test("senza .env l'ambiente resta com'è", () => {
  assert.deepEqual(caricaEnv(cartella(), { A: "1" }), { A: "1" });
});

test(".env riempie solo ciò che manca e ignora le righe vuote", () => {
  const dir = cartella('CLOUDFLARE_API_TOKEN=dal-file\nCLOUDFLARE_ACCOUNT_ID=\nBANCA_CODICE="codice#finto-123"\n');
  assert.deepEqual(caricaEnv(dir, { CLOUDFLARE_API_TOKEN: "da-actions" }),
    { CLOUDFLARE_API_TOKEN: "da-actions", BANCA_CODICE: "codice#finto-123" });
});

test("la chiave .pem si legge dal file indicato", () => {
  const dir = cartella("EB_PRIVATE_KEY_FILE=finta.pem\n");
  writeFileSync(join(dir, "finta.pem"), "riga 1\nriga 2\n");
  assert.equal(caricaEnv(dir, {}).EB_PRIVATE_KEY, "riga 1\nriga 2\n");
  assert.throws(() => caricaEnv(cartella("EB_PRIVATE_KEY_FILE=manca.pem\n"), {}), /non trovo il file/);
});

test("git ignora .env e .pem ma non .env.example, che non contiene valori", () => {
  const ignorati = execFileSync("git", ["check-ignore", "--no-index", ".env", ".env.local", "chiave.pem"], { cwd: repo, encoding: "utf8" });
  assert.deepEqual(ignorati.trim().split("\n"), [".env", ".env.local", "chiave.pem"]);
  assert.throws(() => execFileSync("git", ["check-ignore", "--no-index", "-q", ".env.example"], { cwd: repo }));
  const righe = readFileSync(join(repo, ".env.example"), "utf8").split("\n").filter((r) => r && !r.startsWith("#"));
  for (const r of righe) assert.match(r, /^[A-Z_]+=("")?$/);
});
