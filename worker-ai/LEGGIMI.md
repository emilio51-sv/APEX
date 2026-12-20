# Assistente AI: server dell'assistente

Finora l'assistente chiamava Anthropic **dal browser**, con la chiave API salvata sul telefono. Una chiave nel
browser si può leggere (strumenti del browser, backup del telefono, estensioni) e non va bene per un'app
pubblicata. Questo Cloudflare Worker (piano gratuito), **separato dal server banca**, fa da ponte:

- conserva la **chiave API di Anthropic come secret** (`ANTHROPIC_API_KEY`): non sta mai nell'app, nel
  repository, in `localStorage`, nei log o nelle risposte;
- risponde solo all'app (origine `ALLOWED_ORIGIN`) con il **codice di accesso** che scegli tu (`AI_CODICE`,
  diverso da quello della banca); dopo 10 codici sbagliati si blocca per un'ora;
- accetta solo richieste con la forma di APEX: Claude Haiku 5.5 e Claude Sonnet 5.5, i due strumenti
  `proponi_movimenti` e `consiglio_risparmi`, messaggi di solo testo, al massimo 4000 token di risposta;
- ripassa i dati del prompt dalla **whitelist dell'app** (`js/core/ai-privacy.js`): anche se un telefono
  mandasse i singoli movimenti, non arriverebbero ad Anthropic;
- applica **limiti di uso**: richieste al minuto, al giorno e una spesa stimata massima al mese
  (`AI_LIMITE_MINUTO`, `AI_LIMITE_GIORNO`, `AI_LIMITE_MESE_USD` in `wrangler.toml`, di base 10, 150 e 5 $);
- mantiene lo **streaming**: le risposte passano così come arrivano.

Nell'archivio KV del server ci sono solo i tentativi sbagliati e i contatori di uso: niente domande,
risposte o numeri dei conti. Nei log solo percorso, stato e tipo d'errore (es. `/v1/messages 429 apex_limite`).

## Attivarlo (una volta sola, anche da iPhone)

1. **Anthropic**: su [platform.claude.com](https://platform.claude.com) › **API Keys** › Create Key, chiamala
   "APEX server". In **Limits** metti un limite di spesa al mese: è la protezione più forte contro un uso
   anomalo, perché la applica Anthropic.
2. **Cloudflare**: se hai già attivato banca o promemoria, i secret `CLOUDFLARE_API_TOKEN` e
   `CLOUDFLARE_ACCOUNT_ID` ci sono già. Altrimenti segui il passo 1 di `worker-banca/LEGGIMI.md`.
3. **GitHub**, repository APEX › Settings › Secrets and variables › Actions › New repository secret:
   - `ANTHROPIC_API_KEY`: la chiave del passo 1 (inizia con `sk-ant-`);
   - `AI_CODICE`: un codice inventato da te, almeno 12 caratteri senza spazi, **diverso** da `BANCA_CODICE`.
4. Actions › **Attiva assistente** › Run workflow. In un paio di minuti pubblica il server e salva su main il
   suo indirizzo in `js/config.js` (`AI_SERVER_URL`).
5. Apri APEX › Menu › **Assistente AI**, scrivi il codice e tocca **Attiva**.

## Se usavi l'assistente con la tua chiave sul telefono

Alla prima apertura della nuova versione APEX **cancella la vecchia chiave dal telefono** (note su di te,
credito e chat restano) e l'assistente chiede il codice del server. Non c'è un ripiego che usi ancora la
chiave nel browser: finché il server non è attivo, l'assistente resta spento.

Dopo l'aggiornamento **revoca la vecchia chiave** su platform.claude.com › API Keys: una versione vecchia
dell'app ancora in cache su un altro dispositivo potrebbe continuare a usarla.

## Manutenzione

- Cambiare codice o chiave: aggiorna il secret e rilancia "Attiva assistente". Se perdi il telefono, cambia
  `AI_CODICE`.
- Cambiare i limiti: modifica `worker-ai/wrangler.toml` e rilancia "Attiva assistente".
- Se cambia la whitelist in `js/core/ai-privacy.js`, rilancia "Attiva assistente": il server usa la sua copia
  (un campo nuovo non ancora noto al server viene scartato, non passa).
- Spegnere: elimina il worker `apex-ai` da Cloudflare (Workers & Pages) e svuota `AI_SERVER_URL`.
