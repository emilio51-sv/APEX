# APEX: panoramica del progetto

> **Documento tecnico e di prodotto.** Se non coincide con il codice, vale il codice.
> **Repository GitHub:** `emilio51-sv/APEX`
> **Target:** PWA per iPhone (Safari, «Aggiungi alla schermata Home»). Si apre e si testa anche su Android.
> **Da non confondere con Finanze** (`emilio51-sv/Finanze`): è un'app separata, congelata, che sta sullo stesso dominio. APEX usa solo nomi propri (`apex2…`) e non legge né tocca i suoi dati; lo controlla `tests/isolamento.test.js`.

---

## 1. VISIONE E MODELLO FINANZIARIO

L'app risponde a UNA sola domanda quotidiana in meno di 2 secondi:  
**"Quanto posso spendere questo mese e oggi?"**

### Regole del ciclo:
- **Ciclo stipendio:** ogni ciclo va dalla data di un accredito alla vigilia del successivo. Data e importo si registrano per ogni stipendio. Finché il prossimo non arriva, il ciclo finisce nel giorno del mese scelto nel Piano (`settings.cycleEndDay`, di base il 27; nei mesi più corti l'ultimo giorno) e lo stipendio è atteso il giorno dopo. Se lo stipendio atteso non è ancora registrato, il ciclo finisce oggi e si allunga di un giorno alla volta, senza falso allarme su quota e ritmo; dopo 20 giorni di ritardo torna alla stima mensile (`getPayrollCycle`, `getSalaryDue` in `core/cycle.js`).
- **Avanzo e debito:** quando si registra il nuovo accredito, il ciclo precedente si chiude e viene fotografato (`cycleSnapshots`): l'avanzo confluisce nei risparmi, il disavanzo passa al ciclo dopo come debito. Cambiare spese fisse, PAC o risparmio non altera i cicli chiusi. Cambiare un movimento o uno stipendio passato invece li ricalcola, con le regole di allora: vedi «Modifiche a cicli chiusi».
- **Spese fisse, risparmio mensile, PAC e obiettivi:** si tolgono tutti a inizio ciclo, prima di calcolare quanto si può spendere.

### Formula Maestra del Calcolo:
$$\text{Disponibile Ciclo} = (\text{Entrata Base} + \text{Entrate Extra}) - \text{Risparmio, PAC e obiettivi per ciclo} - \text{Spese Fisse per ciclo} - \text{Spese Variabili Fatte} - \text{Debito riportato}$$

$$\text{Budget di Oggi} = \max\left(0, \frac{\text{Disponibile}}{\text{Giorni Rimanenti nel Ciclo (oggi incluso)}}\right)$$

$$\text{Spesa Attesa ad Oggi} = \frac{\text{Budget Variabile Pianificato}}{\text{Giorni Totali Ciclo}} \times \text{Giorni Trascorsi}$$
$$\text{Ritmo di Marcia} = \text{Spesa Attesa ad Oggi} - \text{Spese Variabili Effettive}$$

---

## 2. VINCOLI TECNICI NON NEGOZIABILI

1. **Zero dipendenze esterne:** Solo HTML5, CSS3 vanilla e JavaScript moderno (ES2020+). Nessun bundler (Webpack/Vite), nessun framework (React/Vue), nessuna CDN. L'app deve funzionare offline al 100%.
2. **Moduli ES nativi, senza build:** `index.html` contiene solo la struttura e lo script del tema; CSS in `css/app.css`, logica in `js/` caricata con `<script type="module">`. Per evitare file di versioni diverse mescolati in cache, il service worker scarica tutti i file insieme in una cache versionata (`CACHE` in `sw.js`, con `cache: "reload"`). `CACHE` e l'elenco `ASSETS` si generano con **`npm run sw`**: la versione è un'impronta del contenuto dei file, e un test fallisce se `sw.js` non è aggiornato. In locale l'app va aperta da un server (es. `python3 -m http.server`), non con doppio clic: i moduli non funzionano da `file://`.
3. **Data Storage sul Dispositivo:** copia principale in **IndexedDB** (database `apex2`, archivio `kv`), copia di riserva sempre aggiornata in `localStorage` (`data/persist.js`). La chiave del documento è `apex2_master_v1`, con versione dello schema nel campo `version` (attuale: **24**; la storia delle versioni è in `data/schema.js`). Se i dati sono solo in `localStorage`, al primo avvio vengono copiati in IndexedDB, riletti per verifica e conservati anche in una copia fissa `apex2_premigration_vidb`; `localStorage` non viene svuotato. Un contatore (`apex2_rev`) in entrambe le copie decide all'avvio quale è più recente. Se IndexedDB non si apre (o non risponde entro 8 secondi) l'app usa solo `localStorage`, come prima. Ogni caricamento e ogni import passano da `migrate()`: valori predefiniti, conversione dei formati vecchi, importi resi interi e record non validi spostati in `quarantine` invece di essere persi. Prima di una migrazione di versione la copia grezza resta in `apex2_premigration_v<n>`. Nessun account e nessun server per i dati: usano la rete solo le parti facoltative (assistente AI, Trade Republic, promemoria serale). In localStorage c'è anche il contatore più alto mai salvato (`apex2_rev_max`): se un avvio senza IndexedDB trova la copia di riserva più vecchia, l'archivio si apre in sola lettura e un avviso chiede di riaprire l'app, così nessuna spesa va persa. Con IndexedDB le copie `premigration` stanno solo lì e quelle già al sicuro vengono tolte da localStorage.
4. **Precisione in Centesimi:** Tutti gli importi sono memorizzati come numeri interi (`amountCents`) per evitare errori di virgola mobile; la conversione in euro avviene solo in fase di rendering con `formatValuta()`, che produce sempre il formato `1.234,56 €` con separatore delle migliaia e segno meno tipografico (`−`). Gli importi digitati passano da `parseEuroToCents()`, che accetta `1.234,56`, `1234.56` e `25`.
5. **Date Locali Rigorose:** Date memorizzate sempre in formato `YYYY-MM-DD` calcolate con `getFullYear()`, `getMonth()` e `getDate()` locali (MAI usare `toISOString()` che restituisce UTC e sbaglia fuso orario attorno a mezzanotte).
6. **Ottimizzazioni iOS / Safari:**
   - Meta tag: `viewport-fit=cover`. Il pizzico per ingrandire è libero anche nei fogli (WCAG 1.4.4), il doppio tocco no; la dimensione del testo segue Impostazioni › Dimensioni testo.
   - Font-size input $\ge 16\text{px}$ per impedire lo zoom automatico di Safari.
   - `-webkit-tap-highlight-color: transparent`.
   - Supporto safe-area: `env(safe-area-inset-top)` e `env(safe-area-inset-bottom)`.
   - Tema applicato da uno script nel `<head>` prima del primo disegno, per evitare lampi di colore.

---

## 3. DESIGN SYSTEM (RESPIRA)

- **Respira (`css/respira.css`):** una cifra grande e sottile per schermata, molto spazio, vetro con un bordo di luce. Si carica dopo `css/app.css` e ne ritocca forme, misure e movimento; la struttura resta lì. Schede con raggio 34 px, titoli a 27 px, testi delle liste a sinistra; sono centrate solo le aperture delle pagine.

- **Passaggi tra le schermate (`ui/pages.js`):** la pagina che esce sale e si dissolve mentre quella nuova arriva dal basso, un blocco dopo l'altro, con la stessa curva della cifra di Oggi. Nei fogli il contenuto segue il foglio allo stesso modo. Con «riduci movimento» resta una dissolvenza di 200 ms.
- **Sfondo a mercurio:** `js/ui/pool.js` disegna in WebGL (nessuna dipendenza) un mercurio lento con un filo luminoso nella tinta scelta, la cui luce segue la quota rimasta, e un'onda a ogni spesa registrata. Passando dalla cifra alle schede la luce si sposta piano. Si ferma ad app nascosta e con «riduci movimento»; senza WebGL resta il colore di fondo. In alto sfuma nel fondo della tinta (`--bg`), lo stesso colore che iOS 26 dà alla barra di stato, così sotto l'orologio non si vede un taglio.
- **Due temi:** chiaro (mercurio argento su `#D8D9DC`) e scuro (mercurio nero su `#060607`), scelti nel Menu (Automatico, Chiaro, Scuro) (`settings.theme`: `auto` · `light` · `dark`) e applicati con `data-theme` sull'elemento radice.
- **Materiale vetro (`.glass`):** trasparenza regolata da `--g`, `backdrop-filter: blur() saturate(1.9)`, filetto luminoso sui bordi. Con `prefers-reduced-transparency` diventa una superficie piena.
- **Tinta solo per le azioni:** la tinta colora tasto Registra, tab attiva e pulsanti; i link testuali (`.link-btn`, `.tile-link`, `.sv-link`, «Imposta») sono neutri con ›.
- **Token:** colori in `:root` e ridefiniti in `:root[data-theme="dark"]`. Accento `--acc` (Rubino `#DD2E43` di base) solo per azioni (tasto Registra, tab attiva); stati semantici separati `--ok`, `--warn`, `--over`, sempre con icona e parola.
- **Palette «Gioielli brillanti» e finitura metallizzata:** le tinte dell'app sono 14 (`TINTS` in `data/schema.js`); le prime cinque sono Rubino, Tormalina, Ametista, Zaffiro e Smeraldo (chiavi salvate invariate: `rosso`, `rosa`, `viola`, `blu`, `turchese`); per i colori delle categorie vedi «Colori delle categorie» qui sotto. Tasto +, pulsanti pieni, pallini delle tinte, trattino della tab attiva e icone delle categorie sono piastrine di metallo anodizzato nella loro tinta (sezione «FINITURA METALLIZZATA» in fondo ad `app.css`): banda scura al centro per il simbolo bianco, riflessi ai bordi.
- **Colori delle categorie (`ui/icons.js`, `settings.palette`):** **Tonali** (di base; valore salvato `bicolore`) sono dodici toni della sola tinta dell'app, con la tonalità spostata al massimo di 30°, scuriti finché il simbolo bianco resta ad almeno 3:1; **Classici** (`gioielli`) sono i toni gioiello fissi. Icone e barre usano gli stessi toni.
- **Tipografia:** Manrope variabile (pesi 200–800) per testi e cifre; cifre tabulari in liste e tabelle, proporzionali nei totali grandi. I file sono in `fonts/` (licenza OFL) e nella cache offline; se non si caricano resta il font di sistema.
- **Barra in basso:** una capsula di vetro con 4 sezioni (Oggi, Movimenti, Patrimonio, Piano) e il tasto tondo `+` Registra staccato, sulla destra. Un trattino nella tinta segna la sezione attiva; un filo di luce gira lento sul bordo della capsula (fermo con «riduci movimento»). Il **Menu** si apre dalla foto profilo (o dalle iniziali) in alto a sinistra; un secondo tocco torna a Oggi.
- **Fogli:** flottanti e staccati dai bordi, angoli da 34 px, trascinabili verso il basso anche dal contenuto quando è in cima; conta la velocità, quindi un colpetto li chiude (`ui/native.js`).
- **Gesti (`ui/native.js`):** righe e controlli rispondono subito al tocco; il testo dell'interfaccia non si seleziona (resta selezionabile nei campi e nelle risposte dell'assistente); un movimento si elimina scorrendolo a sinistra, con Annulla; le conferme sono fogli dell'app (`confirmAction`), non finestre del browser.
- **Schede:** tornando dalla barra ognuna ritrova la sua posizione; un secondo tocco sulla scheda aperta riporta in cima.

## 4. STRUTTURA DELLE SCHERMATE E FUNZIONALITÀ ATTIVE

### A. Scheda "Oggi" (Dashboard)
- **Barra in alto:** foto profilo, o una sagoma neutra se manca, con un piccolo simbolo del menu (apre il Menu), giorno del ciclo con le sue date e data di oggi; a destra il globo dell'assistente, solo se è attivo. Gli importi si nascondono (`settings.maskAmounts`) toccando la cifra grande o con l'interruttore nel Menu. In Oggi la barra si vede con la cifra; dalle schede si torna prima alla cifra.
- **Guida interattiva (`ui/tour.js`, passi in `ui/tour-steps.js`):** la voce "Guida dell’app" nel Menu apre una guida breve di cinque passi (`SHORT_STEPS`), "Guida completa" il giro di tutte le schermate (`TOUR_STEPS`); entrambe accendono un riflettore su un elemento alla volta, passando per Oggi, Patrimonio, Movimenti, Piano e Menu, con Avanti, Indietro ed Esci (Esc e frecce da tastiera; tocco fuori dal fumetto = avanti). I passi con bersaglio nascosto vengono saltati; un test verifica che ogni bersaglio esista in `index.html`. Finché non è registrato uno stipendio maggiore di zero l'icona della voce pulsa. Al primo avvio non esiste alcun accredito: il ciclo è stimato sul giorno fisso finché non si registra lo stipendio.
- **Due scene (`ui/scene.js`):** Oggi si apre sulla sola cifra a tutto schermo; scorrendo o toccando la freccia arrivano le schede. Il passaggio segue il dito, oltre il 15% dello schermo si completa da solo (circa 750 ms, 500 al ritorno) e non si ferma mai a metà. Si torna alla cifra tirando giù dalla cima delle schede, anche con lo stesso gesto con cui si sale, o toccando «Oggi». Con «riduci movimento» è una dissolvenza di 200 ms.
- **Cifra «Puoi spendere nel ciclo»:** il saldo del ciclo in grande e i giorni che restano; sotto zero la scritta è «Saldo del ciclo». Nella prima scheda, «Puoi spendere oggi» con la quota del giorno e quanto si è già speso. Se una spesa supera la quota, la riga mostra «Da domani, al giorno» con la nuova quota e «Quota di oggi superata di X»: il rosso è riservato al saldo del ciclo sotto zero. La quota è fissata a inizio giornata (`computeTodayQuota`): disponibile a inizio giornata diviso per i giorni rimasti, oggi incluso.
- **Barra «Budget del ciclo»:** quanto del budget è già speso, divisa in giorni, con la tacca di dove si dovrebbe essere oggi. Toccando «Budget del ciclo ›» si apre la composizione. Sotto, il ritmo in una frase con icona e colore: «In linea con il previsto», «Hai speso X meno del previsto» o «Hai speso X più del previsto».
- **Leggibilità:** Le barre di progresso sono nel colore dell'inchiostro (`--ink`): grafite in chiaro, chiare in scuro; i segni «previsto» hanno un bordo nel colore opposto (`--ink-inv`).
- **Ordine delle schede:** quota di oggi e budget, composizione del ciclo (se aperta), Da verificare (Trade Republic), addebiti automatici di oggi e di domani, ultime spese, categorie, patrimonio, promemoria del backup. Le schede che non servono restano nascoste.
- **«È arrivato lo stipendio?» (`ui/salary.js`):** dal giorno in cui lo stipendio è atteso e finché non è registrato, in cima a Oggi: «Sì» lo registra con la data di oggi e l'importo dell'ultimo accredito (e apre il riepilogo del ciclo chiuso); «Altro importo» porta al Piano con i campi dello stipendio; la X lo rimanda a domani.
- **Primo avvio:** finché non c'è uno stipendio, Oggi mostra solo «Iniziamo dallo stipendio» (importo e data). Non ci sono spese fisse né PAC di esempio, quindi non si parte sotto zero.
- **Card Patrimonio** (`ui/kpi.js`, `core/kpi.js`): il patrimonio netto con la barra per classe, se si è scritto quanto c'è sul conto; altrimenti il totale messo da parte nei cicli chiusi. Sotto, due frasi. «Metti da parte il X% di quello che guadagni»: (accantonato a inizio ciclo + saldo a fine ciclo) ÷ entrate, media degli ultimi 3 cicli chiusi; senza cicli chiusi, la parte già accantonata nel ciclo in corso. «Con i soldi sul conto vivi N mesi senza stipendio»: soldi sul conto ÷ (spese fisse + media delle variabili degli ultimi 3 cicli), in arancio con icona sotto i 3 mesi. «Apri» porta alla scheda Patrimonio.
- **Limiti per categoria (facoltativi):** `categories[].limitCents` per ciclo, impostati nel Piano (chiusa, la lista mostra i limiti impostati e, fino a tre righe, le categorie con più spesa; «Tutte le N categorie» apre il resto). In Oggi la voce della categoria dice quanto resta (dall'80%) o di quanto si è oltre il limite, con icona e parole. Dopo una spesa che attraversa l'80% o il limite, il toast lo dice.
- **«Dove sono andati»:** sopra quante categorie sono oltre o vicine al limite, sotto l'elenco con quota, importo e una barra sottile. La ciambella (`drawDonut` in `ui/charts.js`) è disegnata ma nascosta. Prima le categorie oltre o vicino al limite, poi le altre per importo; se sono più di sei, le più piccole si raccolgono in «Altre» e «Tutte le categorie» le apre. Toccare una categoria apre i suoi movimenti. Nascosta in Modalità Rapida.
- **Composizione del ciclo, «Come si calcola»:** entrate, debito riportato, spese fisse, risparmio mensile, obiettivi e PAC, spendibile nel ciclo, già speso. Si apre toccando «Budget del ciclo».
- **«Le ultime spese»:** gli ultimi 3, dal più recente (a parità di data, per ora di inserimento); «Tutti» apre Movimenti.

### A2. Riepilogo di fine ciclo
- Quando un ciclo si chiude, all'apertura successiva (entro 10 giorni) compare una volta il foglio "Com'è andato il ciclo": avanzo o disavanzo, entrate (divise in stipendio ed entrate extra, se ce ne sono), spese variabili, media al giorno, le prime 5 categorie con la differenza rispetto al ciclo prima e un solo consiglio con numeri veri (`core/summary.js`). `settings.lastSummarySeen` ricorda l'ultimo mostrato. Per i cicli passati si riapre da Movimenti → "Riepilogo del ciclo".

### B. Scheda "Movimenti"
- **Selettore ciclo:** `‹ 27 nov – 26 dic ›`; le date al centro aprono l'elenco dei **Cicli passati** (avanzo o disavanzo, tocco = riepilogo). Il calcolo del mese di riferimento non salta il 29–31.
- **Spesa giornaliera:** una riga chiusa sopra la lista («in media X € al giorno»); aperta mostra le barre dell'intero ciclo contro la media prevista, totale uscite ed entrate extra.
- **Ricerca e filtri:** «Questo ciclo / Tutti i cicli», Tipo e Categoria stanno dietro il tasto filtri accanto alla ricerca (pallino nella tinta se un filtro è attivo); nella lista raggruppata le righe non ripetono la data del giorno; testo su nota, categoria e importo ("12,50" o "250"); tipo (uscite, entrate extra, fisse automatiche) e categoria, con numero di risultati e saldo.
- **Export CSV** dei movimenti filtrati (`core/csv.js`): separatore `;`, virgola decimale, date gg/mm/aaaa, BOM UTF-8, uscite negative, testi protetti dalle formule.
- **Ordine della scheda:** selettore del ciclo (chiamato con le date, es. "27 nov – 26 dic · stipendio di novembre"), ricerca e filtri, riepilogo del ciclo (cicli chiusi), riga della spesa giornaliera, lista. Il totale di ogni giorno separa uscite ed entrate; i titoli dei giorni sono capsule di vetro, leggibili sopra il mercurio.
- **Lista Raggruppata:** movimenti per giorno con subtotale. Tocco per modificare o eliminare (eliminazione annullabile).

### C. Scheda "Piano"
- **Spiegazioni dietro una «i»:** accanto al titolo di Spese fisse, PAC e obiettivi, Limiti per categoria e (nel Patrimonio) Cassa risparmi; chiuse di base, così chi apre l'app ogni giorno vede solo i numeri.
- **Riepilogo:** «Come si divide lo stipendio»: entrate, debito, spese fisse, risparmio mensile, PAC e obiettivi, e quanto resta da spendere. Toccando una riga si va alla sua sezione.
- **Dove va il risparmio:** quote degli obiettivi, risparmio mensile e avanzo previsto, con la classe del Patrimonio in cui finiscono.
- **Previsione di fine ciclo (`core/forecast.js`, `ui/forecast.js`):** l'avanzo previsto sta in «Dove va il risparmio»; «Come è calcolato l'avanzo previsto» apre un foglio con il conto passo per passo e la forchetta. Il ritmo dei giorni che restano fonde quello del ciclo in corso con quello degli ultimi 3 cicli chiusi (senza storico: spendibile ÷ giorni), con peso giorni chiusi / (giorni chiusi + 7). Le spese una tantum (almeno sei giorni di spesa abituale e almeno 75 €) contano una volta sola.
- **Stipendio e ciclo:** data e importo di ogni accredito e giorno di fine del ciclo.
- **Spese fisse automatiche:** ogni spesa fissa ha la data del prossimo addebito (`startDate`, che fissa anche il mese per trimestrali e annuali) e l'opzione "Registra in automatico" (`autoPost`). Il giorno dell'addebito l'app crea da sola il movimento (`recurringId`, id `auto_<spesa>_<data>`), all'avvio o al ritorno in app; `postedThrough` ricorda fin dove è arrivata, così non registra mai a ritroso né ricrea un movimento eliminato. Questi movimenti **non** riducono la quota né il budget variabile: la loro quota mensile è già sottratta a inizio ciclo. In Oggi un riquadro avvisa degli addebiti di domani e di quelli registrati oggi. Con l'aggiornamento alla v6 le mensili esistenti diventano automatiche da quel giorno; trimestrali e annuali restano manuali finché non si indica la data.
- **Spese Fisse:** frequenza **mensile**, **trimestrale (/3)** e **annuale (/12)**; per le non mensili è mostrata la quota mensile. Totale mensile accantonato.
- **PAC & obiettivi di risparmio:** nome, tipo (Obiettivo o Investimento), quota a ciclo, già accantonati, obiettivo opzionale e data entro cui raggiungerlo (`deadline`). `core/goals.js` calcola quanto mettere da parte a ogni ciclo per arrivarci in tempo (il foglio propone "Usa questa quota") e, senza scadenza, quando ci arrivi con la quota attuale. Ogni obiettivo mostra lo stato con icona e parole: in linea, servono X in più, raggiunto, scadenza passata. Totale mensile protetto. A ogni nuovo ciclo il saldo del piano cresce da solo della sua quota (`creditGoals`).
- **Risparmio mensile** (`settings.monthlySavingCents`, schema v12): una cifra fissa messa da parte a ogni stipendio, come le spese fisse, prima di calcolare lo spendibile. Si imposta dalla sua riga in cima al Piano; la composizione del ciclo in Oggi mostra il conto (entrate − debito − fisse − risparmio − obiettivi = spendibile). Un obiettivo può prendere la quota dal risparmio (`goals[].fromSaving`) invece di aggiungersi; se gli obiettivi collegati chiedono di più, si accantona la cifra più alta. Il riepilogo di fine ciclo dice se il risparmio è stato rispettato (`savingCheck`: intero se il ciclo non chiude in rosso, altrimenti il disavanzo lo riduce). Cambiandolo si sceglie **Da subito** (vale per il ciclo in corso e la quota si ricalcola) o **Dal prossimo ciclo** (`settings.pendingSaving`, schema v13: entra in vigore quando inizia il ciclo successivo, dopo che quello in corso si è chiuso col valore vecchio); negli ultimi 7 giorni del ciclo la scelta predefinita è la seconda.

### C1. Scheda "Patrimonio" (`ui/patrimonio.js`, `core/patrimonio.js`, schema v22)
- **Patrimonio netto** e barra per classe (Conti e liquidità, Obiettivi, Investimenti, Altro, Debiti), con classi apribili e le loro voci. Gli investimenti valgono il versato o il valore scritto: niente prezzi di mercato.
- **Sposta soldi** tra Cassa e obiettivi, anche verso un fondo nuovo (es. vacanza), annullabile (`savingsMoves` con `kind: "sposta"`).
- **Aggiungi conto:** conti e contanti, conto titoli, crypto, buoni, crediti, carte e prestiti scritti a mano (`accounts`).
- Sotto, le card Liquidità totale (C4) e Cassa risparmi (C3).

### C2. Foglio "Soldi sul conto" (`ui/kpi.js`, schema v17)
- Un solo campo, da scrivere una volta: quanto c'è sui conti (corrente e deposito). `settings.liquidity` = { cents, date }. Da lì l'app stima da sola il saldo aggiungendo, per ogni ciclo chiuso dopo quella data, risparmio mensile tenuto + avanzo (o togliendo il disavanzo); PAC e obiettivi non contano perché escono verso gli investimenti. Si corregge dallo stesso foglio. Il vecchio `netWorth` (v16) resta nei dati e la v17 prende da lì la liquidità più recente.

### C3. Cassa risparmi (`core/cassa.js`, `ui/cassa.js`, schema v19, v23)
- Dalla v23 non c'è più un fondo di emergenza a parte: tutti i soldi sul conto scritti a mano stanno nella **Cassa risparmi**, che fa anche da riserva per gli imprevisti. Con la migrazione il vecchio fondo è confluito nella Cassa (`liquidity.fundCents` ed `emergencyMonths` tolti, gli spostamenti col fondo diventano con la Cassa): il totale non cambia.
- A ogni ciclo chiuso i risparmi (risparmio mensile tenuto + avanzo) entrano nella Cassa come "nuovi"; un ciclo in rosso toglie dalla Cassa.
- **Decidi** apre il foglio "Decidi i risparmi": quanto investire (esce dal conto), il resto resta liquido nella Cassa. Con l'assistente attivo, la scheda del consiglio ha **Applica alla Cassa risparmi**, che apre lo stesso foglio già compilato. Le voci del consiglio hanno un `tipo` (investimento, liquido).
- **Spesa dai risparmi** (es. vacanza): esce dalla Cassa e non tocca la quota di ogni giorno.
- I mesi coperti (quanti mesi di spese copre il conto) restano nella card Patrimonio in Oggi, con il riferimento generale di 3–6 mesi.

### C4. Liquidità totale (`core/liquidita.js`, `ui/liquidita.js`)
- Card del Patrimonio: i soldi sul conto in questo momento, stimati, divisi in tre righe; sotto la riga della Cassa, ultima, stanno le sue azioni e i suoi ultimi movimenti (`#sub-cassa`, disegnato da `ui/cassa.js`). **Da spendere questo mese**: il Saldo del ciclo di Oggi, cioè quanto si può ancora spendere davvero (mai più dei soldi del mese sul conto; sotto zero se si è speso oltre il previsto). **Cassa risparmi**. **Risparmio del mese**: ancora sul conto finché il ciclo non si chiude e passa nella Cassa (con l'eventuale rientro di un ciclo in rosso). Le spese fisse del mese, come obiettivi e PAC, si tolgono tutte a inizio ciclo, anche quelle non ancora addebitate, come nel Saldo del ciclo. Il debito riportato non si toglie due volte. Barra divisa per parte, righe con importo e percentuale.
- PAC e obiettivi accantonati e soldi investiti dalla Cassa compaiono sotto, «Non contati nella liquidità». «Correggi» apre il foglio Soldi sul conto.
- In Oggi, nella card Patrimonio, «Liquidità totale X ›» porta alla card.

### D. Menu (dalla foto profilo in alto)
- **Profilo:** foto (ritagliata a 256 px, mostrata a 80 px; nell'intestazione 56 px, 48 sugli schermi stretti), ciclo attuale.
- **Aspetto:** Automatico · Chiaro · Scuro, tinta dell'app, colori delle categorie Tonali o Classici.
- **Modalità Rapida:** si inserisce solo la cifra; spariscono le categorie nel foglio del `+`, le spese per categoria in Oggi e i limiti nel Piano.
- **Categorie (`ui/categorie.js`):** crea, rinomina, cambia icona e colore, nascondi o elimina una categoria; eliminandola, i suoi movimenti passano a quella scelta.
- **Numero sull'icona**: solo 1 quando arriva il promemoria serale (lo mette il service worker con la Badging API), tolto appena apri l'app. Niente euro sull'icona: senza unità e fermo all'ultima apertura sembrava un conteggio di notifiche. `settings.appBadge` resta nei dati ma non è più usato.
- **Promemoria serale:** notifica push all'ora scelta (18–23, di default 21) solo nei giorni senza registrazioni, oppure ogni sera con l'interruttore "Ogni sera". **In APEX non è ancora configurato** (`PUSH_SERVER_URL` e `VAPID_PUBLIC_KEY` sono vuoti). Serve il piccolo server in `worker/` (Cloudflare Worker, istruzioni in `worker/LEGGIMI.md`) e i valori in `js/config.js`; finché mancano, la voce risulta "Non ancora disponibile". Il server conserva solo iscrizione push, ora, fuso e la data dell'ultima registrazione: nessun importo. `settings.reminder` = { enabled, hour, endpoint, always }. Il server si pubblica da GitHub Actions ("Attiva promemoria"; rilanciato ripubblica solo il codice, senza cambiare chiavi) e si controlla con "Verifica promemoria". Il testo dice il ritmo del ciclo ("Hai speso 45 € meno del previsto" / "Hai speso 12 € più del previsto", sotto la spesa di oggi): lo calcola il service worker da un riepilogo che la home salva sul telefono (Cache API `riepilogo-notifica`, `core/notifica.js`), così il server continua a non vedere importi; senza riepilogo valido torna "Fine giornata". Toccando la notifica si apre subito il foglio della spesa (`./#registra`, o un messaggio del service worker se l'app è già aperta).
- **Dati & Salvataggio:** backup JSON, **ripristino da backup** (con validazione e conferma), **"Azzera tutti i dati"** che dopo una prima conferma scarica un backup e poi chiede di scrivere AZZERA.

### D3. Controllo spese da Trade Republic (`core/banca.js`, `ui/banca.js`, `worker-banca/`, schema v20)
Facoltativo e **spento di base**: Menu › Trade Republic. Un Cloudflare Worker separato (`apex-banca`) tiene come secret la chiave di Enable Banking e il codice di accesso scelto dall'utente, e passa all'app solo data, importo e segno delle uscite (Trade Republic oggi non manda altro). La data è quella del pagamento; se la banca manda solo la contabilizzazione, un'uscita contabilizzata si data al giorno prima (le carte si contabilizzano il giorno dopo). All'apertura l'app chiede i dati al server al massimo una volta l'ora; il server legge da Trade Republic al massimo ogni 6 ore. APEX confronta le uscite dalla data di attivazione con le spese registrate (registrata solo se c'è una spesa con lo stesso importo nella stessa data; una spesa copre una sola uscita; nessun importo escluso a priori) e in Oggi mostra "Da verificare": **Registra** apre il foglio già compilato con la data dell'uscita, **Ignora** la toglie. Collegamento di 90 giorni con avviso 7 giorni prima. Attivazione in `worker-banca/LEGGIMI.md` (workflow "Attiva banca").

### D2. Assistente AI (con la propria chiave)
- Facoltativo, per chi vuole: Menu → "Assistente AI" → **Attiva assistente AI**. Una mini guida in 4 passi spiega come creare una chiave API su platform.claude.com (account, credito in Billing e limite di spesa in Limits, API Keys → Create Key). La chiave viene controllata gratis (`GET /v1/models`) prima di salvarla. Ognuno paga il proprio uso; nessun server di APEX in mezzo.
- La chiave e le note "Cosa deve sapere di te" restano in `localStorage` alla chiave `apex2_assistente_v2` (`data/assistant-access.js`), fuori dal documento dei dati e dai backup; nessuna modifica allo schema. "Disattiva e cancella chiave e chat" toglie tutto dal telefono. La vecchia chiave `apex2_assistente_v1` (codice personale) viene rimossa.
- Il tasto con il globo di punti in alto a destra (`ui/globe.js`: gira piano di continuo, veloce mentre l'assistente risponde) compare solo quando l'assistente è attivo. La Guida dell'app è nel Menu ("Guida dell'app").
- Chiamate dirette dal browser a `api.anthropic.com` (`data/ai-client.js`, fetch senza SDK, intestazione `anthropic-dangerous-direct-browser-access`). Logica e prompt in `core/assistant-ai.js` (puro, testato): Claude Haiku 5.5 per spese e domande, con strumenti `proponi_movimenti` e `consiglio_risparmi`; quando serve un consiglio sui risparmi risponde Claude Sonnet 5.5 con output JSON strutturato.
- Risposte fluide: le risposte di testo arrivano in streaming (`messages.stream` in `data/ai-client.js`, eventi SSE) e compaiono a ritmo costante; prima del primo pezzo ci sono i puntini "sto scrivendo". Schede delle spese e consigli entrano con una dissolvenza. Con "riduci movimento" il testo compare subito, senza animazioni.
- Foglio "Assistente" (`ui/assistant.js`): spese scritte o dettate diventano schede da confermare (toccare una scheda la apre nel foglio del + già compilata), domande sui propri dati, consigli su come dividere i risparmi con barra e voci in euro e avvertenza fissa "indicazioni generali, non consulenza personalizzata".
- Il contesto inviato lo prepara `core/assistant.js` (puro, testato): numeri del ciclo, spese fisse, obiettivi (con quanto c'è già dentro), soldi sul conto, spesa mensile tipo divisa in fisse e variabili, gli ultimi 6 cicli chiusi col nome del mese dello stipendio ("ottobre 2026" = ciclo aperto dallo stipendio di ottobre) e quanto si è risparmiato (risparmio mensile + avanzo), totali per categoria degli ultimi 3, movimenti del ciclo in corso e dei due precedenti. Le regole di APEX sono spiegate in entrambi i prompt (`APEX_RULES` in `core/assistant-ai.js`).
- Transizioni dell'assistente: stessa curva senza rimbalzo per fogli, elenco chat, cambio chat ed eliminazione; con "riduci movimento" niente animazioni. Con un foglio aperto la pagina sotto non scorre (overflow nascosto e tocchi bloccati fuori dalle zone che scorrono).
- Più chat: salvate solo sul telefono (`data/assistant-chats.js`, chiave `apex2_assistente_chat_v1`, al massimo 30), elenco con il tasto ☰ del foglio, nuova chat con ✎, eliminazione annullabile. Una chat riaperta ricorda le spese già registrate.
- Tastiera di iOS: con la tastiera aperta il foglio si adatta all'area visibile (`visualViewport`). Il foglio è pieno, senza sfocatura, per aprirsi senza scatti sopra il mercurio animato.
- Nel Menu, con l'assistente attivo, c'è una riga sola («Credito 9,88 $ · 24.692 domande ›») che apre il foglio Assistente AI (`#modal-ai-settings`) con spesa del mese, credito, Quanto costa e chiave. Costi sotto il centesimo scritti «meno di 0,01 $» (`formatCost`).
- Quanto costa (foglio Assistente AI): costo medio di una domanda o spesa (Haiku 5.5) e di un consiglio (Haiku 5.5 + Sonnet 5.5), misurato su questo telefono (`apex2_assistente_costi_v1`) o stimato finché non ci sono risposte, e quante ne stanno nel credito rimasto.
- Credito (foglio Assistente AI, solo con l'assistente attivo): l'app stima il costo di ogni risposta dai token (`usage`) e lo somma per giorno sul telefono (`apex2_assistente_spesa_v1`); mostra la spesa del mese e il residuo stimato rispetto al credito caricato scritto a mano. Il saldo esatto resta su platform.claude.com, alla voce Billing.

### E. Foglio di Inserimento (Tasto +)
- Uscita / Entrata extra (il titolo del foglio segue la scelta). Un'entrata extra si mostra in verde con il segno +, non ha categoria (le categorie spariscono dal foglio) e non pesa su spese per categoria, limiti e CSV; le entrate salvate prima con una categoria la perdono al caricamento (`checkTransaction`).
- Importo grande digitato dal tastierino (o dalla tastiera fisica), con anteprima immediata: quanto resta della quota di oggi dopo questa spesa, con il tratteggio anche nella barra del budget.
- **Inserimento vocale** con riconoscimento di numeri composti ("venticinque e cinquanta", "duemilacinquecento", "dodici euro e trenta centesimi").
- 9 categorie di base (tra cui Palestra, dalla v24) con icona e colore propri, nascoste in Modalità Rapida, in ordine d'uso negli ultimi 60 giorni: la più usata è la prima e parte già scelta. Scrivendo una descrizione già usata, la categoria si imposta da sola (finché non la si tocca).
- **Le tue spese frequenti** (`core/suggest.js`): fino a 3 pulsanti con le spese ripetute negli ultimi 60 giorni (descrizione, categoria e l'importo più usato). Un tocco compila tutto, poi «Registra». Le spese fisse automatiche non contano.
- Data odierna preimpostata e descrizione facoltativa.
- Toast "Annulla" per 5 secondi dopo inserimento ed eliminazione.

---

## 5. STRUTTURA DEL CODICE

```
index.html            struttura HTML, script del tema nel <head>, <script type="module" src="js/app.js">
fonts/                Manrope (woff2 latino e latino esteso) e licenza
icons/                icone dell'app (segno Nucleo nero su bianco; apex.svg è l'originale dei PNG); icons/avvio/ sono le schermate d'avvio di iOS (fuori dalla cache offline)
css/app.css           token, materiale vetro, componenti
css/respira.css       aspetto Respira, caricato dopo app.css
js/app.js             avvio: crea lo Store, collega le schermate, navigazione, service worker
js/config.js          indirizzi pubblici dei server facoltativi
js/core/              calcolo PURO: nessun DOM, nessuno storage, la data è sempre un argomento
  money.js            formatValuta, parseEuroToCents, limiti sugli importi
  dates.js            date locali YYYY-MM-DD
  cycle.js            cicli di stipendio e giorni del ciclo
  budget.js           disponibile, budget di oggi, ritmo, chiusura cicli, debito, liste
  closed.js           modifiche a cicli già chiusi
  forecast.js         previsione di fine ciclo
  recurring.js        spese fisse registrate in automatico
  goals.js            obiettivi: quote, scadenze, versamento a ogni ciclo
  cassa.js            Cassa risparmi
  liquidita.js        liquidità totale
  patrimonio.js       patrimonio netto, conti, spostamenti
  kpi.js              tasso di risparmio e mesi coperti
  summary.js          riepilogo di fine ciclo
  suggest.js          spese frequenti e categorie più usate
  csv.js              esportazione CSV
  voice.js            importi detti a voce in italiano
  backup.js           promemoria settimanale del backup
  notifica.js         testo del promemoria serale (lo usa anche sw.js)
  banca.js            confronto con le uscite di Trade Republic
  assistant.js        contesto e storico per l'assistente AI, credito stimato
  assistant-ai.js     prompt, strumenti e risposte dell'assistente (Haiku 5.5 e Sonnet 5.5)
js/data/              livello dati
  schema.js           versione dello schema, chiavi, valori iniziali
  migrate.js          migrazioni e pulizia idempotente
  validate.js         controlli su importi digitati, record e backup
  persist.js          archivio sul dispositivo: IndexedDB + copia di riserva in localStorage
  store.js            unico accesso ai dati (storage e orologio iniettabili)
  ai-client.js        chiamate ad api.anthropic.com con la chiave di chi usa l'app
  assistant-access.js chiave, note e spesa stimata dell'assistente, solo sul telefono
  assistant-chats.js  chat dell'assistente, solo sul telefono
js/ui/                interfaccia
  home, movimenti, patrimonio, fisse (Piano), menu            le schermate
  kpi, liquidita, cassa, limits, categorie, salary, summary,
  forecast, backup, banca, reminder, assistant                schede e fogli
  forms, sheets, items, toast, tour, tour-steps               fogli di inserimento, righe, avvisi, guida
  native                                                      gesti da app iPhone e conferme
  charts, icons, theme, textsize, motion, pool, globe, badge  grafici, colori, testo, animazioni, sfondo, icona
  context, dom                                                stato condiviso e utilità
scripts/build-sw.mjs  aggiorna sw.js (npm run sw)
tests/                test con node:test, nessuna dipendenza; tests/e2e/ con Playwright
worker/               server facoltativo del promemoria serale (Cloudflare Worker), non fa parte dell'app
worker-banca/         server facoltativo per Trade Republic (Cloudflare Worker), non fa parte dell'app
```

Regole: la logica di calcolo vive solo in `js/core` ed è coperta da test; l'interfaccia legge i numeri da lì e non ricalcola nulla. I dati dell'app si salvano sempre tramite lo `Store`. Fuori dallo `Store` restano solo chiavi a parte: quelle dell'assistente (`js/data/assistant-*.js`) e il codice di accesso di Trade Republic (`ui/banca.js`, `apex2_banca_codice`).

**Test:** `npm test` (Node 22, nessun pacchetto da installare). GitHub Actions li esegue a ogni push e pull request con fuso `Europe/Rome` e `UTC`.

**Test end-to-end:** `npm ci && npx playwright install chromium && npm run e2e`. Aprono l'app vera su schermo da iPhone e da Android (`tests/e2e/`): primo avvio, passaggio dei dati a IndexedDB, spesa che resta dopo il riavvio, import di un backup vecchio, avvio senza IndexedDB, funzionamento offline. Playwright serve solo ai test: l'app resta senza dipendenze.

**Per cambiare la forma dei dati:** alzare `SCHEMA_VERSION` in `schema.js`, aggiungere un passo in `STEPS` di `migrate.js` e un test in `tests/data.test.js`.

## 6. ALTRI FILE DEL REPOSITORY

- `manifest.json`: configurazione PWA standalone, con le icone PNG e SVG di `icons/`.
- `sw.js`: Service worker con cache versionata di tutti i file e pulizia automatica delle vecchie cache.
- `.nojekyll`: File vuoto che impedisce a GitHub Pages di ignorare file di sistema.

## Modifiche a cicli chiusi (`core/closed.js`)
Movimenti e stipendi si possono inserire, modificare o eliminare anche con una data passata. Se toccano un ciclo già chiuso, le fotografie dei cicli (`cycleSnapshots`) si ricalcolano sui movimenti attuali mantenendo le regole di allora (quota delle spese fisse, accantonamento, risparmio mensile); il riporto (risparmi o debito) sui cicli successivi si aggiorna. Uno stipendio con data passata può dividere un ciclo chiuso in due: il nuovo ciclo eredita le regole di quello che lo conteneva. Prima di salvare, il foglio della spesa e il riquadro dello stipendio mostrano cosa cambia; dopo, l'avviso lo ripete (con Annulla per le spese).

## Backup e promemoria settimanale (`core/backup.js`, `ui/backup.js`, schema v14)
- "Salva backup in File" (Menu) e il promemoria in Oggi aprono il foglio di condivisione di iOS con il file JSON (`navigator.share` con `files`): da lì "Salva in File" lo mette in iCloud Drive o sul telefono. Dove la condivisione di file non c'è, il file si scarica.
- `settings.lastBackupDate` si aggiorna solo quando il file è stato consegnato (condivisione completata o download), non se il foglio viene chiuso. `exportJson()` non modifica più i dati; `markBackup()` registra la data.
- `settings.backupReminder` { enabled, snoozeUntil }: la scheda in Oggi compare se ci sono movimenti e l'ultimo backup è di 7 o più giorni fa (o mai fatto). "Più tardi" la rimanda a domani. Si spegne dal Menu.
- Limite della PWA: non può scrivere da sola in iCloud né salvare in background; serve sempre il tocco su "Salva in File".

## Accessibilità (verifica WCAG 2.1 AA)
- **Contrasto:** nel tema chiaro `--ink3` è a .62 di opacità e i colori di stato a `--ok #17693A`, `--warn #8A4C00`, `--over #B01E14`, così il testo secondario e di stato supera 4,5:1 anche sullo sfondo nudo. Nel tema scuro `--acc` è `#DC2E4E` (tinta di base) perché il testo bianco dei pulsanti rossi superi 4,5:1. Verificato con axe-core su tutte le schermate in entrambi i temi: nessuna violazione.
- **VoiceOver:** le righe dell'archivio cicli leggono mese, date, avanzo o disavanzo e spese; tolti ruoli ARIA non validi (`list` su `article`, `listitem` su `button`).
- **Testo grande (`ui/textsize.js`):** su iPhone `font: -apple-system-body` segue Impostazioni › Schermo e luminosità › Dimensioni testo; il fattore `--ts` (da 1 a 1,35) scala i testi dell'interfaccia fino a 24 px, le cifre grandi restano fisse. Con `html.big-text` le righe vanno a capo e i pulsanti affiancati si impilano. Si rilegge al ritorno nell'app.
- **Aree di tocco:** tutti i controlli almeno 44 × 44 pt di area di tocco (occhio, pulsanti dei fogli e chiudi foglio la allargano con uno pseudo-elemento).
