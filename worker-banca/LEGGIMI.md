# Controllo delle spese da Trade Republic: server banca

APEX non ha un server, ma per leggere il conto Trade Republic serve un ponte con **Enable Banking**
(open banking PSD2, gratuito per uso personale sui propri conti). Questo Cloudflare Worker (piano gratuito):

- conserva la **chiave privata di Enable Banking come secret**: non sta mai nell'app né nel repository;
- risponde solo all'app con il **codice di accesso** che scegli tu (dopo 10 codici sbagliati si blocca per un'ora);
- passa all'app solo **data, importo e segno** delle uscite degli ultimi 35 giorni, al massimo una lettura ogni 6 ore
  (Trade Republic ne concede circa 4 al giorno);
- conserva solo l'identificativo della sessione e l'ultima lettura.

In APEX la funzione è **spenta di base**: si accende da Menu › Trade Republic.

## Cosa arriva da Trade Republic

Oggi Trade Republic (in beta su Enable Banking) manda solo data, importo e segno: niente nome del negozio,
niente tipo di movimento. Per questo APEX non importa le spese da sola: **confronta** le uscite del conto con
quelle che hai registrato (stesso importo e stessa data) e in Oggi mostra "Da verificare" con quelle che mancano.
Il collegamento dura 90 giorni: una settimana prima della scadenza APEX ti chiede di rinnovarlo.

## Cosa finisce nei log

I log del server (Cloudflare › Workers › apex-banca › Logs, oppure `wrangler tail`) e quelli di GitHub Actions
possono essere letti da chi ti aiuta a controllare un errore. Per questo lì **non finiscono mai** importi, date dei
movimenti, descrizioni, IBAN, nomi, identificativi di conto o di sessione, token o il codice di accesso.
Per un errore resta una riga come `/movimenti Enable Banking 422 WRONG_TRANSACTIONS_PERIOD`: percorso, stato
e codice d'errore. Gli errori del programma perdono virgolette, cifre, email e parole lunghe tipo token.

I movimenti (solo data, importo e segno) stanno in chiaro in due posti soltanto, entrambi tuoi:
- nell'archivio KV del tuo account Cloudflare, come ultima lettura, cancellata da sola dopo 3 giorni senza letture
  nuove o subito con **Scollega**;
- sul telefono, dentro APEX (e nei backup che esporti tu). Prima di mandare uno screenshot tocca l'occhio accanto al
  saldo: sfoca tutti gli importi, anche quelli di "Da verificare".

## Attivarlo (una volta sola, anche da iPhone)

Ti servono: l'applicazione registrata su Enable Banking (Application ID già scritto in `wrangler.toml`),
il suo file `.pem` e un account Cloudflare gratuito.

1. **Cloudflare**: Profilo › API Tokens › Create Token › modello **Edit Cloudflare Workers** › Create. Copia il token
   e l'**Account ID** (Workers & Pages, colonna a destra). Se li hai già messi per il promemoria, salta questo passo.
2. **GitHub**, repository APEX › Settings › Secrets and variables › Actions › New repository secret:
   - `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` (passo 1);
   - `EB_PRIVATE_KEY`: apri il file `.pem` con un editor di testo e incolla **tutto**, righe `BEGIN` ed `END` comprese;
   - `BANCA_CODICE`: un codice inventato da te, almeno 12 caratteri senza spazi. Lo scriverai una volta nell'app.
3. Actions › **Attiva banca** › Run workflow. In un paio di minuti pubblica il server e salva su main il suo indirizzo
   in `js/config.js`.
4. Apri APEX › Menu › **Trade Republic** › accendi "Controlla le spese mancanti", scrivi il codice e tocca
   **Collega Trade Republic**. Autorizza dall'app Trade Republic.
   Se sul telefono compare "Authentication session has expired", tocca **Copia link** e apri il link dal computer:
   finisci sulla pagina di APEX, il collegamento è fatto e sul telefono basta tornare in APEX.

## Dal computer, con le chiavi in locale

Al posto dei secret di GitHub (passi 2 e 3) puoi tenere le chiavi solo sul tuo computer. Serve Node.js 22 o successivo.

1. Nella cartella del repository: `cp .env.example .env`.
2. Metti il file `.pem` nella stessa cartella e compila `.env`: token e Account ID di Cloudflare,
   nome del file `.pem`, codice di accesso. Git ignora sia `.env` sia i `.pem`.
3. `npm run banca` pubblica il server. Se cambia `js/config.js`, `sw.js` o `worker-banca/wrangler.toml`,
   fai commit di quei file: contengono solo valori pubblici.

GitHub non fa rileggere i secret già salvati: copia i valori dagli originali. Se non hai più il token di Cloudflare,
creane uno nuovo. Prima di togliere i secret da GitHub prova `npm run banca`: senza secret "Attiva banca" non parte più.
Tieni una copia del `.pem` e del codice in un gestore di password: `.env` esiste solo su quel computer.

## Cambiare o spegnere

Per cambiare codice o chiave: aggiorna `.env` e rilancia `npm run banca` (oppure aggiorna il secret e rilancia "Attiva banca").
Per spegnere tutto: Menu › Trade Republic › Scollega, poi spegni l'interruttore.
