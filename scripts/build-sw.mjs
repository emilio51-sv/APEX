/**
 * Aggiorna in sw.js l'elenco dei file da mettere in cache (ASSETS) e la versione della cache (CACHE).
 *
 *   npm run sw        riscrive sw.js
 *
 * La versione è un'impronta del contenuto di tutti i file: cambia da sola a ogni modifica e resta
 * uguale se nulla cambia. Un test fallisce se sw.js non è aggiornato, quindi non si può dimenticare.
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** Cartelle e file che compongono l'app pubblicata. */
const DIRS = ["css", "js", "fonts", "icons"];
/** Le schermate d'avvio servono solo a iOS quando si aggiunge l'app alla Home: niente cache offline. */
const SKIP = ["icons/avvio"];
const FILES = ["index.html", "manifest.json"];

function walk(dir) {
  return readdirSync(dir).sort().flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** @returns {{ assets: string[], cache: string }} */
export function computeAssets(root) {
  const files = [...FILES.map((f) => join(root, f)), ...DIRS.flatMap((d) => walk(join(root, d)))];
  const rel = files.map((f) => relative(root, f).split("\\").join("/")).filter((r) => !SKIP.some((d) => r.startsWith(d + "/")));
  const hash = createHash("sha256");
  for (const r of rel) hash.update(r + "\0").update(readFileSync(join(root, r))).update("\0");
  return { assets: ["./", ...rel.map((r) => "./" + r)], cache: "apex2-" + hash.digest("hex").slice(0, 12) };
}

/** Il contenuto di sw.js con ASSETS e CACHE aggiornati. */
export function buildSw(root) {
  const sw = readFileSync(join(root, "sw.js"), "utf8");
  const { assets, cache } = computeAssets(root);
  const list = "const ASSETS = [\n" + assets.map((a) => `  "${a}"`).join(",\n") + "\n];";
  const out = sw
    .replace(/const CACHE = "[^"]*";/, `const CACHE = "${cache}";`)
    .replace(/const ASSETS = \[[\s\S]*?\n\];/, list);
  if (!out.includes(cache) || !out.includes(list)) throw new Error("sw.js: CACHE o ASSETS non trovati");
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const out = buildSw(root);
  const before = readFileSync(join(root, "sw.js"), "utf8");
  if (out === before) console.log("sw.js è già aggiornato");
  else { writeFileSync(join(root, "sw.js"), out); console.log("sw.js aggiornato: " + computeAssets(root).cache); }
}
