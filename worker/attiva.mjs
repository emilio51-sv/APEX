/**
 * Attiva il promemoria serale in un colpo solo (vedi LEGGIMI.md).
 *
 *   npm run promemoria
 *
 * Entra in Cloudflare con le chiavi del file .env (vedi .env.example) o, se mancano, dal browser, crea l'archivio, genera le chiavi, pubblica il Worker,
 * salva la chiave privata come secret e scrive in js/config.js i due valori pubblici.
 * Si può rilanciare: riusa archivio e chiavi già creati.
 * La chiave privata resta in worker/.chiavi.json (ignorato da git) e nel secret del Worker.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { findKvId, findWorkerUrl, patchWranglerToml, patchConfig } from "./attiva-lib.mjs";
import { caricaEnv } from "./env-locale.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
caricaEnv(root);
/* nome diverso da "SUBS", l'archivio delle iscrizioni dell'app pubblicata (finanze-promemoria-SUBS) */
const KV_NAME = "APEX_SUBS";
const SUBJECT = "https://emilio51-sv.github.io/APEX/";

/** Esegue wrangler dalla cartella worker/. Con capture l'output viene anche mostrato. */
function wrangler(args, { capture = false, input, cwd = here } = {}) {
  const r = spawnSync("npx", ["--yes", "wrangler@4", ...args], {
    cwd, encoding: "utf8", input,
    stdio: capture || input !== undefined ? ["pipe", "pipe", "pipe"] : "inherit"
  });
  if (capture || input !== undefined) { process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || ""); }
  if (r.status !== 0) { console.error(`\n✗ wrangler ${args.join(" ")} non è riuscito.`); process.exit(1); }
  return (r.stdout || "") + (r.stderr || "");
}

function step(t) { console.log(`\n▸ ${t}`); }

step("Accesso a Cloudflare");
const TOKEN = process.env.CLOUDFLARE_API_TOKEN, ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID;
if (TOKEN && ACCOUNT) {
  /* Chiavi da .env o da GitHub Actions: niente browser. Un account nuovo non ha ancora un sottodominio workers.dev: lo creo. */
  const api = (method, body) => fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/subdomain`, {
    method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body)
  }).then((r) => r.json());
  const cur = await api("GET");
  if (cur.success && cur.result?.subdomain) console.log(`sottodominio: ${cur.result.subdomain}.workers.dev`);
  else {
    const made = await api("PUT", { subdomain: `apex-${Math.random().toString(36).slice(2, 8)}` });
    if (!made.success) { console.error("✗ Non riesco a creare il sottodominio workers.dev:", JSON.stringify(made.errors)); process.exit(1); }
    console.log(`sottodominio creato: ${made.result.subdomain}.workers.dev`);
  }
} else {
const who = spawnSync("npx", ["--yes", "wrangler@4", "whoami"], { cwd: here, encoding: "utf8" });
if (!/associated with the email|You are logged in/i.test((who.stdout || "") + (who.stderr || ""))) wrangler(["login"]);
}

/* Già configurato (chiavi in js/config.js, archivio in wrangler.toml): ripubblico solo il codice del server,
   senza cambiare chiavi, così le iscrizioni esistenti restano valide. */
const tomlNow = readFileSync(join(here, "wrangler.toml"), "utf8");
const cfgNow = readFileSync(join(root, "js", "config.js"), "utf8");
if (/^id = "[0-9a-f]{32}"$/m.test(tomlNow) && /VAPID_PUBLIC_KEY = "[A-Za-z0-9_-]{20,}";/.test(cfgNow) && !existsSync(join(here, ".chiavi.json"))) {
  step("Già configurato: ripubblico solo il server");
  wrangler(["deploy"], { capture: true });
  console.log("\n✓ Server aggiornato, chiavi invariate.");
  process.exit(0);
}

step("Chiavi VAPID");
const keyFile = join(here, ".chiavi.json");
let keys;
if (existsSync(keyFile)) { keys = JSON.parse(readFileSync(keyFile, "utf8")); console.log("riuso quelle già create"); }
else {
  const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
  keys = { publicKey: Buffer.from(raw).toString("base64url"), privateJwk: await crypto.subtle.exportKey("jwk", privateKey) };
  writeFileSync(keyFile, JSON.stringify(keys, null, 2), { mode: 0o600 });
  console.log("create e salvate in worker/.chiavi.json (non va nel repository)");
}

step("Archivio KV");
/* fuori da worker/: finché l'id è vuoto, wrangler rifiuta wrangler.toml */
const kv = (args) => wrangler(["kv", "namespace", ...args], { capture: true, cwd: tmpdir() });
let kvId = findKvId(kv(["list"]), KV_NAME);
if (!kvId) {
  kv(["create", KV_NAME]);
  kvId = findKvId(kv(["list"]), KV_NAME);
}
if (!kvId) { console.error("✗ Non trovo l'id dell'archivio KV."); process.exit(1); }

const tomlPath = join(here, "wrangler.toml");
writeFileSync(tomlPath, patchWranglerToml(readFileSync(tomlPath, "utf8"), { kvId, publicKey: keys.publicKey, subject: SUBJECT }));

step("Pubblicazione del Worker");
let url = findWorkerUrl(wrangler(["deploy"], { capture: true }));

step("Chiave privata come secret");
wrangler(["secret", "put", "VAPID_PRIVATE_JWK"], { input: JSON.stringify(keys.privateJwk) });

if (!url) url = process.argv.find((a) => a.startsWith("https://"));
if (!url) {
  console.error("\n✗ Non ho trovato l'indirizzo workers.dev nell'output. Rilancia aggiungendolo: npm run promemoria -- https://apex-promemoria.<nome>.workers.dev");
  process.exit(1);
}

step("Configurazione dell'app");
const cfgPath = join(root, "js", "config.js");
writeFileSync(cfgPath, patchConfig(readFileSync(cfgPath, "utf8"), { url, publicKey: keys.publicKey }));
spawnSync("node", ["scripts/build-sw.mjs"], { cwd: root, stdio: "inherit" });

console.log(`\n✓ Fatto. Server: ${url}`);
console.log(`  Chiave pubblica: ${keys.publicKey}`);
console.log("  Ora pubblica l'app (commit di js/config.js, sw.js e worker/wrangler.toml).");
