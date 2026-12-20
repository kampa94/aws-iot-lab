# nExpressed Frontend

Single-page application in Vue 3, Vite e TypeScript per consultare le telemetrie e comandare i device nExpressed tramite il backend HTTP locale. Usa `vue-router` in modalità hash, non crea risorse AWS e non accede direttamente a DynamoDB.

## Requisiti

- Node.js >= 22.12.0.
- Backend nExpressed avviato su `http://localhost:3000`.
- Dipendenze installate con `npm install`.

## Avvio

Avviare prima il backend dalla directory `../backend`:

```sh
node --env-file-if-exists=.env dist/src/main.js
```

Se la directory `dist` del backend non esiste, eseguire prima `npm run build` in quella directory.

Avviare poi il frontend da questa directory:

```sh
npm install
npm run dev
```

Aprire `http://localhost:5173`. Vite inoltra le richieste `/api/*` al backend sulla porta 3000 rimuovendo il prefisso `/api`.

## Cosa mostra

- Stato del servizio tramite `GET /health`, con aggiornamento periodico sospeso quando la scheda è nascosta.
- Ultimo evento noto per il device selezionato.
- Aggregati di una finestra temporale, con barre della media, whiskers min/max e tabella dei bucket.
- Desired e reported state dello shadow, con invio dei comandi al device selezionato, incluso il one-shot `descale` (decalcificazione).
- Vista **Statistiche**: contatori di vita macchina e avvisi di manutenzione da `GET /devices/:id/maintenance`, più lo storico oltre il TTL DynamoDB da `GET /devices/:id/telemetry/archive` (Athena sull'archivio S3), con lo stesso grafico bucket della vista Dispositivo. Finestra iniziale di 7 giorni, bucket 1 ora/1 giorno/personalizzato.
- Riscatto di una macchina per gli utenti e gestione della onboard list per gli amministratori.
- Rilascio della macchina selezionata per i soli utenti, con conferma e aggiornamento della lista dispositivi; il controllo è nascosto agli amministratori.

La finestra iniziale degli aggregati copre le ultime 24 ore. Sono configurabili la durata del bucket in secondi e la metrica.

Ogni sezione mostra separatamente dati mancanti, errori HTTP del backend ed errori di rete. Lo stato del servizio può risultare non disponibile se il backend non raggiunge DynamoDB; la sezione storico risponde 503 se il backend non ha la tripla `TELEMETRY_ARCHIVE_*` configurata. I token di sessione restano solo in memoria; la navigazione all'area amministrativa è limitata al gruppo `admins`.

## Test e typecheck

```sh
npm test
npm run typecheck
```

`npm test` esegue gli unit test Vitest dei composable e del wrapper API. `npm run typecheck` verifica i tipi TypeScript e dei componenti Vue senza emettere file.

## Build e anteprima

```sh
npm run build
npm run preview
```

Il comando `build` esegue il typecheck TypeScript senza emissione e poi genera la build di produzione in `dist/`.
