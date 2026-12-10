# nExpressed Backend

Servizio HTTP TypeScript/NestJS in sola lettura per consultare le telemetrie
nExpressed salvate nella tabella DynamoDB esistente `nexpressed-telemetry`.
Espone ultimo stato, finestra temporale e aggregazioni per bucket. Non scrive
su DynamoDB e non crea risorse AWS.

## Requisiti

- Node.js `>= 22.12.0` e npm.
- Tabella DynamoDB `nexpressed-telemetry` nella regione `eu-west-1`, con chiavi
  `deviceId` (S) e `timestamp` (S).
- Identità AWS con permessi `dynamodb:Query` e `dynamodb:DescribeTable` sulla
  tabella. Le credenziali vengono risolte tramite la catena default dell'SDK AWS.
- Nessun database locale o servizio AWS emulato è necessario per i test unitari.

Il TTL della tabella conserva indicativamente 30 giorni di dati: il servizio non
assume la disponibilità di telemetrie più vecchie.

## Configurazione

```bash
cp .env.example .env
```

Il file `.env` è ignorato da Git e non deve essere committato.

| Variabile | Default | Descrizione |
| --- | --- | --- |
| `AWS_REGION` | `eu-west-1` | Regione del client DynamoDB. |
| `TELEMETRY_TABLE` | `nexpressed-telemetry` | Nome della tabella esistente. |
| `PORT` | `3000` | Porta di ascolto HTTP, da 1 a 65535. |

Se richiesto dall'ambiente, `.env` può anche contenere
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` e `AWS_SESSION_TOKEN`. Senza queste
variabili resta attiva la normale catena delle credenziali AWS. Regione, tabella
o porta non valide bloccano l'avvio con `ConfigurationError`.

## Installazione e avvio

```bash
npm install
npm run start:dev
```

`start:dev` compila TypeScript in modalità watch e riavvia Node a ogni build.
Per un avvio singolo dopo la build:

```bash
npm start
```

Per la sola compilazione:

```bash
npm run build
```

## Test

```bash
npm test
```

Il comando compila sorgenti e test, poi esegue `node:test` sui file in `dist`.
I test coprono validazione, costruzione delle query, paginazione e aggregazioni;
non richiedono credenziali AWS né un database.

## API

Tutti gli endpoint sono `GET` e restituiscono JSON. Nei due endpoint su finestra
temporale `from` e `to` sono obbligatori e devono essere date ISO 8601; sono
ammessi anche offset e valori date-only. Prima della query ogni data viene
normalizzata in UTC con millisecondi e suffisso `Z`. È richiesto `from <= to`.

### Health

Esegue `DescribeTable` come sonda di raggiungibilità della tabella.

```bash
curl -s http://localhost:3000/health
```

Risposta positiva:

```json
{ "status": "ok" }
```

### Ultimo record di un device

```bash
curl -s http://localhost:3000/devices/device-001/latest
```

Restituisce direttamente l'item DynamoDB raw più recente. Se il device non ha
record, restituisce 404.

### Telemetrie in una finestra temporale

```bash
curl -s "http://localhost:3000/devices/device-001/telemetry?from=2026-12-10T12:00:00Z&to=2026-12-10T12:10:00Z&limit=100"
```

I record sono ordinati dal più recente al meno recente. `limit` è opzionale e
vale 100 per default; ammette interi da 1 a 100. Il servizio segue
`LastEvaluatedKey` fino a raggiungere il limite o la fine dei risultati.

```json
{
  "items": [
    {
      "deviceId": "device-001",
      "timestamp": "2026-12-10T12:08:22.946Z",
      "event": "status",
      "state": "READY",
      "waterMl": 740
    }
  ]
}
```

### Aggregazioni in una finestra temporale

```bash
curl -s "http://localhost:3000/devices/device-001/telemetry/aggregate?from=2026-12-10T12:00:00Z&to=2026-12-10T12:10:00Z&bucket=60"
```

`bucket` è obbligatorio ed espresso in secondi come intero positivo. Il servizio
legge tutte le pagine della finestra, senza cap di record, e calcola in memoria
`avg`, `min` e `max` per `waterMl`, `coffeeG`, `temperatureC` ed
`espressosBrewed`. I valori numerici mancanti non entrano nelle statistiche; un
campo senza valori validi viene omesso dal bucket. I bucket senza record non
vengono creati e il risultato è ordinato per tempo crescente.

```json
{
  "buckets": [
    {
      "bucketStart": "2026-12-10T12:08:00.000Z",
      "count": 2,
      "waterMl": { "avg": 735, "min": 730, "max": 740 },
      "temperatureC": { "avg": 93, "min": 92, "max": 94 }
    }
  ]
}
```

## Codici di risposta

| Codice | Condizione |
| --- | --- |
| 200 | Richiesta completata; per `/health` la sonda `DescribeTable` è riuscita. |
| 400 | `deviceId` vuoto, `from`/`to` mancanti o non ISO, `from > to`, `limit` non intero o minore di 1, `bucket` mancante o non intero positivo. |
| 404 | Nessun record per `/devices/:deviceId/latest`, oppure rotta inesistente. |
| 422 | `limit` maggiore di 100. |
| 503 | Errore AWS durante `DescribeTable` o `Query`; la tabella non è raggiungibile o le credenziali non sono valide. |

Gli errori AWS vengono registrati con nome e messaggio dell'errore, senza
stampare variabili d'ambiente o credenziali.
