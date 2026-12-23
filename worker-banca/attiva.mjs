/**
 * Pubblica il server banca e configura l'app (vedi LEGGIMI.md). Dal computer:
 *
 *   npm run banca
 *
 * legge le chiavi dal file .env (vedi .env.example). Funziona anche da GitHub Actions ("Attiva banca").
 *
 * Variabili d'ambiente:
 *   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID   accesso a Cloudflare
 *   EB_PRIVATE_KEY                                il contenuto del file .pem di Enable Banking
 *                                                 (oppure EB_PRIVATE_KEY_FILE con il nome del file)
 *   BANCA_CODICE                                  il codice di accesso che scriverai una volta nell'app
 * Si può rilanciare: riusa l'archivio e aggiorna codice, chiave e server.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { findKvId, findWorkerUrl } from "../worker/attiva-lib.mjs";
import { patchBancaToml, patchBancaConfig, checkCodice } from "./attiva-lib.mjs";
import { pemToPkcs8 } from "./logic.js";
import { caricaEnv } from "../worker/env-locale.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
caricaEnv(root);
const KV_NAME = "APEX_BANCA";

function wrangler(args, { input, cwd = here } = {}) {
  const r = spawnSync("npx", ["--yes", "wrangler@4", ...args], { cwd, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
  process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || "");
  if (r.status !== 0) { console.error(`\n✗ wrangler ${args[0]} ${args[1] || ""} non è riuscito.`); process.exit(1); }
  return (r.stdout || "") + (r.stderr || "");
}
const step = (t) => console.log(`\n▸ ${t}`);

/* Gli errori vanno su stdout come annotazioni di GitHub: si vedono anche nel riepilogo dell'esecuzione.
   Mai stampare i valori dei secret: solo lunghezze e controlli. */
const fail = (msg) => { console.log(`::error::${msg}`); process.exitCode = 1; throw new Error(msg); };
const pem = process.env.EB_PRIVATE_KEY || "";
/* spazi e a capo incollati per sbaglio all'inizio o alla fine del codice non contano */
const codice = (process.env.BANCA_CODICE || "").trim();
step("Controllo delle chiavi");
console.log(`EB_PRIVATE_KEY: ${pem.length} caratteri, ${pem.split(/\r?\n/).length} righe · BANCA_CODICE: ${codice.length} caratteri`);
/* solo le etichette delle righe BEGIN/END, che non sono segrete */
console.log(`etichette nella chiave: ${(pem.match(/-----(BEGIN|END) [A-Z ]+-----/g) || ["nessuna"]).join(", ")}`);
try { pemToPkcs8(pem); } catch (e) { fail("EB_PRIVATE_KEY non è una chiave .pem valida: incolla tutto il file, righe BEGIN ed END comprese."); }
const why = checkCodice(codice);
if (why) fail(`BANCA_CODICE ${why}`);
console.log("chiave e codice validi");

const TOKEN = process.env.CLOUDFLARE_API_TOKEN, ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID;
if (TOKEN && ACCOUNT) {
  step("Sottodominio workers.dev");
  /* un account nuovo non ce l'ha ancora: lo creo, come fa il promemoria */
  const api = (method, body) => fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/subdomain`, {
    method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body)
  }).then((r) => r.json());
  const cur = await api("GET");
  if (cur.success && cur.result?.subdomain) console.log(`${cur.result.subdomain}.workers.dev`);
  else {
    const made = await api("PUT", { subdomain: `apex-${Math.random().toString(36).slice(2, 8)}` });
    if (!made.success) { console.error("✗ Non riesco a creare il sottodominio workers.dev:", JSON.stringify(made.errors)); process.exit(1); }
    console.log(`creato: ${made.result.subdomain}.workers.dev`);
  }
}

step("Archivio KV");
const kv = (args) => wrangler(["kv", "namespace", ...args], { cwd: tmpdir() });
let kvId = findKvId(kv(["list"]), KV_NAME);
if (!kvId) { kv(["create", KV_NAME]); kvId = findKvId(kv(["list"]), KV_NAME); }
if (!kvId) { console.error("✗ Non trovo l'id dell'archivio KV."); process.exit(1); }
const tomlPath = join(here, "wrangler.toml");
writeFileSync(tomlPath, patchBancaToml(readFileSync(tomlPath, "utf8"), kvId));

step("Pubblicazione del server");
const url = findWorkerUrl(wrangler(["deploy"]));
if (!url) { console.error("✗ Non trovo l'indirizzo workers.dev nell'output di wrangler."); process.exit(1); }

step("Chiave e codice come secret");
wrangler(["secret", "put", "EB_PRIVATE_KEY"], { input: pem });
wrangler(["secret", "put", "BANCA_CODICE"], { input: codice });

step("Configurazione dell'app");
const cfgPath = join(root, "js", "config.js");
writeFileSync(cfgPath, patchBancaConfig(readFileSync(cfgPath, "utf8"), url));
spawnSync("node", ["scripts/build-sw.mjs"], { cwd: root, stdio: "inherit" });
console.log(`\n✓ Fatto. Server banca: ${url}`);
