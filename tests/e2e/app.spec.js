/**
 * Test end-to-end su schermo da telefono: l'app vera, in un browser vero.
 * Coprono quello che i test di logica non vedono: avvio, archivio sul dispositivo, offline, backup.
 */
import { test, expect } from "@playwright/test";
import { richData, NOW } from "../fixtures.js";
import { migrate } from "../../js/data/migrate.js";

const KEY = "apex2_master_v1";

/** Legge una chiave dall'IndexedDB dell'app. */
function readIdb(page, key) {
  return page.evaluate((k) => new Promise((resolve, reject) => {
    const r = indexedDB.open("apex2", 1);
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const g = r.result.transaction("kv").objectStore("kv").get(k);
      g.onsuccess = () => { r.result.close(); resolve(g.result ?? null); };
      g.onerror = () => reject(g.error);
    };
  }), key);
}

/** Aspetta che lo stato salvato in IndexedDB soddisfi una condizione. */
async function expectIdb(page, check) {
  await expect.poll(async () => {
    const raw = await readIdb(page, KEY);
    return raw ? check(JSON.parse(raw)) : false;
  }).toBe(true);
}

/** Con dati di cicli passati l'app apre il riepilogo dell'ultimo ciclo chiuso: lo si chiude. */
async function closeSummary(page) {
  await expect(page.locator("#modal-summary")).toHaveClass(/open/);
  await page.locator("#btn-summary-ok").click();
  await expect(page.locator("#modal-summary")).not.toHaveClass(/open/);
}

async function openMovimenti(page) {
  await page.locator('.dock-slot[data-tab="movimenti"]').click();
  await expect(page.locator("#view-movimenti")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  page.on("pageerror", (e) => { throw e; });
});

test("primo avvio: l'app si apre e mostra la giornata", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#header-date")).toContainText("novembre");
  await expect(page.locator("#btn-open-modal")).toBeVisible();
});

test("dati esistenti in localStorage: passano a IndexedDB senza perdite", async ({ page }) => {
  /* stato di un telefono con la versione precedente dell'app: dati solo in localStorage */
  const old = JSON.stringify(richData());
  await page.goto("./manifest.json");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, old]);

  await page.goto("./");
  await closeSummary(page);
  await openMovimenti(page);
  await expect(page.locator("#view-movimenti")).toContainText("Caffè");

  await expectIdb(page, (d) => d.transactions.length === 9 && d.transactions.some((t) => t.note === "Gomme"));
  expect(await readIdb(page, "apex2_premigration_vidb"), "copia fissa dei dati com'erano").toBe(old);
  const backup = await page.evaluate((k) => localStorage.getItem(k), KEY);
  expect(JSON.parse(backup).transactions.length, "localStorage resta come copia di riserva").toBe(9);

  /* al riavvio i dati sono gli stessi */
  await page.reload();
  await openMovimenti(page);
  await expect(page.locator("#view-movimenti")).toContainText("Caffè");
});

test("una spesa registrata resta dopo il riavvio", async ({ page }) => {
  await page.goto("./");
  await page.locator("#btn-open-modal").click();
  const sheet = page.locator("#modal-add");
  await expect(sheet).toHaveClass(/open/);
  for (const k of ["1", "2", ",", "5"]) await sheet.locator(`#tx-keys [data-k="${k}"]`).click();
  await expect(sheet.locator("#tx-amount")).toContainText("12,5");
  await sheet.locator("#tx-note").fill("Pranzo di prova");
  await sheet.locator("#btn-save-tx").click();
  await expect(sheet).not.toHaveClass(/open/);

  await expectIdb(page, (d) => d.transactions.some((t) => t.note === "Pranzo di prova" && t.amountCents === 1250));
  await page.reload();
  await openMovimenti(page);
  await expect(page.locator("#view-movimenti")).toContainText("Pranzo di prova");
});

test("in grande il saldo del ciclo, sotto la quota di oggi; una spesa grossa non manda in rosso la quota di oggi", async ({ page }) => {
  await page.goto("./manifest.json");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(richData())]);
  await page.goto("./");
  await closeSummary(page);
  await expect(page.locator("#hero-eyebrow")).toHaveText("Puoi spendere nel ciclo");
  /* ciclo 27 nov – 27 dic: dalla v21 finisce il 27 del mese */
  await expect(page.locator("#hero-num")).toContainText("1.382");
  await expect(page.locator("#today-k")).toHaveText("Puoi spendere oggi");
  await expect(page.locator("#today-v")).toContainText("24,92");

  await page.locator("#btn-open-modal").click();
  const sheet = page.locator("#modal-add");
  for (const k of ["1", "6", "0"]) await sheet.locator(`#tx-keys [data-k="${k}"]`).click();
  await expect(sheet.locator("#tx-after-text")).toContainText("Superi la quota di oggi");
  await sheet.locator("#btn-save-tx").click();
  await expect(sheet).not.toHaveClass(/open/);

  await expect(page.locator("#hero-num")).toContainText("1.222");
  await expect(page.locator("#today-k")).toHaveText("Da domani, al giorno");
  await expect(page.locator("#today-v")).toContainText("42,15");
  await expect(page.locator("#today-s")).toContainText("Quota di oggi superata di 135,08");
  await expect(page.locator("#hero")).toHaveAttribute("data-s", "warn");
});

test("un backup di una versione vecchia si importa ancora", async ({ page }) => {
  await page.goto("./");
  await page.locator("#btn-avatar").click();
  await expect(page.locator("#view-impostazioni")).toBeVisible();
  await page.locator("#import-json-input").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(richData())) });
  await expect(page.locator(".ask.in")).toContainText("9 movimenti");
  await Promise.all([page.waitForEvent("load"), page.locator(".ask-go").click()]);
  await closeSummary(page);
  await openMovimenti(page);
  await expect(page.locator("#view-movimenti")).toContainText("Caffè");
  await expectIdb(page, (d) => d.transactions.length === 9);
});

test("senza IndexedDB l'app funziona come prima su localStorage", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, "indexedDB", { value: undefined }); });
  await page.goto("./manifest.json");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(richData())]);
  await page.goto("./");
  await closeSummary(page);
  await openMovimenti(page);
  await expect(page.locator("#view-movimenti")).toContainText("Caffè");
});

test("funziona offline dopo la prima apertura", async ({ page, context }) => {
  await page.goto("./");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 15000 }).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#header-date")).toContainText("novembre");
  await openMovimenti(page);
});

test("promemoria attivo: la notifica serale scrive il ritmo del ciclo", async ({ page, context }) => {
  /* dati già migrati con il promemoria acceso, come su un telefono che l'ha attivato */
  const data = migrate(richData(), NOW).data;
  data.settings.reminder = { ...data.settings.reminder, enabled: true };
  await page.goto("./manifest.json");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(data)]);
  await page.goto("./");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  /* l'app lascia il riepilogo sul telefono... */
  await expect.poll(() => page.evaluate(async () => {
    const r = await (await caches.open("apex2-riepilogo-notifica")).match("./riepilogo-notifica.json");
    return r ? (await r.json()).date : null;
  })).toBe("2026-11-28");
  /* ...e il service worker ne ricava il testo */
  const sw = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const msg = await sw.evaluate(async () => {
    const N = self.APEX_NOTIFICA;
    const s = await (await (await caches.open(N.CACHE)).match(N.KEY)).json();
    return N.message(s, new Date(2026, 10, 28, 21));
  });
  expect(msg.title).toMatch(/^(Hai speso \d.* (meno|più) del previsto|Sei in linea)/);
});

test("switch: un tocco sulla riga o sulla levetta basta", async ({ page }) => {
  await page.goto("./");
  await page.locator("#btn-avatar").click();
  for (const id of ["cfg-quick-mode","cfg-backup-reminder"]) {
    const el = page.locator("#"+id);
    const row = el.locator("xpath=ancestor::div[contains(@class,'setting')][1]");
    /* al centro: in fondo allo schermo la riga può stare sotto la barra in basso */
    await row.evaluate((e) => e.scrollIntoView({ block: "center" }));
    const b0 = await el.isChecked();
    const small = await row.locator("small").boundingBox();
    await page.touchscreen.tap(small.x + 5, small.y + small.height/2);
    await expect(el).toBeChecked({ checked: !b0 });
    const lbl = await row.locator("label").boundingBox();
    await page.touchscreen.tap(lbl.x + 5, lbl.y + lbl.height/2);
    await expect(el).toBeChecked({ checked: b0 });
    const sw = await el.boundingBox();
    await page.touchscreen.tap(sw.x + sw.width/2, sw.y + sw.height/2);
    await expect(el).toBeChecked({ checked: !b0 });
  }
});

test("Patrimonio: sposto soldi dalla Cassa in un fondo nuovo, poi annullo", async ({ page }) => {
  /* dati già migrati: la v17 riscriverebbe i soldi sul conto partendo dal vecchio patrimonio */
  const data = migrate(richData(), NOW).data;
  data.settings.liquidity = { cents: 500000, date: "2026-11-01", fundCents: 300000 };
  await page.goto("./manifest.json");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(data)]);
  await page.goto("./");
  await closeSummary(page);
  await page.locator('.dock-slot[data-tab="patrimonio"]').click();
  await expect(page.locator("#pt-summary .pt-big")).toBeVisible();
  await page.locator("#btn-pt-move").click();
  await page.locator("#mv-from").selectOption("cassa");
  await page.locator("#mv-to").selectOption("new");
  await page.locator("#mv-new-name").fill("Vacanza");
  await page.locator("#mv-amount").fill("400");
  await page.locator("#mv-save").click();
  await expect(page.locator("#modal-move")).not.toHaveClass(/open/);
  await expectIdb(page, (d) => d.goals.some((g) => g.name === "Vacanza" && g.currentCents === 40000) && d.savingsMoves.some((m) => m.kind === "sposta"));
  await page.locator("#btn-toast-undo").click();
  await expectIdb(page, (d) => !d.goals.some((g) => g.name === "Vacanza") && !d.savingsMoves.some((m) => m.kind === "sposta"));
});

test("Categorie: ne creo una e la trovo quando registro una spesa", async ({ page }) => {
  await page.goto("./");
  await page.locator("#btn-avatar").click();
  await page.locator("#btn-new-category").click();
  await page.locator("#cat-name").fill("Casa");
  await page.locator("#form-category button[type=submit]").click();
  await expect(page.locator("#menu-cat-list")).toContainText("Casa");
  await page.locator("#btn-open-modal").click();
  await expect(page.locator("#category-chips-list")).toContainText("Casa");
});

test("accessibilità: il pizzico ingrandisce anche con un foglio aperto", async ({ page }) => {
  await page.goto("./");
  const cdp = await page.context().newCDPSession(page);
  const scale = () => page.evaluate(() => window.visualViewport.scale);
  /* due dita simmetriche attorno al centro, da una distanza all'altra */
  const pinch = async (from, to) => {
    const fingers = (d) => [{ x: 190 - d, y: 400, id: 0 }, { x: 190 + d, y: 400, id: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(from) });
    for (let i = 1; i <= 10; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(from + ((to - from) * i) / 10) });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };

  await pinch(40, 140);
  await expect.poll(scale).toBeGreaterThan(1.3);
  await pinch(150, 20);
  await expect.poll(scale).toBeLessThan(1.05);

  await page.locator("#btn-open-modal").click();
  await expect(page.locator("#modal-add")).toHaveClass(/open/);
  await pinch(40, 140);
  await expect.poll(scale).toBeGreaterThan(1.3);
});

test("accessibilità: le righe si annunciano con il testo che si vede", async ({ page }) => {
  await page.goto("./manifest.json");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(richData())]);
  await page.goto("./");
  await closeSummary(page);
  await expect(page.getByRole("button", { name: /^Profilo e menu$/ })).toBeVisible();
  await openMovimenti(page);
  await expect(page.locator("#view-movimenti").getByRole("button", { name: /Caffè.*€.*modifica/ }).first()).toBeVisible();
});

/* ---------- gesti da app iPhone (ui/native.js) ---------- */

/** App aperta con abbastanza movimenti da scorrere. */
async function openWithData(page) {
  const data = richData();
  for (let i = 0; i < 40; i++) data.transactions.push({ ...data.transactions[5], id: `x${i}`, note: `Prova ${i}` });
  await page.goto("./manifest.json");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(data)]);
  await page.goto("./");
  await closeSummary(page);
}

/**
 * Trascinamento con un dito. L'orologio dei test è fermo e fermerebbe anche l'ora dei tocchi (velocità zero):
 * qui l'ora è scritta a mano a ogni mossa, così la velocità è quella voluta su qualunque computer.
 */
async function drag(page, x, y, dx, dy, ms) {
  const cdp = await page.context().newCDPSession(page);
  const at = (t) => page.evaluate((v) => {
    window.testTouchTime = v;
    Object.defineProperty(Event.prototype, "timeStamp", { configurable: true, get: () => window.testTouchTime });
  }, t);
  const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  await at(1000);
  await send("touchStart", [{ x, y }]);
  for (let i = 1; i <= 8; i++) {
    await at(1000 + ms * i / 8);
    await send("touchMove", [{ x: x + dx * i / 8, y: y + dy * i / 8 }]);
  }
  await at(1008 + ms);
  await send("touchEnd", []);
  await cdp.detach();
}

test("ogni scheda ritrova la sua posizione; un secondo tocco torna in cima", async ({ page }) => {
  await openWithData(page);
  await openMovimenti(page);
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.locator('.dock-slot[data-tab="fisse"]').click();
  expect(await page.evaluate(() => window.scrollY), "la scheda nuova parte dall'alto, senza scorrimento animato").toBe(0);
  await page.locator('.dock-slot[data-tab="movimenti"]').click();
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(900);
  await page.locator('.dock-slot[data-tab="movimenti"]').click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("Oggi in due scene: la cifra, poi le schede, e ritorno anche con un gesto solo", async ({ page }) => {
  await openWithData(page);
  const cifra = page.locator("#hero-num"), scheda = page.locator("#hero-cycle"), corpo = page.locator("body");
  const { width, height } = page.viewportSize();
  const x = width / 2;
  await expect(cifra).toBeVisible();
  await expect(scheda).toBeHidden();

  await drag(page, x, height * .6, 0, -height * .08, 600);
  await expect(corpo, "gesto corto: resta la cifra").toHaveClass(/scena-cifra/);

  const arrivo = async () => {
    await expect(corpo).toHaveClass(/scena-schede/);
    await expect(cifra).toBeHidden();
    await expect(scheda).toBeVisible();
    return page.evaluate(() => [scrollY, document.querySelector("#hero-cycle").getBoundingClientRect().top]);
  };
  await drag(page, x, height * .6, 0, -height * .3, 400);
  const primo = await arrivo();
  expect(primo[0]).toBe(0);

  await page.evaluate(() => window.scrollTo(0, 100));
  await drag(page, x, height * .2, 0, 100 + height * .3, 500);
  await expect(corpo, "scorre fino in cima e prosegue fino alla cifra").toHaveClass(/scena-cifra/);

  await page.locator("#hero-down").click();
  expect(await arrivo(), "la prima scheda si ferma sempre nello stesso punto").toEqual(primo);
  await page.evaluate(() => window.scrollTo(0, 500));
  await page.locator('.dock-slot[data-tab="oggi"]').click();
  await expect(corpo).toHaveClass(/scena-cifra/);
  await expect(cifra).toBeVisible();
});

test("dopo la cifra le schede scorrono al primo gesto, anche mentre stanno arrivando", async ({ page }) => {
  await openWithData(page);
  const { width, height } = page.viewportSize();
  await drag(page, width / 2, height * .7, 0, -height * .3, 200);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), "nessun blocco da togliere").not.toBe("hidden");
  await drag(page, width / 2, height * .7, 0, -height * .3, 200);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(80);
  await expect(page.locator("body")).toHaveClass(/scena-schede/);
});

test("cambio di schermata: tocchi rapidi, resta aperta solo l'ultima", async ({ page }) => {
  await openWithData(page);
  await page.evaluate(() => { for (const t of ["movimenti", "patrimonio", "oggi", "fisse"]) document.querySelector(`.dock-slot[data-tab="${t}"]`).click(); });
  await expect(page.locator("#view-fisse")).toBeVisible();
  await expect(page.locator(".is-leaving")).toHaveCount(0);
  for (const t of ["oggi", "movimenti", "patrimonio", "impostazioni"]) await expect(page.locator(`#view-${t}`)).toBeHidden();
  expect(await page.evaluate(() => document.querySelectorAll(".view[inert]").length)).toBe(0);
});

test("fogli: un trascinamento corto torna su, un colpetto dal contenuto chiude", async ({ page }) => {
  await page.goto("./");
  await page.locator("#btn-open-modal").click();
  const sheet = page.locator("#modal-add");
  await expect(sheet).toHaveClass(/open/);
  await page.waitForTimeout(600);
  const b = await page.locator("#tx-keys").boundingBox();
  await drag(page, b.x + 60, b.y + 20, 0, 50, 500);
  await expect(sheet).toHaveClass(/open/);
  await page.waitForTimeout(600);
  await drag(page, b.x + 60, b.y + 20, 0, 140, 120);
  await expect(sheet).not.toHaveClass(/open/);
});

test("movimenti: scorrendo a sinistra si elimina, con Annulla", async ({ page }) => {
  await openWithData(page);
  await openMovimenti(page);
  const rows = page.locator("#view-movimenti .swipe");
  const n = await rows.count();
  const row = rows.nth(1);
  await row.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(500);
  const b = await row.boundingBox();
  await drag(page, b.x + 280, b.y + 25, -95, 0, 250);
  await expect(row).toHaveClass(/open/);
  await expect(page.locator("#modal-add"), "lo scorrimento non apre il foglio").not.toHaveClass(/open/);
  await row.locator(".swipe-del").click();
  await expect(rows).toHaveCount(n - 1);
  await page.locator("#btn-toast-undo").click();
  await expect(rows).toHaveCount(n);
});

test("azzeramento: prima la copia, poi solo scrivendo AZZERA", async ({ page }) => {
  await openWithData(page);
  await page.locator("#btn-avatar").click();
  await page.locator("#btn-reset-data").click();
  await page.locator(".ask-no").click();
  await expect(page.locator(".ask")).toHaveCount(0);
  await page.locator("#btn-reset-data").click();
  /* su iPhone e Android la copia può passare dal download: qui si controlla che parta prima della seconda conferma */
  await Promise.all([page.waitForEvent("download"), page.locator(".ask-go").click()]);
  await expect(page.locator(".ask.in h2")).toHaveText("Ultima conferma");
  await expect(page.locator(".ask-go")).toBeDisabled();
  await page.locator(".ask-in").fill("azzera");
  await Promise.all([page.waitForEvent("load"), page.locator(".ask-go").click()]);
  await expect.poll(async () => (await readIdb(page, KEY))?.includes("Prova") ?? false, "nessun movimento resta in archivio").toBe(false);
  await expect(page.locator("#view-oggi")).toHaveClass(/is-setup/);
});

test("riepilogo di un ciclo chiuso: le entrate divise in stipendio ed extra, solo se ci sono extra", async ({ page }) => {
  const data = richData();
  data.transactions.push({ ...data.transactions[7], id: "extra1", date: "2026-11-10", amountCents: 32050, note: "Lavoretto" });
  await page.goto("./manifest.json");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(data)]);
  await page.goto("./");
  const sheet = page.locator("#modal-summary");
  await expect(sheet).toHaveClass(/open/);
  await expect(sheet.locator(".kpi").first()).toContainText("1.870,50");
  const rows = sheet.locator("#sum-income .row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveText(/^Stipendio1\.550,00/);
  await expect(rows.nth(1)).toHaveText(/^Entrate extra320,50/);
  await page.locator("#btn-summary-ok").click();
  await expect(sheet).not.toHaveClass(/open/);

  /* il ciclo prima ha solo lo stipendio: il totale basta */
  await openMovimenti(page);
  await page.locator("#btn-month-prev").click();
  await page.locator("#btn-month-prev").click();
  await page.locator("#btn-open-summary").click();
  await expect(sheet).toHaveClass(/open/);
  await expect(sheet.locator(".kpi").first()).toContainText("1.600,00");
  await expect(rows).toHaveCount(0);
});
