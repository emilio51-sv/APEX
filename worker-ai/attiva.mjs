/**
 * Pubblica il server dell'assistente e configura l'app (vedi LEGGIMI.md). Pensato per GitHub Actions
 * ("Attiva assistente"), funziona anche dal computer con wrangler già collegato a Cloudflare.
 *
 * Variabili d'ambiente:
 *   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID   accesso a Cloudflare
 *   ANTHROPIC_API_KEY                             la chiave API di Anthropic (resta solo sul server)
 *   AI_CODICE                                     il codice di accesso che scriverai una volta nell'app
 * Si può rilanciare: riusa l'archivio e aggiorna chiave, codice e server.
 * Mai stampare i valori dei secret: solo lunghezze e controlli.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { findKvId, findWorkerUrl } from "../worker/attiva-lib.mjs";
import { patchAiToml, patchAiConfig, checkAiCodice, looksLikeAnthropicKey } from "./attiva-lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const KV_NAME = "APEX_AI";

function wrangler(args, { input, cwd = here } = {}) {
  const r = spawnSync("npx", ["--yes", "wrangler@4", ...args], { cwd, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
  process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || "");
  if (r.status !== 0) { console.error(`\n✗ wrangler ${args[0]} ${args[1] || ""} non è riuscito.`); process.exit(1); }
  return (r.stdout || "") + (r.stderr || "");
}
const step = (t) => console.log(`\n▸ ${t}`);
const fail = (msg) => { console.log(`::error::${msg}`); process.exit(1); };

const key = (process.env.ANTHROPIC_API_KEY || "").trim();
const codice = (process.env.AI_CODICE || "").trim();
step("Controllo dei secret");
console.log(`ANTHROPIC_API_KEY: ${key.length} caratteri · AI_CODICE: ${codice.length} caratteri`);
if (!looksLikeAnthropicKey(key)) fail("ANTHROPIC_API_KEY non sembra una chiave Anthropic (inizia con sk-ant-).");
const why = checkAiCodice(codice);
if (why) fail(`AI_CODICE ${why}`);
console.log("chiave e codice validi");

step("Archivio KV");
const kv = (args) => wrangler(["kv", "namespace", ...args], { cwd: tmpdir() });
let kvId = findKvId(kv(["list"]), KV_NAME);
if (!kvId) { kv(["create", KV_NAME]); kvId = findKvId(kv(["list"]), KV_NAME); }
if (!kvId) fail("Non trovo l'id dell'archivio KV.");
const tomlPath = join(here, "wrangler.toml");
writeFileSync(tomlPath, patchAiToml(readFileSync(tomlPath, "utf8"), kvId));

step("Pubblicazione del server");
const url = findWorkerUrl(wrangler(["deploy"]));
if (!url) fail("Non trovo l'indirizzo workers.dev nell'output di wrangler.");

step("Chiave e codice come secret");
wrangler(["secret", "put", "ANTHROPIC_API_KEY"], { input: key });
wrangler(["secret", "put", "AI_CODICE"], { input: codice });

step("Configurazione dell'app");
const cfgPath = join(root, "js", "config.js");
writeFileSync(cfgPath, patchAiConfig(readFileSync(cfgPath, "utf8"), url));
spawnSync("node", ["scripts/build-sw.mjs"], { cwd: root, stdio: "inherit" });
console.log(`\n✓ Fatto. Server dell'assistente: ${url}`);
