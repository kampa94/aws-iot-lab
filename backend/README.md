# nExpressed Backend

Servizio HTTP TypeScript/NestJS in sola lettura per consultare le telemetrie
nExpressed salvate nella tabella DynamoDB esistente `nexpressed-telemetry`.
Espone ultimo stato, finestra temporale e aggregazioni per bucket. Non scrive
su DynamoDB e non crea risorse AWS. Espone inoltre le rotte amministrative
`/onboard-list` sulla tabella Postgres `onboard_list`, che autorizza il
provisioning dei device IoT.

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
| `AWS_REGION` | `eu-west-1` | Regione dei client AWS; se assente vale `AWS_DEFAULT_REGION`. |
| `TELEMETRY_TABLE` | `nexpressed-telemetry` | Nome della tabella esistente. |
| `ADMIN_KEY` | _(assente)_ | Chiave amministrativa per le rotte `/onboard-list`, inviata nell'header `X-Admin-Key`. Senza questa variabile le rotte rispondono 503. |
| `ONBOARD_DB_SECRET_ARN` | _(assente)_ | ARN del secret Secrets Manager con le credenziali RDS in JSON (`username`, `password`, `host`, `port`, `dbname`). Senza questa variabile le rotte rispondono 503. |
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
I test coprono validazione, costruzione delle query, paginazione e aggregazioni,
più il modulo `onboard-list` (guard `X-Admin-Key`, mappature ed errori) con
Postgres e Secrets Manager mockati; non richiedono credenziali AWS né un
database.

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

### Onboard list

CRUD amministrativo sulla tabella Postgres `onboard_list`, che decide quali
device possono completare il provisioning IoT: un hook Lambda legge la stessa
tabella e, al termine del provisioning, porta la riga a `claimed`. Il reset
per un re-provisioning è `DELETE` seguito da un nuovo `POST`.

Prerequisiti:

- `terraform apply` dell'infrastruttura RDS e del secret Secrets Manager
  (`aws_secretsmanager_secret.onboard_db`); l'ARN del secret è nell'output
  `onboard_db_secret_arn`.
- Variabili `ADMIN_KEY` e `ONBOARD_DB_SECRET_ARN` nel `.env`, più la regione
  AWS. Senza una delle due le rotte rispondono 503 e il resto del servizio
  resta funzionante.

La tabella viene creata all'avvio con `CREATE TABLE IF NOT EXISTS`; se
Postgres non è raggiungibile il servizio parte comunque e le rotte
`/onboard-list` rispondono 503 con un messaggio esplicito. Le credenziali RDS
sono lette da Secrets Manager e tenute solo in memoria: nessuna password su
disco. Ogni richiesta richiede l'header `X-Admin-Key` uguale a `ADMIN_KEY`.

`deviceId` segue il formato ThingName di AWS IoT: da 1 a 128 caratteri tra
lettere, cifre, `:`, `_` e `-`.

Inserisce una riga con stato `pending`; 409 se il device è già presente:

```bash
curl -s -X POST http://localhost:3000/onboard-list \
  -H "Content-Type: application/json" \
  -H "X-Admin-Key: CHIAVE" \
  -d '{"deviceId":"device-001"}'
```

Risposta 201:

```json
{
  "deviceId": "device-001",
  "status": "pending",
  "createdAt": "2026-12-11T10:00:00.000Z",
  "claimedAt": null
}
```

Elenca le righe, dalla più recente:

```bash
curl -s http://localhost:3000/onboard-list -H "X-Admin-Key: CHIAVE"
```

```json
{
  "items": [
    {
      "deviceId": "device-001",
      "status": "claimed",
      "createdAt": "2026-12-11T10:00:00.000Z",
      "claimedAt": "2026-12-11T11:00:00.000Z"
    }
  ]
}
```

Rimuove una riga; 404 se il device non è in lista:

```bash
curl -s -X DELETE http://localhost:3000/onboard-list/device-001 \
  -H "X-Admin-Key: CHIAVE"
```

## Codici di risposta

| Codice | Condizione |
| --- | --- |
| 200 | Richiesta completata; per `/health` la sonda `DescribeTable` è riuscita. |
| 201 | `POST /onboard-list` ha creato la riga. |
| 204 | `DELETE /onboard-list/:deviceId` ha rimosso la riga. |
| 400 | `deviceId` vuoto, `from`/`to` mancanti o non ISO, `from > to`, `limit` non intero o minore di 1, `bucket` mancante o non intero positivo, `deviceId` di `/onboard-list` non conforme al formato ThingName. |
| 401 | Header `X-Admin-Key` mancante o errato sulle rotte `/onboard-list`. |
| 404 | Nessun record per `/devices/:deviceId/latest`, device assente in `DELETE /onboard-list/:deviceId`, oppure rotta inesistente. |
| 409 | `POST /onboard-list` con un `deviceId` già presente in tabella. |
| 422 | `limit` maggiore di 100. |
| 503 | Errore AWS durante `DescribeTable` o `Query`; errore Postgres o Secrets Manager sulle rotte `/onboard-list`; `ADMIN_KEY` o `ONBOARD_DB_SECRET_ARN` non configurati. |

Gli errori AWS e Postgres vengono registrati con nome e messaggio dell'errore,
senza stampare variabili d'ambiente o credenziali.
