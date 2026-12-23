/**
 * Legge le chiavi dal file .env nella cartella principale (vedi .env.example), se c'è.
 * Le variabili già presenti nell'ambiente vincono, quindi su GitHub Actions non cambia nulla.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

export function caricaEnv(root, env = process.env) {
  const file = resolve(root, ".env");
  if (existsSync(file)) {
    for (const [k, v] of Object.entries(parseEnv(readFileSync(file, "utf8")))) {
      /* una riga lasciata vuota vale come assente */
      if (v && !env[k]) env[k] = v;
    }
  }
  /* la chiave .pem può restare un file a parte: nel .env basta il nome */
  if (!env.EB_PRIVATE_KEY && env.EB_PRIVATE_KEY_FILE) {
    const pem = resolve(root, env.EB_PRIVATE_KEY_FILE);
    if (!existsSync(pem)) throw new Error(`EB_PRIVATE_KEY_FILE: non trovo il file ${pem}`);
    env.EB_PRIVATE_KEY = readFileSync(pem, "utf8");
  }
  return env;
}
