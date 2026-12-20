/**
 * Assistente AI nell'app vera: vecchia chiave tolta dal telefono, richieste solo al server
 * dell'assistente (qui finto), niente movimenti né IBAN nelle richieste, spese salvate solo con Registra.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { NOW } from "../fixtures.js";

const SERVER = "https://apex-ai.prova.test";
const CODICE = "codice-di-prova-123";
const IBAN = "IT60X0542811101000000123456";
const config = readFileSync(new URL("../../js/config.js", import.meta.url), "utf8").replace(/^export const AI_SERVER_URL = ".*";$/m, `export const AI_SERVER_URL = "${SERVER}";`);

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const proposal = sse([
  { type: "message_start", message: { id: "m", model: "claude-haiku-5-5", role: "assistant", content: [], usage: { input_tokens: 100, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: "proponi_movimenti", input: {} } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify({ testo: "Controlla e registra:", movimenti: [{ tipo: "uscita", importo: 1.3, categoria: "varie", data: "2026-11-28", descrizione: "Caffè" }] }) } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 20 } },
  { type: "message_stop" }
]);

/* il service worker servirebbe la configurazione dalla sua cache: qui non serve */
test.use({ serviceWorkers: "block" });

test("assistente: vecchia chiave cancellata, codice del server, niente dati bancari, salvataggio solo con Registra", async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  page.on("pageerror", (e) => { throw e; });
  const sent = [];
  const direct = [];
  page.on("request", (r) => { if (r.url().includes("api.anthropic.com")) direct.push(r.url()); });
  await page.route("**/js/config.js", (route) => route.fulfill({ contentType: "text/javascript", body: config }));
  await page.route(`${SERVER}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "POST" } });
    sent.push({ url: req.url(), auth: req.headers().authorization, body: req.postData() });
    const cors = { "access-control-allow-origin": "*" };
    if (req.url().endsWith("/stato")) return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    return route.fulfill({ status: 200, headers: cors, contentType: "text/event-stream", body: proposal });
  });
  /* telefono con la versione precedente: chiave Anthropic salvata in localStorage */
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("avviato")) {
      sessionStorage.setItem("avviato", "1");
      localStorage.setItem("apex2_assistente_v2", JSON.stringify({ apiKey: "sk-ant-api03-vecchiachiavedeltelefono123", about: "Ho un PAC", credit: null }));
    }
  });

  await page.goto("./");
  await page.locator('.dock-slot[data-tab="impostazioni"]').click();
  await expect(page.locator("#ai-activate-sub")).toContainText("Da riattivare");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("sk-ant");
  await expect(page.locator("#btn-ai")).toBeHidden();

  await page.locator("#ai-activate").click();
  await expect(page.locator("#ai-key-msg")).toContainText("non sta più su questo iPhone");
  await expect(page.locator("#ai-about")).toHaveValue("Ho un PAC");
  await page.locator("#ai-key-input").fill(CODICE);
  await page.locator("#ai-key-save").click();
  await expect(page.locator("#btn-ai")).toBeVisible();

  /* il foglio del codice si chiude da solo dopo la conferma */
  await expect(page.locator("#modal-ai-key")).not.toHaveClass(/open/);
  await page.locator("#btn-ai").click();
  await expect(page.locator("#modal-ai")).toHaveClass(/open/);
  await page.locator("#ai-input").fill(`caffè 1,30 pagato dal conto ${IBAN}`);
  await page.locator("#ai-input").press("Enter");
  await expect(page.locator("#ai-log")).toContainText("Non ho inviato IBAN");
  await expect(page.locator("#ai-log [data-save]")).toBeVisible();

  const chat = sent.find((s) => s.url.endsWith("/v1/messages"));
  expect(chat.auth).toBe(`Bearer ${CODICE}`);
  expect(chat.body).not.toContain(IBAN);
  expect(chat.body).not.toContain('"movimenti":[[');
  expect(chat.body).not.toContain("sk-ant");
  expect(direct).toEqual([]);

  /* finché non si tocca Registra non c'è nessun movimento nuovo */
  const count = () => page.evaluate(() => JSON.parse(localStorage.getItem("apex2_master_v1") || "{\"transactions\":[]}").transactions.length);
  const before = await count();
  await page.locator("#ai-log [data-save]").click();
  await expect(page.locator("#ai-log .ai-done")).toContainText("Registrata");
  await expect.poll(count).toBe(before + 1);
});
