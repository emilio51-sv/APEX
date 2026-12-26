/**
 * Testo del promemoria serale, calcolato sul telefono (il server non conosce nessun importo).
 *
 * Script senza import né export: il service worker lo carica con importScripts(), l'app e i test
 * lo importano come modulo. In entrambi i casi espone globalThis.APEX_NOTIFICA.
 *
 * L'app salva un piccolo riepilogo del ciclo a ogni aggiornamento della home; la sera il service
 * worker lo legge e ne ricava il ritmo di oggi, anche se nel frattempo l'app non è stata aperta.
 */
(function (root) {
  const DAY = 86400000;
  const utc = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const pad = (n) => String(n).padStart(2, "0");
  const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const euro = (cents) => String(Math.round(Math.abs(cents) / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + " €";

  const FALLBACK = { title: "Fine giornata", body: "Tutto in ordine? Controlla le spese di oggi." };

  /** Il riepilogo da salvare, dai numeri del ciclo (computeFinancials e computeTodayQuota). */
  function snapshot(fin, quota, now) {
    return {
      v: 1,
      date: dateStr(now),
      cycleStart: fin.cycle.startStr,
      cycleEnd: fin.cycle.endStr,
      totalDays: fin.totalDays,
      plannedCents: fin.budgetVariabilePianificato,
      spentCycleCents: fin.variableExpensesCents,
      spentTodayCents: quota.spentTodayCents || 0
    };
  }

  /**
   * Titolo e testo della notifica alla data `now`. Se il riepilogo manca, è di un altro ciclo
   * o non c'è un budget, torna il testo generico.
   *   ritmo = spesa prevista fino a oggi (budget variabile in parti uguali per giorno) − spesa del ciclo
   */
  function message(s, now) {
    if (!s || s.v !== 1 || !(s.plannedCents > 0) || !(s.totalDays > 0)) return FALLBACK;
    const today = dateStr(now);
    if (today < s.cycleStart || today > s.cycleEnd || today < s.date) return FALLBACK;
    const daysPassed = Math.min(s.totalDays, Math.round((utc(today) - utc(s.cycleStart)) / DAY) + 1);
    const expected = Math.round((s.plannedCents / s.totalDays) * daysPassed);
    const diff = expected - s.spentCycleCents;
    const spentToday = s.date === today ? s.spentTodayCents : 0;

    const title = Math.abs(diff) < 100 ? "Sei in linea con il previsto"
      : diff > 0 ? `Hai speso ${euro(diff)} meno del previsto` : `Hai speso ${euro(diff)} più del previsto`;
    const body = spentToday <= 0 ? "Oggi nessuna spesa segnata. Se hai comprato qualcosa, aggiungilo ora."
      : diff > -100 ? `Oggi hai speso ${euro(spentToday)}. Continua così.`
      : `Oggi hai speso ${euro(spentToday)}. Rallentando un po' torni in linea.`;
    return { title, body };
  }

  root.APEX_NOTIFICA = { snapshot, message, FALLBACK, CACHE: "apex2-riepilogo-notifica", KEY: "./riepilogo-notifica.json" };
})(typeof self !== "undefined" ? self : globalThis);
