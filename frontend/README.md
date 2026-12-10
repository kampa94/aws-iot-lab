# nExpressed Frontend

Pagina singola in Vite e TypeScript per consultare le telemetrie del device nExpressed tramite il backend HTTP locale. Non usa framework UI, non crea risorse AWS e non accede direttamente a DynamoDB.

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

- Stato del servizio tramite `GET /health`.
- Ultimo evento noto per il device selezionato.
- Record di una finestra temporale, con sparkline SVG della temperatura e tabella dei valori.
- Aggregati della stessa finestra, con barre della media, whiskers min/max e tabella dei bucket.

La finestra iniziale copre le ultime 24 ore. Il limite dei record è fissato a 100. Per gli aggregati sono configurabili la durata del bucket in secondi e la metrica.

Ogni sezione mostra separatamente dati mancanti, errori HTTP del backend ed errori di rete. Lo stato del servizio può risultare non disponibile se il backend non raggiunge DynamoDB.

## Build e anteprima

```sh
npm run build
npm run preview
```

Il comando `build` esegue il typecheck TypeScript senza emissione e poi genera la build di produzione in `dist/`.
