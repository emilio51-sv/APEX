# APEX

App di finanza personale per iPhone (PWA), completa e in uso con dati veri. Si modifica, non si riscrive.
Con l'utente si parla in italiano semplice; anche testi dell'app, commenti e commit sono in italiano.

- `SPEC.md`: le prossime modifiche approvate. Non fare altro senza chiedere.
- `PANORAMICA_APP.md`: com'è fatta l'app. Se non coincide con il codice, vale il codice: segnalalo.

## Fermati e chiedi prima di

- cambiare i calcoli (`js/core/`) o i risultati attesi dai test;
- cambiare i dati salvati: schema, migrazioni, chiavi, database;
- toccare qualcosa che riguarda Finanze;
- fare push, aprire una pull request, unire a `main`, pubblicare i worker o lanciare i workflow "Attiva…" (scrivono su `main`; quello del promemoria parte anche se `worker/.attiva` cambia su `main`).

Mai lavorare su `main`: sempre su un branch.

## Vincoli

- **Nessuna dipendenza** nell'app: HTML, CSS e moduli ES nativi, senza build, framework o CDN. Playwright serve solo ai test.
- **Funziona offline.** Usano la rete solo le parti facoltative: assistente AI, Trade Republic, promemoria.
- **Importi in centesimi interi.** Si leggono con `parseEuroToCents()` e si mostrano con `formatValuta()`.
- **Date locali `YYYY-MM-DD`** con le funzioni di `js/core/dates.js`; mai `toISOString()` per una data.
- **Dati sul telefono:** IndexedDB `apex2`, con copia di riserva in localStorage (`apex2_*`).
- **Finanze è un'altra app sullo stesso dominio.** Mai leggere, scrivere o cancellare le sue chiavi (`finanze_pwa_*`, `apex_assistente_*`), il suo database `apex` o le sue cache.
- Il repository è pubblico: niente chiavi, codici o dati personali.

## Struttura

- `js/core/`: calcoli puri. Niente DOM né archivio; la data arriva come argomento.
- `js/data/`: archivio, migrazioni, validazione. L'interfaccia salva i dati dell'app solo tramite lo `Store`.
- `js/ui/`: schermate. Mostrano i numeri di `core`, non li ricalcolano.
- `worker/`, `worker-banca/`: server facoltativi (promemoria e Trade Republic).

## Comandi

```sh
npm test                  # test di logica, senza installare nulla
npm run sw                # dopo ogni modifica a index.html, manifest.json, css, js, fonts o icons
npm ci && npm run e2e     # app vera in Chromium, formato iPhone e Android
python3 -m http.server    # per aprire l'app in locale
```

Prima di dire che un lavoro è finito: `npm test` ed e2e passano e `sw.js` è aggiornato.
Se l'aspetto può cambiare, controlla le schermate in tema chiaro e scuro.

## Se cambia la forma dei dati (solo dopo l'ok)

Alza `SCHEMA_VERSION` in `js/data/schema.js`, aggiungi un passo in `STEPS` di `js/data/migrate.js` e un test in `tests/data.test.js`. I backup vecchi devono continuare a importarsi.
