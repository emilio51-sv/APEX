# 📱 Finanze App — Panoramica Completa del Progetto

> **Documento di Handover Tecnico e di Prodotto**  
> **Repository GitHub:** `emilio51-sv/Finanze`  
> **Hosting Live:** `https://emilio51-sv.github.io/Finanze/`  
> **Target:** PWA iOS nativa per iPhone (Safari "Aggiungi alla schermata Home").

---

## 1. VISIONE E MODELLO FINANZIARIO

L'app risponde a UNA sola domanda quotidiana in meno di 2 secondi:  
**"Quanto posso spendere questo mese e oggi?"**

### Profilo Utente Attuale:
- **Ciclo stipendio:** Ogni ciclo decorre dalla data effettiva di un accredito alla vigilia del successivo. Data e importo si registrano per ogni stipendio; fino al prossimo accredito il termine del ciclo è stimato automaticamente a circa un mese. Se lo stipendio atteso (un mese dopo l'ultimo) non è ancora registrato, il ciclo finisce oggi e si allunga di un giorno alla volta, senza falso allarme su quota e ritmo; dopo 20 giorni di ritardo torna alla stima a un mese (`getPayrollCycle`, `getSalaryDue` in `core/cycle.js`).
- **Avanzo e debito:** Quando viene registrato il nuovo accredito, il ciclo precedente si chiude e il suo saldo viene salvato con uno snapshot immutabile: l'avanzo confluisce nei risparmi e il disavanzo viene riportato come debito. Modifiche successive a spese fisse, PAC o movimenti non alterano i cicli già chiusi.
- **Vitto e Alloggio:** Non presenti al momento (zero affitto/mutuo/spesa fissa casa).
- **Spese Fisse Ricorrenti:** Quota fissa Auto (250,00 €/mese con addebito il 15 del mese).
- **Risparmio / PAC:** Piano di Accumulo protetto (200,00 €/mese).
- **Spese Variabili tipiche:** Benzina/Carburante, Svago, Acquisti, Lavoro, Salute.

### Formula Maestra del Calcolo:
$$\text{Disponibile Ciclo} = (\text{Entrata Base} + \text{Entrate Extra}) - \text{Quota PAC per ciclo} - \text{Spese Fisse per ciclo} - \text{Spese Variabili Fatte} - \text{Debito riportato}$$

$$\text{Budget di Oggi} = \max\left(0, \frac{\text{Disponibile}}{\text{Giorni Rimanenti nel Ciclo (oggi incluso)}}\right)$$

$$\text{Spesa Attesa ad Oggi} = \frac{\text{Budget Variabile Pianificato}}{\text{Giorni Totali Ciclo}} \times \text{Giorni Trascorsi}$$
$$\text{Ritmo di Marcia} = \text{Spesa Attesa ad Oggi} - \text{Spese Variabili Effettive}$$

---

## 2. VINCOLI TECNICI NON NEGOZIABILI

1. **Zero dipendenze esterne:** Solo HTML5, CSS3 vanilla e JavaScript moderno (ES2020+). Nessun bundler (Webpack/Vite), nessun framework (React/Vue), nessuna CDN. L'app deve funzionare offline al 100%.
2. **Moduli ES nativi, senza build:** `index.html` contiene solo la struttura e lo script del tema; CSS in `css/app.css`, logica in `js/` caricata con `<script type="module">`. Per evitare file di versioni diverse mescolati in cache, il service worker scarica tutti i file insieme in una cache versionata (`CACHE` in `sw.js`, con `cache: "reload"`). `CACHE` e l'elenco `ASSETS` si generano con **`npm run sw`**: la versione è un'impronta del contenuto dei file, e un test fallisce se `sw.js` non è aggiornato. In locale l'app va aperta da un server (es. `python3 -m http.server`), non con doppio clic: i moduli non funzionano da `file://`.
3. **Data Storage sul Dispositivo:** copia principale in **IndexedDB** (database `apex`, archivio `kv`), copia di riserva sempre aggiornata in `localStorage` (`data/persist.js`). La chiave del documento resta `finanze_pwa_master_v3` (invariata per compatibilità), con versione dello schema nel campo `version` (attuale: **14**). Al primo avvio dopo l'aggiornamento i dati di `localStorage` vengono copiati in IndexedDB, riletti per verifica e conservati anche in una copia fissa `finanze_pwa_premigration_vidb`; `localStorage` non viene svuotato. Un contatore (`finanze_pwa_rev`) in entrambe le copie decide all'avvio quale è più recente. Se IndexedDB non si apre (o non risponde entro 8 secondi) l'app usa solo `localStorage`, come prima. Ogni caricamento e ogni import passano da `migrate()`: valori predefiniti, conversione dei formati vecchi, importi resi interi e record non validi spostati in `quarantine` invece di essere persi. Prima di una migrazione di versione la copia grezza resta in `finanze_pwa_premigration_v<n>`. Nessun backend, nessun server, nessun account. In localStorage c'è anche il contatore più alto mai salvato (`finanze_pwa_rev_max`): se un avvio senza IndexedDB trova la copia di riserva più vecchia, l'archivio si apre in sola lettura e un avviso chiede di riaprire l'app, così nessuna spesa va persa. Con IndexedDB le copie `premigration` stanno solo lì e quelle già al sicuro vengono tolte da localStorage.
4. **Precisione in Centesimi:** Tutti gli importi sono memorizzati come numeri interi (`amountCents`) per evitare errori di virgola mobile; la conversione in euro avviene solo in fase di rendering con `formatValuta()`, che produce sempre il formato `1.234,56 €` con separatore delle migliaia e segno meno tipografico (`−`). Gli importi digitati passano da `parseEuroToCents()`, che accetta `1.234,56`, `1234.56` e `25`.
5. **Date Locali Rigorose:** Date memorizzate sempre in formato `YYYY-MM-DD` calcolate con `getFullYear()`, `getMonth()` e `getDate()` locali (MAI usare `toISOString()` che restituisce UTC e sbaglia fuso orario attorno a mezzanotte).
6. **Ottimizzazioni iOS / Safari:**
   - Meta tag: `viewport-fit=cover`. Il pizzico per ingrandire è libero anche nei fogli (WCAG 1.4.4), il doppio tocco no; la dimensione del testo segue Impostazioni › Dimensioni testo.
   - Font-size input $\ge 16\text{px}$ per impedire lo zoom automatico di Safari.
   - `-webkit-tap-highlight-color: transparent`.
   - Supporto safe-area: `env(safe-area-inset-top)` e `env(safe-area-inset-bottom)`.
   - Tema applicato da uno script nel `<head>` prima del primo disegno, per evitare lampi di colore.

---

## 3. DESIGN SYSTEM (CAPSULA · iOS 27 VETRO LIQUIDO · v5)

- **Sfondo a mercurio:** `js/ui/pool.js` disegna in WebGL (nessuna dipendenza) un mercurio vivo che riflette uno studio fotografico, con un filo rosso d'accento la cui luce segue la quota rimasta e un'onda a ogni spesa registrata. Si ferma ad app nascosta e con "riduci movimento"; senza WebGL resta il colore di fondo.
- **Due temi:** chiaro (mercurio argento su `#D8D9DC`) e scuro (mercurio nero su `#060607`), scelti in Menu → Aspetto (`settings.theme`: `auto` · `light` · `dark`) e applicati con `data-theme` sull'elemento radice.
- **Materiale vetro (`.glass`):** trasparenza regolata da `--g`, `backdrop-filter: blur() saturate(1.9)`, filetto luminoso sui bordi. Con `prefers-reduced-transparency` diventa una superficie piena.
- **Rosso solo per le azioni:** la tinta colora tasto Registra, tab attiva e pulsanti; i link testuali (`.link-btn`, `.tile-link`, `.sv-link`, «Imposta») sono neutri con ›.
- **Token:** colori in `:root` e ridefiniti in `:root[data-theme="dark"]`. Accento `--acc` (Rubino `#DD2E43` di base) solo per azioni (tasto Registra, tab attiva); stati semantici separati `--ok`, `--warn`, `--over`, sempre con icona e parola.
- **Palette «Gioielli brillanti» e finitura metallizzata:** le tinte Classiche sono Rubino, Tormalina, Ametista, Zaffiro e Smeraldo (chiavi salvate invariate: `rosso`, `rosa`, `viola`, `blu`, `turchese`); le categorie usano toni gioiello con il bianco sopra ad almeno 4,5:1 e almeno 3:1 sul fondo scuro. Tasto +, pulsanti pieni, pallini delle tinte, trattino della tab attiva e icone delle categorie sono piastrine di metallo anodizzato nella loro tinta (sezione «FINITURA METALLIZZATA» in fondo ad `app.css`): banda scura al centro per il simbolo bianco, riflessi ai bordi.
- **Tipografia:** Manrope variabile (pesi 200–800) per testi e cifre; cifre tabulari in liste e tabelle, proporzionali nei totali grandi. I file sono in `fonts/` (licenza OFL) e nella cache offline; se non si caricano resta il font di sistema.
- **Barra in basso:** una capsula di vetro con 4 sezioni (`Oggi`, `Movimenti`, `Piano`, `Menu`) e il tasto `+` Registra al centro, in rilievo nella tinta. Un trattino nella tinta segna la sezione attiva; un filo di luce gira lento sul bordo della capsula e del `+` (fermo con «riduci movimento»). La voce Menu mostra la foto profilo o le iniziali.
- **Fogli:** flottanti e staccati dai bordi, angoli da 34 px, trascinabili verso il basso.

## 4. STRUTTURA DELLE SCHERMATE E FUNZIONALITÀ ATTIVE

### A. Scheda "Oggi" (Dashboard)
- **Barra in alto:** ricerca movimenti, `+`. L'occhio per nascondere gli importi (`settings.maskAmounts`) sta accanto a «Saldo del ciclo», sopra la cifra che nasconde.
- **Guida interattiva (`ui/tour.js`, passi in `ui/tour-steps.js`):** la voce "Guida dell’app" nel Menu apre una guida breve di cinque passi (`SHORT_STEPS`), la voce "Guida completa" il giro di tutte le schermate (`TOUR_STEPS`); entrambe accendono un riflettore su un elemento alla volta, passando per Oggi, Movimenti, Piano e Menu, con Avanti, Indietro ed Esci (Esc e frecce da tastiera; tocco fuori dal fumetto = avanti). I passi con bersaglio nascosto vengono saltati; un test verifica che ogni bersaglio esista in `index.html`. Sostituisce la card di primo avvio: finché non è registrato uno stipendio maggiore di zero l'icona della voce pulsa. Al primo avvio non esiste alcun accredito: il ciclo è stimato sul giorno fisso finché non si registra lo stipendio.
- **Hero "Saldo del ciclo" con la Clessidra:** in grande il saldo del ciclo (cifra animata, rossa solo se sotto zero); sotto, in secondo piano, quanto si può spendere oggi. Se una spesa supera la quota di oggi la riga mostra "Da domani, al giorno" con la nuova quota e "Quota di oggi superata di X" in tono neutro, senza negativo rosso. Stato (In linea · Attenzione sotto il 30% o quota di oggi superata · Sforato solo con saldo del ciclo negativo), e due barre a confronto: *Quota rimasta* (mercurio) e *Giornata rimasta* (dalle 6 a mezzanotte). Se la prima è più lunga il ritmo è tranquillo; sotto, quanto si può spendere ogni ora fino a mezzanotte. La quota è fissata a inizio giornata (`computeTodayQuota`): disponibile a inizio giornata diviso per i giorni rimasti, oggi incluso.
- **Verdetti e leggibilità (revisione v2):** la capsula in alto dice lo stato del **ciclo** ("Ciclo · In linea"); la riga sotto le barre è il verdetto di **oggi**, in arancio con icona quando la quota scende più in fretta della giornata (`hero.dataset.pace`). Dietro l'hero il mercurio si sfuma in un alone di vetro smerigliato senza bordi (`.hero::before`), così il testo resta leggibile in ogni fotogramma. Le barre di progresso sono nel colore dell'inchiostro (`--ink`): grafite in chiaro, chiare in scuro; i segni «previsto» e «limite» hanno un bordo nel colore opposto (`--ink-inv`).
- **Sotto il saldo (Home corta):** niente riquadri che ripetono gli stessi numeri. Il ritmo è una frase sotto la barra del budget («Hai speso 66 € meno del previsto» / «Hai speso X € più del previsto», con icona e colore); «Budget del ciclo ›» apre la composizione del ciclo; la stima a fine ciclo è il titolo dell'Andamento, con il link «Come è calcolata la stima». Poi categorie, I tuoi risparmi, ultimi movimenti.
- **Andamento del ciclo:** disponibile giorno per giorno, stima a fine ciclo con la sua forchetta (fascia, rossa se negativa) e ritmo previsto, esplorabile col dito.
- **«È arrivato lo stipendio?» (`ui/salary.js`):** dal giorno in cui lo stipendio è atteso e finché non è registrato, in cima a Oggi: «Sì, 1.750,00 €» lo registra con la data di oggi e l'importo dell'ultimo accredito (e apre il riepilogo del ciclo chiuso); «Altro importo» porta al Piano con i campi pronti; la X lo rimanda a domani.
- **Primo avvio:** finché non c'è uno stipendio, Oggi mostra solo «Iniziamo dallo stipendio» (importo e data). Il primo avvio non ha più spese fisse né PAC di esempio, quindi non parte sotto zero.
- **Spesa prevista a fine ciclo (`core/forecast.js`, `ui/forecast.js`):** non più un riquadro a sé: la stima con la forchetta è nel titolo dell'Andamento del ciclo e il foglio «Come è calcolata» mostra il conto. Il ritmo dei giorni che restano fonde quello del ciclo in corso con quello degli ultimi 3 cicli chiusi (senza storico: spendibile ÷ giorni), con peso giorni chiusi / (giorni chiusi + 7). Le spese una tantum (almeno sei giorni di spesa abituale e almeno 75 €) contano una volta sola. «Come è calcolata» apre un foglio con il conto passo per passo.
- **I tuoi risparmi** (`core/kpi.js`, `ui/kpi.js`, card larga dopo Spendibile): il totale messo da parte (risparmio tenuto + avanzi dei cicli chiusi) e due frasi in parole semplici. "Metti da parte il X% di quello che guadagni": (accantonato a inizio ciclo + saldo a fine ciclo) ÷ entrate, media degli ultimi 3 cicli chiusi; senza cicli chiusi, la parte già accantonata nel ciclo in corso. "Con i soldi sul conto vivi N mesi senza stipendio": soldi sul conto ÷ (spese fisse + media delle variabili degli ultimi 3 cicli), in arancio con icona sotto i 3 mesi.
- **Spesa giornaliera:** barre di tutto il ciclo contro la media prevista, con la quota di oggi tratteggiata.
- **Risparmi accantonati:** avanzi dei cicli chiusi.
- **Piani di accumulo:** quota mensile, accantonato e barra verso l'obiettivo (`targetCents`).
- **Limiti per categoria (facoltativi):** `categories[].limitCents` per ciclo, impostati nel Piano (chiusa, la lista mostra i limiti impostati e, fino a tre righe, le categorie con più spesa; «Tutte le 9 categorie» apre il resto). In Oggi la barra della categoria si misura sul limite, con stato a icona e parole (dall'80% "attenzione", oltre il 100% tratteggio rosso) e quanto resta. Dopo una spesa che attraversa l'80% o il limite, il toast lo dice.
- **Spese per categoria:** blocchi pieni larghi quanto la spesa (le prime tre, le altre in «Altre»), con testo bianco o scuro scelto per avere almeno 4,5:1 (`blockColors` in `ui/icons.js`); un limite vicino o superato compare sul blocco con icona e parola. «Dettagli e limiti» apre le righe con barre, percentuali e limiti. Toccare una categoria apre i suoi movimenti. Nascosta in Modalità Rapida.
- **Composizione Ciclo:** entrate, debito riportato, PAC, spese fisse ammortizzate, uscite variabili. Si apre toccando «Budget del ciclo».
- **Attività Recenti:** ultime 5 transazioni, ordinate per data (la più recente in alto) e, a parità di data, per ora di inserimento.

### A2. Riepilogo di fine ciclo
- Quando un ciclo si chiude, all'apertura successiva (entro 10 giorni) compare una volta il foglio "Com'è andato il ciclo": avanzo o disavanzo, entrate, spese variabili, media al giorno, le prime 5 categorie con la differenza rispetto al ciclo prima e un solo consiglio con numeri veri (`core/summary.js`). `settings.lastSummarySeen` ricorda l'ultimo mostrato. Per i cicli passati si riapre da Movimenti → "Riepilogo del ciclo".

### B. Scheda "Movimenti"
- **Selettore ciclo:** `‹ 27 nov – 26 dic ›`; le date al centro aprono l'elenco dei **Cicli passati** (avanzo o disavanzo, tocco = riepilogo). Il calcolo del mese di riferimento non salta il 29–31.
- **Spesa giornaliera:** una riga chiusa sopra la lista («in media X € al giorno»); aperta mostra le barre dell'intero ciclo contro la media prevista, totale uscite ed entrate extra.
- **Ricerca e filtri:** «Questo ciclo / Tutti i cicli», Tipo e Categoria stanno dietro il tasto filtri accanto alla ricerca (pallino nella tinta se un filtro è attivo); nella lista raggruppata le righe non ripetono la data del giorno; testo su nota, categoria e importo ("12,50" o "250"); tipo (uscite, entrate extra, fisse automatiche) e categoria, con numero di risultati e saldo.
- **Export CSV** dei movimenti filtrati (`core/csv.js`): separatore `;`, virgola decimale, date gg/mm/aaaa, BOM UTF-8, uscite negative, testi protetti dalle formule.
- **Ordine della scheda:** selettore del ciclo (chiamato con le date, es. "27 nov – 26 dic · stipendio di novembre"), ricerca e filtri, riepilogo del ciclo (cicli chiusi), riga della spesa giornaliera, lista. Il totale di ogni giorno separa uscite ed entrate; i titoli dei giorni sono capsule di vetro, leggibili sopra il mercurio.
- **Lista Raggruppata:** movimenti per giorno con subtotale. Tocco per modificare o eliminare (eliminazione annullabile).


### C. Scheda "Piano" (spese fisse e PAC)
- **Spiegazioni dietro una «i»:** accanto al titolo di Spese fisse, PAC e obiettivi, Limiti e Cassa; chiuse di base, così chi apre l'app ogni giorno vede solo i numeri.
- **Riepilogo:** entrate, debito, PAC, spese fisse e quanto resta per le spese di ogni giorno.
- **Spese fisse automatiche:** ogni spesa fissa ha la data del prossimo addebito (`startDate`, che fissa anche il mese per trimestrali e annuali) e l'opzione "Registra in automatico" (`autoPost`). Il giorno dell'addebito l'app crea da sola il movimento (`recurringId`, id `auto_<spesa>_<data>`), all'avvio o al ritorno in app; `postedThrough` ricorda fin dove è arrivata, così non registra mai a ritroso né ricrea un movimento eliminato. Questi movimenti **non** riducono la quota né il budget variabile: la loro quota mensile è già sottratta a inizio ciclo. In Oggi un riquadro avvisa degli addebiti di domani e di quelli registrati oggi. Con l'aggiornamento alla v6 le mensili esistenti diventano automatiche da quel giorno; trimestrali e annuali restano manuali finché non si indica la data.
- **Spese Fisse:** frequenza **mensile**, **trimestrale (/3)** e **annuale (/12)**; per le non mensili è mostrata la quota mensile. Totale mensile accantonato.
- **PAC & obiettivi di risparmio:** nome, quota a ciclo, già accantonati, obiettivo opzionale e data entro cui raggiungerlo (`deadline`). `core/goals.js` calcola quanto mettere da parte a ogni ciclo per arrivarci in tempo (il foglio propone "Usa questa quota") e, senza scadenza, quando ci arrivi con la quota attuale. Ogni obiettivo mostra lo stato con icona e parole: in linea, servono X in più, raggiunto, scadenza passata. Totale mensile protetto.
- **Risparmio mensile** (`settings.monthlySavingCents`, schema v12): una cifra fissa messa da parte a ogni stipendio, come le spese fisse, prima di calcolare lo spendibile. Si imposta in cima al Piano; la Home mostra il conto esplicito (entrate − fisse − risparmio − obiettivi = spendibile). Un obiettivo può prendere la quota dal risparmio (`goals[].fromSaving`) invece di aggiungersi; se gli obiettivi collegati chiedono di più, si accantona la cifra più alta. Il riepilogo di fine ciclo dice se il risparmio è stato rispettato (`savingCheck`: intero se il ciclo non chiude in rosso, altrimenti il disavanzo lo riduce). Cambiandolo si sceglie **Da subito** (vale per il ciclo in corso e la quota si ricalcola) o **Dal prossimo ciclo** (`settings.pendingSaving`, schema v13: entra in vigore quando inizia il ciclo successivo, dopo che quello in corso si è chiuso col valore vecchio); negli ultimi 7 giorni del ciclo la scelta predefinita è la seconda.

### C2. Foglio "Soldi sul conto" (`ui/kpi.js`, schema v17)
- Un solo campo, da scrivere una volta: quanto c'è sui conti (corrente e deposito). `settings.liquidity` = { cents, date }. Da lì l'app stima da sola il saldo aggiungendo, per ogni ciclo chiuso dopo quella data, risparmio mensile tenuto + avanzo (o togliendo il disavanzo); PAC e obiettivi non contano perché escono verso gli investimenti. Si corregge dallo stesso foglio. Il vecchio `netWorth` (v16) resta nei dati e la v17 prende da lì la liquidità più recente.

### C3. Cassa risparmi (`core/cassa.js`, `ui/cassa.js`, schema v19, v23)
- Dalla v23 non c'è più un fondo di emergenza a parte: tutti i soldi sul conto scritti a mano stanno nella **Cassa risparmi**, che fa anche da riserva per gli imprevisti. Con la migrazione il vecchio fondo è confluito nella Cassa (`liquidity.fundCents` ed `emergencyMonths` tolti, gli spostamenti col fondo diventano con la Cassa): il totale non cambia.
- A ogni ciclo chiuso i risparmi del ciclo (risparmio mensile tenuto + avanzo) entrano nella Cassa come "nuovi"; un ciclo in rosso toglie dalla Cassa.
- **Decidi** apre il foglio "Decidi i risparmi": quanto investire (esce dal conto), il resto resta liquido nella Cassa. Con l'assistente attivo, la scheda del consiglio ha **Applica alla Cassa risparmi**, che apre lo stesso foglio già compilato. Le voci del consiglio hanno un `tipo` (investimento, liquido).
- **Spesa dai risparmi** (es. vacanza): esce dalla Cassa e non tocca la quota di ogni giorno.
- I mesi coperti (quanti mesi di spese copre il conto) restano nella card Patrimonio in Oggi, con il riferimento generale di 3–6 mesi.

### C4. Liquidità totale (`core/liquidita.js`, `ui/liquidita.js`)
- Card del Patrimonio: i soldi sul conto in questo momento, stimati, divisi in tre righe; sotto la riga della Cassa, ultima, stanno le sue azioni e i suoi ultimi movimenti (`#sub-cassa`, disegnato da `ui/cassa.js`). **Da spendere questo mese**: il Saldo del ciclo di Oggi, cioè quanto si può ancora spendere davvero (mai più dei soldi del mese sul conto; sotto zero se si è speso oltre il previsto). **Cassa risparmi**. **Risparmio del mese**: ancora sul conto finché il ciclo non si chiude e passa nella Cassa (con l'eventuale rientro di un ciclo in rosso). Le spese fisse del mese, come obiettivi e PAC, si tolgono tutte a inizio ciclo, anche quelle non ancora addebitate, come nel Saldo del ciclo. Il debito riportato non si toglie due volte. Barra divisa per parte, righe con importo e percentuale. Al posto della vecchia riga «Stipendio non ancora speso» e della riga «Dopo le spese previste».
- PAC e obiettivi accantonati e soldi investiti dalla Cassa compaiono sotto, «Non contati nella liquidità». «Correggi» apre il foglio Soldi sul conto.
- In Oggi, nella card I tuoi risparmi, «Liquidità totale X ›» porta alla card.

### D. Menu (ultima voce della barra in basso)
- **Profilo:** foto (ritagliata a 256 px, mostrata a 80 px; nell'intestazione 56 px, 48 sugli schermi stretti), ciclo attuale.
- **Aspetto:** Automatico · Chiaro · Scuro.
- **Modalità Rapida.**
- **Numero sull'icona**: solo 1 quando arriva il promemoria serale (lo mette il service worker con la Badging API), tolto appena apri l'app. Niente euro sull'icona: senza unità e fermo all'ultima apertura sembrava un conteggio di notifiche. `settings.appBadge` resta nei dati ma non è più usato.
- **Promemoria serale:** notifica push all'ora scelta (18–23, di default 21) solo nei giorni senza registrazioni, oppure ogni sera con l'interruttore "Ogni sera". Serve il piccolo server in `worker/` (Cloudflare Worker, istruzioni in `worker/LEGGIMI.md`) e i valori in `js/config.js`; finché mancano, la voce risulta "da configurare". Il server conserva solo iscrizione push, ora, fuso e la data dell'ultima registrazione: nessun importo. `settings.reminder` = { enabled, hour, endpoint, always }. Server pubblicato da GitHub Actions ("Attiva promemoria"; rilanciato ripubblica solo il codice, senza cambiare chiavi) e controllabile con "Verifica promemoria". Il testo dice il ritmo del ciclo ("Sei in anticipo di 45 €" / "Sei 12 € sopra il previsto", sotto la spesa di oggi): lo calcola il service worker da un riepilogo che la home salva sul telefono (Cache API `riepilogo-notifica`, `core/notifica.js`), così il server continua a non vedere importi; senza riepilogo valido torna "Fine giornata". Toccando la notifica si apre subito il foglio della spesa (`./#registra`, o un messaggio del service worker se l'app è già aperta).
- **Parametri Ciclo:** data e importo di ogni accredito.
- **Dati & Salvataggio:** backup JSON, **ripristino da backup** (con validazione e conferma), **"Azzera tutti i dati"** che scarica prima un backup e chiede di scrivere AZZERA.

### D3. Controllo spese da Trade Republic (`core/banca.js`, `ui/banca.js`, `worker-banca/`, schema v20)
Facoltativo e **spento di base**: Menu › Trade Republic. Un Cloudflare Worker separato (`apex-banca`) tiene come secret la chiave di Enable Banking e il codice di accesso scelto dall'utente, e passa all'app solo data, importo e segno delle uscite (Trade Republic oggi non manda altro). La data è quella del pagamento; se la banca manda solo la contabilizzazione, un'uscita contabilizzata si data al giorno prima (le carte si contabilizzano il giorno dopo). All'apertura dell'app, al massimo ogni 6 ore, APEX confronta le uscite dalla data di attivazione con le spese registrate (registrata solo se c'è una spesa con lo stesso importo nella stessa data; una spesa copre una sola uscita; nessun importo escluso a priori) e in Oggi mostra "Da verificare": **Registra** apre il foglio già compilato con la data dell'uscita, **Ignora** la toglie. Collegamento di 90 giorni con avviso 7 giorni prima. Attivazione in `worker-banca/LEGGIMI.md` (workflow "Attiva banca").

### D2. Assistente AI (con la propria chiave)
- Facoltativo, per chi vuole: Menu → "Assistente AI" → **Attiva assistente AI**. Una mini guida in 4 passi spiega come creare una chiave API su platform.claude.com (account, credito in Billing e limite di spesa in Limits, API Keys → Create Key). La chiave viene controllata gratis (`GET /v1/models`) prima di salvarla. Ognuno paga il proprio uso; nessun server di APEX in mezzo.
- La chiave e le note "Cosa deve sapere di te" restano in `localStorage` alla chiave `apex_assistente_v2` (`data/assistant-access.js`), fuori dal documento dei dati e dai backup; nessuna modifica allo schema. "Disattiva e cancella chiave e chat" toglie tutto dal telefono. La vecchia chiave `apex_assistente_v1` (codice personale) viene rimossa.
- Il tasto con il globo di punti in alto a destra (`ui/globe.js`: gira piano di continuo, veloce mentre l'assistente risponde) compare solo quando l'assistente è attivo. La Guida dell'app è nel Menu ("Guida dell'app").
- Chiamate dirette dal browser a `api.anthropic.com` (`data/ai-client.js`, fetch senza SDK, intestazione `anthropic-dangerous-direct-browser-access`). Logica e prompt in `core/assistant-ai.js` (puro, testato): Claude Haiku 5.5 per spese e domande, con strumenti `proponi_movimenti` e `consiglio_risparmi`; quando serve un consiglio sui risparmi risponde Claude Sonnet 5.5 con output JSON strutturato.
- Risposte fluide: le risposte di testo arrivano in streaming (`messages.stream` in `data/ai-client.js`, eventi SSE) e compaiono a ritmo costante; prima del primo pezzo ci sono i puntini "sto scrivendo". Schede delle spese e consigli entrano con una dissolvenza. Con "riduci movimento" il testo compare subito, senza animazioni.
- Foglio "Assistente" (`ui/assistant.js`): spese scritte o dettate diventano schede da confermare (toccare una scheda la apre nel foglio del + già compilata), domande sui propri dati, consigli su come dividere i risparmi con barra e voci in euro e avvertenza fissa "indicazioni generali, non consulenza personalizzata".
- Il contesto inviato lo prepara `core/assistant.js` (puro, testato): numeri del ciclo, spese fisse, obiettivi (con quanto c'è già dentro), soldi sul conto, spesa mensile tipo divisa in fisse e variabili, gli ultimi 6 cicli chiusi col nome del mese dello stipendio ("ottobre 2026" = ciclo aperto dallo stipendio di ottobre) e quanto si è risparmiato (risparmio mensile + avanzo), totali per categoria degli ultimi 3, movimenti del ciclo in corso e dei due precedenti. Le regole di APEX sono spiegate in entrambi i prompt (`APEX_RULES` in `core/assistant-ai.js`).
- Transizioni dell'assistente: stessa curva senza rimbalzo per fogli, elenco chat, cambio chat ed eliminazione; con "riduci movimento" niente animazioni. Con un foglio aperto la pagina sotto non scorre (overflow nascosto e tocchi bloccati fuori dalle zone che scorrono).
- Più chat: salvate solo sul telefono (`data/assistant-chats.js`, chiave `apex_assistente_chat_v1`, al massimo 30), elenco con il tasto ☰ del foglio, nuova chat con ✎, eliminazione annullabile. Una chat riaperta ricorda le spese già registrate.
- Tastiera di iOS: con la tastiera aperta il foglio si adatta all'area visibile (`visualViewport`). Il foglio è pieno, senza sfocatura, per aprirsi senza scatti sopra il mercurio animato.
- Nel Menu, con l'assistente attivo, c'è una riga sola («Credito 9,88 $ · 24.692 domande ›») che apre il foglio Assistente AI (`#modal-ai-settings`) con spesa del mese, credito, Quanto costa e chiave. Costi sotto il centesimo scritti «meno di 0,01 $» (`formatCost`).
- Quanto costa (foglio Assistente AI): costo medio di una domanda o spesa (Haiku 5.5) e di un consiglio (Haiku 5.5 + Sonnet 5.5), misurato su questo telefono (`apex_assistente_costi_v1`) o stimato finché non ci sono risposte, e quante ne stanno nel credito rimasto.
- Credito (foglio Assistente AI, solo con l'assistente attivo): l'app stima il costo di ogni risposta dai token (`usage`) e lo somma per giorno sul telefono (`apex_assistente_spesa_v1`); mostra la spesa del mese e il residuo stimato rispetto al credito caricato scritto a mano. Il saldo esatto resta su platform.claude.com, alla voce Billing.

### E. Foglio di Inserimento (Tasto +)
- Uscita / Entrata extra (il titolo del foglio segue la scelta). Un'entrata extra si mostra in verde con il segno +, non ha categoria (le categorie spariscono dal foglio) e non pesa su spese per categoria, limiti e CSV; le entrate salvate prima con una categoria la perdono al caricamento (`checkTransaction`).
- Importo grande digitato dal tastierino (o dalla tastiera fisica), con anteprima immediata: quanto resta della quota di oggi dopo questa spesa, con il tratteggio anche nella clessidra dell'hero.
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
css/app.css           token Liquid Glass v4, materiale vetro, componenti
js/app.js             avvio: crea lo Store, collega le schermate, navigazione, service worker
js/core/              calcolo PURO: nessun DOM, nessuno storage, la data è sempre un argomento
  money.js            formatValuta, parseEuroToCents, limiti sugli importi
  dates.js            date locali YYYY-MM-DD
  cycle.js            cicli di stipendio e giorni del ciclo
  budget.js           disponibile, budget di oggi, ritmo, chiusura cicli, debito, proiezioni, liste
  voice.js            importi detti a voce in italiano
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
js/ui/                una schermata per modulo: home, movimenti, fisse, menu, forms (fogli), sheets, theme, toast;
                      charts (grafici del ciclo), pool (sfondo a mercurio)
tests/                test con node:test, nessuna dipendenza
worker/               server facoltativo del promemoria serale (Cloudflare Worker), non fa parte dell'app
```

Regole: la logica di calcolo vive solo in `js/core` ed è coperta da test; l'interfaccia legge i numeri da lì e non ricalcola nulla. Nessun modulo di `js/ui` scrive in `localStorage` o IndexedDB direttamente: passa sempre dallo `Store`.

**Test:** `npm test` (Node 22, nessun pacchetto da installare). GitHub Actions li esegue a ogni push e pull request con fuso `Europe/Rome` e `UTC`.

**Test end-to-end:** `npm ci && npx playwright install chromium && npm run e2e`. Aprono l'app vera su schermo da iPhone e da Android (`tests/e2e/`): primo avvio, passaggio dei dati a IndexedDB, spesa che resta dopo il riavvio, import di un backup vecchio, avvio senza IndexedDB, funzionamento offline. Playwright serve solo ai test: l'app resta senza dipendenze.

**Per cambiare la forma dei dati:** alzare `SCHEMA_VERSION` in `schema.js`, aggiungere un passo in `STEPS` di `migrate.js` e un test in `tests/data.test.js`.

## 6. ALTRI FILE DEL REPOSITORY

- `manifest.json`: Configurazione PWA standalone con icone SVG Data-URI.
- `sw.js`: Service worker con cache versionata di tutti i file e pulizia automatica delle vecchie cache.
- `.nojekyll`: File vuoto che impedisce a GitHub Pages di ignorare file di sistema.

## Navigazione (schema v22: Patrimonio, categorie, Staccato, Bicolore)
- **Barra "Staccato"**: capsula con Oggi, Movimenti, Patrimonio, Piano; il + è un tasto tondo a parte, sulla destra. Il **Menu** si apre dalla foto profilo in alto (un secondo tocco torna a Oggi).
- **Oggi**: in grande quanto puoi spendere oggi, sotto il saldo del ciclo e la barra del budget (con "Budget del ciclo" si apre la composizione). Poi prossimi addebiti, ciambella delle spese per categoria (finitura gioielli, legenda con quota e importo, avvisi dei limiti con icona e parole, tocco → Movimenti filtrati), ultimi 3 movimenti con "Tutti", card Patrimonio (netto, barra per classe, mesi coperti). Il grafico "Andamento del ciclo" non c'è più: la stima resta nel Piano.
- **Movimenti**: invariata.
- **Patrimonio** (`ui/patrimonio.js`, `core/patrimonio.js`): patrimonio netto, barra per classe (Conti e liquidità, Obiettivi, Investimenti, Altro, Debiti), classi apribili con le voci. "Sposta soldi" tra Cassa e obiettivi, anche verso un fondo nuovo (es. vacanza), annullabile (`savingsMoves` con `kind: "sposta"`). "Aggiungi conto" per conto titoli, crypto, buoni, crediti, carte e prestiti scritti a mano (`accounts`). Sotto, le card di sempre spostate dal Piano: Liquidità totale e Cassa risparmi. Gli investimenti valgono il versato o il valore scritto: niente prezzi di mercato.
- **Piano**: riepilogo, "Dove va il risparmio" (quote degli obiettivi, risparmio mensile e avanzo previsto, con la classe del Patrimonio in cui finiscono), stipendio e ciclo, spese fisse, PAC e obiettivi (ora con tipo Obiettivo o Investimento), limiti per categoria.
- **Menu**: aspetto (tema, tinta, colori Bicolore o Classici), modalità rapida, **Categorie** (crea, rinomina, icona, colore, nascondi, elimina spostando i movimenti), promemoria, Trade Republic, assistente, guida, backup.
- **Colori** (`ui/icons.js`): Bicolore = dodici toni dalla tinta e dal suo complementare (+180°), scuriti finché il simbolo bianco resta ad almeno 3:1; Classici = i toni gioiello di sempre. Icone, ciambella e barre usano gli stessi toni.

## Modifiche a cicli chiusi (`core/closed.js`)
Movimenti e stipendi si possono inserire, modificare o eliminare anche con una data passata. Se toccano un ciclo già chiuso, le fotografie dei cicli (`cycleSnapshots`) si ricalcolano sui movimenti attuali mantenendo le regole di allora (quota delle spese fisse, accantonamento, risparmio mensile); il riporto (risparmi o debito) sui cicli successivi si aggiorna. Uno stipendio con data passata può dividere un ciclo chiuso in due: il nuovo ciclo eredita le regole di quello che lo conteneva. Prima di salvare, il foglio della spesa e il riquadro dello stipendio mostrano cosa cambia; dopo, l'avviso lo ripete (con Annulla per le spese).

## Backup e promemoria settimanale (`core/backup.js`, `ui/backup.js`, schema v14)
- "Salva backup in File" (Menu) e il promemoria in Oggi aprono il foglio di condivisione di iOS con il file JSON (`navigator.share` con `files`): da lì "Salva in File" lo mette in iCloud Drive o sul telefono. Dove la condivisione di file non c'è, il file si scarica.
- `settings.lastBackupDate` si aggiorna solo quando il file è stato consegnato (condivisione completata o download), non se il foglio viene chiuso. `exportJson()` non modifica più i dati; `markBackup()` registra la data.
- `settings.backupReminder` { enabled, snoozeUntil }: la scheda in Oggi compare se ci sono movimenti e l'ultimo backup è di 7 o più giorni fa (o mai fatto). "Più tardi" la rimanda a domani. Si spegne dal Menu.
- Limite della PWA: non può scrivere da sola in iCloud né salvare in background; serve sempre il tocco su "Salva in File".

## Accessibilità (verifica WCAG 2.1 AA)
- **Contrasto:** nel tema chiaro `--ink3` passa a .62 di opacità e i colori di stato a `--ok #17693A`, `--warn #8A4C00`, `--over #B01E14`, così il testo secondario e di stato supera 4,5:1 anche sullo sfondo nudo. Nel tema scuro `--acc` diventa `#E0261C` perché il testo bianco dei pulsanti rossi superi 4,5:1. Verificato con axe-core su tutte le schermate in entrambi i temi: nessuna violazione.
- **VoiceOver:** le righe dell'archivio cicli leggono mese, date, avanzo o disavanzo e spese; tolti ruoli ARIA non validi (`list` su `article`, `listitem` su `button`).
- **Testo grande (`ui/textsize.js`):** su iPhone `font: -apple-system-body` segue Impostazioni › Schermo e luminosità › Dimensioni testo; il fattore `--ts` (da 1 a 1,35) scala i testi dell'interfaccia fino a 24 px, le cifre grandi restano fisse. Con `html.big-text` le righe vanno a capo e i pulsanti affiancati si impilano. Si rilegge al ritorno nell'app.
- **Aree di tocco:** tutti i controlli almeno 44 × 44 pt di area di tocco (occhio, pulsanti dei fogli e chiudi foglio la allargano con uno pseudo-elemento).
