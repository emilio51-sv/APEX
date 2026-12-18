/*
 * Service worker: l'app funziona offline servendo tutti i file da una cache versionata.
 * CACHE e ASSETS si generano con `npm run sw` (scripts/build-sw.mjs): la versione è un'impronta
 * del contenuto dei file, così ogni modifica scarica il nuovo insieme per intero e mai mescolato
 * con quello precedente. Un test fallisce se questo file non è aggiornato.
 */
const CACHE = "apex2-91585f1b225e";
importScripts("./js/core/notifica.js");
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/app.css",
  "./js/app.js",
  "./js/config.js",
  "./js/core/assistant-ai.js",
  "./js/core/assistant.js",
  "./js/core/backup.js",
  "./js/core/banca.js",
  "./js/core/budget.js",
  "./js/core/cassa.js",
  "./js/core/closed.js",
  "./js/core/csv.js",
  "./js/core/cycle.js",
  "./js/core/dates.js",
  "./js/core/forecast.js",
  "./js/core/goals.js",
  "./js/core/kpi.js",
  "./js/core/liquidita.js",
  "./js/core/money.js",
  "./js/core/notifica.js",
  "./js/core/recurring.js",
  "./js/core/suggest.js",
  "./js/core/summary.js",
  "./js/core/voice.js",
  "./js/data/ai-client.js",
  "./js/data/assistant-access.js",
  "./js/data/assistant-chats.js",
  "./js/data/migrate.js",
  "./js/data/persist.js",
  "./js/data/schema.js",
  "./js/data/store.js",
  "./js/data/validate.js",
  "./js/ui/assistant.js",
  "./js/ui/backup.js",
  "./js/ui/badge.js",
  "./js/ui/banca.js",
  "./js/ui/charts.js",
  "./js/ui/context.js",
  "./js/ui/dom.js",
  "./js/ui/fisse.js",
  "./js/ui/fondo.js",
  "./js/ui/forecast.js",
  "./js/ui/forms.js",
  "./js/ui/home.js",
  "./js/ui/icons.js",
  "./js/ui/items.js",
  "./js/ui/kpi.js",
  "./js/ui/limits.js",
  "./js/ui/liquidita.js",
  "./js/ui/menu.js",
  "./js/ui/motion.js",
  "./js/ui/movimenti.js",
  "./js/ui/pool.js",
  "./js/ui/reminder.js",
  "./js/ui/salary.js",
  "./js/ui/sheets.js",
  "./js/ui/summary.js",
  "./js/ui/textsize.js",
  "./js/ui/theme.js",
  "./js/ui/toast.js",
  "./js/ui/tour-steps.js",
  "./js/ui/tour.js",
  "./icons/apex.svg",
  "./icons/apple-touch-icon.png",
  "./icons/avvio/360x780@3-chiaro.png",
  "./icons/avvio/360x780@3-scuro.png",
  "./icons/avvio/375x667@2-chiaro.png",
  "./icons/avvio/375x667@2-scuro.png",
  "./icons/avvio/375x812@3-chiaro.png",
  "./icons/avvio/375x812@3-scuro.png",
  "./icons/avvio/390x844@3-chiaro.png",
  "./icons/avvio/390x844@3-scuro.png",
  "./icons/avvio/393x852@3-chiaro.png",
  "./icons/avvio/393x852@3-scuro.png",
  "./icons/avvio/402x874@3-chiaro.png",
  "./icons/avvio/402x874@3-scuro.png",
  "./icons/avvio/414x896@2-chiaro.png",
  "./icons/avvio/414x896@2-scuro.png",
  "./icons/avvio/414x896@3-chiaro.png",
  "./icons/avvio/414x896@3-scuro.png",
  "./icons/avvio/420x912@3-chiaro.png",
  "./icons/avvio/420x912@3-scuro.png",
  "./icons/avvio/428x926@3-chiaro.png",
  "./icons/avvio/428x926@3-scuro.png",
  "./icons/avvio/430x932@3-chiaro.png",
  "./icons/avvio/430x932@3-scuro.png",
  "./icons/avvio/440x956@3-chiaro.png",
  "./icons/avvio/440x956@3-scuro.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (e) => {
  /*
   * Ogni file si scarica con ?v=<versione> e si salva all'indirizzo normale. Il parametro cambia
   * la chiave della cache CDN di GitHub Pages (fino a 10 minuti): senza, subito dopo un rilascio
   * poteva arrivare l'index.html nuovo con il CSS vecchio, salvati insieme nella stessa cache.
   * Se un file non arriva, l'installazione fallisce e resta la versione precedente, intera.
   */
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(ASSETS.map(async (url) => {
    const res = await fetch(url + (url.includes("?") ? "&" : "?") + "v=" + CACHE, { cache: "reload" });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    await c.put(url, res);
  }))));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      /* solo le cache di APEX: sullo stesso dominio ci sono quelle dell'app pubblicata (Finanze), da non toccare */
      Promise.all(keys.filter((k) => k.startsWith("apex2-") && k !== CACHE && k !== self.APEX_NOTIFICA.CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  e.respondWith(caches.match(e.request).then((res) => res || fetch(e.request)));
});

/* ---------- promemoria serale (vedi worker/LEGGIMI.md) ---------- */
self.addEventListener("push", (e) => {
  /* 1 sull'icona finché non apri l'app (js/ui/badge.js lo toglie) */
  const badge = "setAppBadge" in self.navigator ? self.navigator.setAppBadge(1).catch(() => {}) : Promise.resolve();
  /* testo col ritmo del ciclo, dal riepilogo che l'app lascia sul telefono (js/core/notifica.js) */
  const N = self.APEX_NOTIFICA;
  const text = caches.open(N.CACHE).then((c) => c.match(N.KEY)).then((r) => (r ? r.json() : null))
    .then((s) => N.message(s, new Date())).catch(() => N.FALLBACK);
  e.waitUntil(Promise.all([badge, text.then(({ title, body }) => self.registration.showNotification(title, {
    body,
    tag: "promemoria-serale"
  }))]));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    /* si apre direttamente il foglio della spesa (js/app.js legge #registra o il messaggio) */
    const open = list.find((c) => "focus" in c);
    if (!open) return self.clients.openWindow("./#registra");
    open.postMessage({ type: "registra" });
    return open.focus();
  }));
});
