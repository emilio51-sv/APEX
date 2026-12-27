# SPEC: prossime modifiche di APEX

APEX è già completa e in uso. Questo documento descrive solo le prossime modifiche, non l'app intera.
L'app com'è oggi è descritta in `PANORAMICA_APP.md`; le regole di lavoro sono in `CLAUDE.md`.

**Stato:** approvata.

## Aspetto «Respira» (approvato e fatto)

Oggi in due scene (la cifra, poi le schede), aperture grandi nelle altre pagine, schede uniformi, nuovo sfondo.
Calcoli e dati salvati non cambiano. Il design precedente è nel ramo `backup/design-prima-di-respira`.
Dove i pezzi qui sotto descrivono l'aspetto di Oggi, vale questa sezione.

## Obiettivo

Nessuna funzione nuova. Si allinea la documentazione al codice e si toglie il codice che non serve più.
Chi usa l'app non deve notare differenze, tranne una parola corretta nella guida.

## Da non toccare

- I calcoli: `js/core/` non si modifica.
- I dati salvati sul telefono: schema (v24), migrazioni, chiavi `apex2_*`, database `apex2`.
- L'app Finanze e i suoi dati.

Se un lavoro richiede di cambiare una di queste cose, ci si ferma e si chiede.

## Pezzo 1: panoramica aggiornata e pulizia

### 1A. Aggiornare `PANORAMICA_APP.md`

Dove panoramica e codice non coincidono, vale il codice. Punti già trovati:

| Punto | Oggi c'è scritto | Da scrivere |
|---|---|---|
| Nome, repository, indirizzo | Finanze | APEX; Finanze è un'app separata sullo stesso dominio |
| Versione dello schema | 14 | 24 |
| Archivio | `finanze_pwa_*`, database `apex` | `apex2_*`, database `apex2` |
| Chiavi dell'assistente | `apex_assistente_*` | `apex2_assistente_*` |
| Cicli chiusi | immutabili | si ricalcolano se cambia un movimento o uno stipendio passato |
| Fine del ciclo | circa un mese dopo lo stipendio | giorno scelto, di base il 27 |
| Barra in basso | Menu tra le sezioni, `+` al centro | Oggi, Movimenti, Patrimonio, Piano; `+` a destra; Menu dalla foto |
| Oggi | clessidra a due barre, spesa oraria, Andamento, 5 movimenti | saldo del ciclo in grande, quota di oggi sotto, una barra, 3 movimenti |
| Colori delle categorie | Bicolore: tinta e complementare | Tonali: dodici toni della sola tinta (valore salvato: `bicolore`) |
| Trade Republic | l'app controlla ogni 6 ore | l'app chiede al massimo ogni ora, il server legge la banca al massimo ogni 6 |
| Rosso nel tema scuro | `#E0261C` | `#DC2E4E` |
| Elenco dei file | incompleto | tutti i moduli attuali |

Durante l'aggiornamento si ricontrolla anche il resto. Le parti ripetute o in contraddizione diventano una sola.

**Fatto quando:** ogni voce della tabella è corretta e ogni file, chiave e schermata citati esistono nel codice.

### 1B. Togliere il codice inutilizzato

| File | Cosa si toglie |
|---|---|
| `js/ui/charts.js` | `drawBalance`, il vecchio grafico Andamento, con ciò che serve solo a lui |
| `js/ui/icons.js` | `STATE_BADGES`, `STATE_LABELS` |
| `js/ui/fisse.js` | `CLOCK` |
| `assistant.js`, `forms.js`, `kpi.js`, `limits.js`, `menu.js` in `js/ui/` | un import mai usato in ciascuno |
| `css/app.css` | stili di elementi che non esistono più: vecchio grafico, vecchie righe delle categorie (`.cr*`, `.cat-stack`), fondo di emergenza (`.ef-*`), vecchi tasti del Piano (`.plan-seg`), lente della barra (`.lens`) e simili |

In più, in `js/ui/tour-steps.js` la guida dice «Tonali» invece di «Bicolore», come il Menu.

Regole:

- Prima di togliere qualcosa si ricontrolla che non sia usato in `index.html`, `js/` e `tests/`.
- Uno stile si toglie solo se il nome non compare da nessuna parte, nemmeno nelle classi create dal JavaScript. Nel dubbio resta.
- Se uno stile è condiviso con elementi vivi, si toglie solo il selettore inutilizzato.
- Alla fine si esegue `npm run sw`.

**Fatto quando:**

- passano tutti i test: 330 di logica e 26 end-to-end, senza modificarli;
- nessun file in `js/core/`, `js/data/` e `tests/` è cambiato;
- le schermate Oggi, Movimenti, Patrimonio, Piano e Menu, in tema chiaro e scuro e con gli stessi dati di prova, sono uguali prima e dopo.

## Pezzo 2: gesti da app iPhone

Approvato dall'utente dopo l'anteprima. Aspetto e vetro restano uguali; calcoli e dati salvati non cambiano.

1. **Schede:** ognuna ritrova la sua posizione; un secondo tocco torna in cima.
2. **Pressione lunga:** il testo dell'interfaccia non si seleziona, tranne nei campi e nelle risposte dell'assistente.
3. **Tocco:** righe, categorie, selettori e X rispondono subito.
4. **Fogli:** seguono il dito anche dal contenuto, contano la velocità e si adattano alla tastiera.
5. **Eliminare e confermare:** movimenti da scorrere a sinistra, con Annulla; conferme nello stile dell'app. L'azzeramento scarica la copia e poi chiede di scrivere AZZERA.

**Da provare su un iPhone vero:** tastiera nei fogli e vibrazione degli interruttori.

## Che cosa resta fuori

- **Promemoria serale:** resta da configurare, come oggi (`PUSH_SERVER_URL` e `VAPID_PUBLIC_KEY` vuoti).
- **Funzioni di calcolo che l'app non usa:** `spentPercent`, `paceStatus`, `recentDailyTotals`, `categoryBudgets`, `getOffsetDate`, `EMERGENCY_TARGETS`, `monthlyGrowthCents`, `monthsToTarget`, `plannedChargesCents`. Tolta `drawBalance`, anche `cycleStartAvailable`. Stanno in `js/core/` e quasi tutte hanno test: non si toccano.
- **`CAT_COLORS`** in `js/ui/icons.js`: l'app non lo usa, ma un test sì.
- **Campi vecchi nei dati** (`netWorth`, `appBadge`): servono a leggere i backup.
- Qualsiasi funzione nuova o altro cambiamento visibile.

## Pubblicazione

Si lavora su `claude/prossime-modifiche`. 1A e 1B sono due commit separati. Il push di questo solo branch è approvato; pull request e unione a `main` le decide l'utente.
Il pezzo 1B cambia la versione della cache: una volta pubblicato, l'app sul telefono scarica di nuovo i suoi file. I dati salvati non vengono toccati.
