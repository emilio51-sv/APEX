/**
 * Passi della guida interattiva (voci "Guida dell’app" e "Guida completa" nel Menu) e calcolo della posizione del fumetto.
 * Nessun DOM qui: il file è importato anche dai test, che controllano che ogni bersaglio esista.
 *
 * Ogni passo: tab da aprire, selettore del bersaglio, `card: true` per evidenziare la scheda
 * che lo contiene, titolo e testo. Un bersaglio nascosto (es. nessun ciclo chiuso) viene saltato.
 */

/** Guida breve: cinque passi. Il primo è lo stipendio al primo avvio, il saldo quando lo stipendio c'è già. */
export const SHORT_STEPS = [
  { tab: "oggi", target: "#setup-card", title: "Parti dallo stipendio",
    text: "Scrivi quanto ti è arrivato e quando. Da qui APEX calcola quanto puoi spendere ogni giorno." },
  { tab: "oggi", target: "#hero-first", title: "Quanto puoi spendere",
    text: "In grande quanto resta fino al prossimo stipendio, con spese fisse e risparmio già tolti. Sotto, quanto puoi spendere oggi." },
  { tab: "oggi", target: "#btn-open-modal", title: "Registra una spesa",
    text: "Tocca il +, scrivi o detta l'importo e scegli la categoria. La quota di oggi si aggiorna subito." },
  { tab: "movimenti", target: "#movimenti-filter-row", title: "Movimenti",
    text: "Qui trovi tutto quello che hai registrato. Cerca, filtra o tocca un movimento per correggerlo." },
  { tab: "patrimonio", target: "#pt-summary", title: "Patrimonio",
    text: "I soldi che hai in tutto: conto e Cassa risparmi, obiettivi e investimenti, meno i debiti." },
  { tab: "fisse", target: "#plan-summary", title: "Piano",
    text: "Stipendio, spese fisse, risparmio e obiettivi: tocca una riga per cambiarla. Per il resto c'è la Guida completa nel Menu." },
];

/** Guida completa. */
export const TOUR_STEPS = [
  { tab: "oggi", target: "#hero-first", title: "Saldo del ciclo e quota di oggi",
    text: "La cifra grande è il saldo del ciclo: quanto puoi ancora spendere fino al prossimo stipendio, con spese fisse, risparmio e obiettivi già tolti. Sotto trovi quanto puoi spendere oggi, cioè il saldo diviso per i giorni che restano. Se una spesa grossa supera la quota di oggi, l'eccedenza viene spalmata sui giorni che restano." },
  { tab: "oggi", target: "#btn-mask", title: "Nascondi importi",
    text: "Tocca la cifra grande: sfoca tutte le cifre dell'app con un tocco, utile quando hai qualcuno accanto." },
  { tab: "oggi", target: "#hourglass", title: "Budget del ciclo",
    text: "La barra mostra quanto del budget del ciclo hai già speso. La tacca segna dove dovresti essere oggi: se la barra la supera, stai spendendo più in fretta del previsto." },
  { tab: "oggi", target: "#btn-open-modal", title: "Registra una spesa",
    text: "Il + sta a destra, staccato dalla barra: sempre nello stesso punto sotto il pollice. Aggiunge una spesa o un'entrata; puoi scrivere l'importo o dettarlo a voce." },
  { tab: "oggi", target: "#section-spese-categoria", title: "Spese per categoria",
    text: "L'elenco mostra dove vanno i soldi in questo ciclo, con quota e importo di ogni categoria e l'avviso se superi un limite. Tocca una categoria per vedere i suoi movimenti." },
  { tab: "oggi", target: "#btn-comp", title: "Composizione del ciclo",
    text: "Tocca \"Budget del ciclo\" per vedere come si passa dallo stipendio allo spendibile: si tolgono spese fisse, risparmio, obiettivi ed eventuale debito del ciclo prima." },
  { tab: "oggi", target: "#savings-card", title: "Patrimonio",
    text: "Il tuo patrimonio netto in una cifra, e per quanti mesi potresti vivere senza stipendio. Tocca Apri per vedere tutto." },
  { tab: "patrimonio", target: "#pt-summary", title: "Il tuo patrimonio",
    text: "Tutti i soldi insieme: conto e Cassa risparmi, obiettivi, investimenti, meno i debiti. La barra mostra come sono divisi; tocca una classe per vedere le voci." },
  { tab: "patrimonio", target: "#btn-pt-move", title: "Sposta soldi e nuovi fondi",
    text: "Sposta soldi tra la Cassa risparmi e gli obiettivi, o crea un fondo nuovo, per esempio per una vacanza. Il totale non cambia, e puoi annullare. Con Aggiungi conto scrivi conto titoli, crypto, buoni o debiti." },
  { tab: "patrimonio", target: "#sub-cassa", title: "Cassa risparmi",
    text: "Qui stanno i soldi da parte e arrivano i risparmi di ogni ciclo chiuso. Restano liquidi, pronti per spese grosse e imprevisti: decidi tu quanto investire o mettere in un obiettivo." },

  { tab: "movimenti", target: ".stepper", title: "Scegli il ciclo",
    text: "Con le frecce passi da un ciclo all'altro. Ogni ciclo va da un accredito dello stipendio al successivo. Tocca le date al centro per aprire l'elenco dei cicli passati, con saldo e riepilogo di ognuno." },
  { tab: "movimenti", target: "#btn-open-summary", title: "Riepilogo del ciclo",
    text: "Com'è andato il ciclo scelto, se hai rispettato il risparmio e un consiglio per il prossimo." },
  { tab: "movimenti", target: "#mov-chart", title: "Spesa giornaliera",
    text: "Tocca per aprire il grafico: una barra per ogni giorno del ciclo. Tocca una barra per vedere quanto hai speso quel giorno." },
  { tab: "movimenti", target: "#movimenti-filter-row", title: "Cerca e filtra",
    text: "Cerca per nota, categoria o importo; il tasto con le righe filtra per tipo e categoria, la freccia esporta in CSV. Tocca un movimento per modificarlo, anche se è in un ciclo già chiuso: l'app ti mostra prima cosa cambia." },

  { tab: "fisse", target: "#plan-summary", title: "Il tuo piano",
    text: "Dove va lo stipendio: fisse, risparmio e obiettivi che escono subito, e quanto resta per ogni giorno. Tocca una riga per cambiarla." },
  { tab: "fisse", target: "#plan-flow", title: "Dove va il risparmio",
    text: "Quello che metti da parte in questo ciclo e dove finirà in Patrimonio: quote degli obiettivi, risparmio mensile e avanzo previsto nella Cassa." },
  { tab: "fisse", target: "#sub-stipendio", title: "Stipendio e ciclo",
    text: "Inizia da qui: toccalo e inserisci data e importo dello stipendio. Puoi registrarne anche uno passato, l'app ricalcola il ciclo giusto." },
  { tab: "fisse", target: "#plan-summary", title: "Risparmio mensile",
    text: "Nella riga Risparmio mensile scegli quanto mettere da parte ogni ciclo: toccala per cambiarlo, da subito o dal prossimo ciclo." },
  { tab: "fisse", target: "#sub-fisse", title: "Spese fisse",
    text: "Affitto, rate e abbonamenti. Vengono messi da parte a inizio ciclo e registrati da soli il giorno dell'addebito." },
  { tab: "fisse", target: "#sub-pac", title: "PAC e obiettivi",
    text: "Piani di accumulo e obiettivi con una quota mensile protetta. Un obiettivo può anche essere coperto dal risparmio mensile." },
  { tab: "fisse", target: "#sub-limiti", title: "Limiti per categoria",
    text: "Un tetto di spesa per categoria: ti avvisa quando ti avvicini." },

  { tab: "oggi", target: "#btn-avatar", title: "Menu e profilo",
    text: "La foto in alto a sinistra apre il Menu con aspetto, categorie, promemoria e backup." },
  { tab: "impostazioni", target: "#menu-aspetto", title: "Aspetto e colori",
    text: "Tema chiaro o scuro, tinta dell'app e colori di icone e grafici: Tonali nascono dalla tinta e cambiano con lei." },
  { tab: "impostazioni", target: "#menu-categorie", title: "Categorie",
    text: "Crea le tue categorie con nome, icona e colore, rinominale o nascondile. Se ne elimini una, i suoi movimenti passano alla categoria che scegli." },
  { tab: "impostazioni", target: "#menu-promemoria", title: "Promemoria serale",
    text: "Una notifica la sera, all'ora che scegli, per ricordarti di registrare le spese. Di solito arriva solo nei giorni in cui non hai registrato nulla; con \"Ogni sera\" arriva sempre. Serve APEX aggiunta alla schermata Home e il permesso alle notifiche." },
  { tab: "impostazioni", target: "#menu-dati", title: "Backup",
    text: "I dati restano solo su questo iPhone. Salva una copia in File o su iCloud Drive: se passano 7 giorni senza backup, te lo ricordo in Oggi." },
  { tab: "impostazioni", target: "#btn-help", title: "Tutto qui",
    text: "Puoi rivedere questa guida quando vuoi dal Menu, alla voce Guida completa." },
];

/** Margine fra bersaglio, fumetto e bordi dello schermo. */
const GAP = 12;

/**
 * Dove mettere il fumetto alto `cardH` rispetto al riquadro evidenziato `spot` ({top, bottom}),
 * in uno schermo alto `vh` con le aree sicure `safeTop` e `safeBottom` (spazio per la tab bar).
 * Sotto se c'è posto, altrimenti sopra, altrimenti in basso sopra al bersaglio.
 */
export function placeTip(spot, cardH, vh, safeTop = 0, safeBottom = 0) {
  const minTop = safeTop + GAP;
  const maxBottom = vh - safeBottom - GAP;
  if (spot.bottom + GAP + cardH <= maxBottom) return { top: spot.bottom + GAP, side: "below" };
  if (spot.top - GAP - cardH >= minTop) return { top: spot.top - GAP - cardH, side: "above" };
  return { top: Math.max(minTop, maxBottom - cardH), side: "over" };
}

/** Il riquadro evidenziato, con un po' di aria intorno e tagliato ai bordi dello schermo. */
export function spotRect(rect, vh, pad = 6) {
  const top = Math.max(4, rect.top - pad);
  const bottom = Math.min(vh - 4, rect.bottom + pad);
  return { top, bottom, left: rect.left - pad, width: rect.width + pad * 2, height: Math.max(0, bottom - top) };
}

/** Indice del prossimo passo visibile nella direzione `dir` (1 o -1), oppure -1 se finiti. */
export function nextVisible(from, dir, isVisible, steps = TOUR_STEPS) {
  for (let i = from + dir; i >= 0 && i < steps.length; i += dir) if (isVisible(steps[i])) return i;
  return -1;
}
