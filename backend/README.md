# nExpressed Backend

Servizio HTTP TypeScript/NestJS per consultare le telemetrie nExpressed
salvate nella tabella DynamoDB esistente `nexpressed-telemetry`. Espone
ultimo stato, finestra temporale e aggregazioni per bucket. Non scrive
su DynamoDB e non crea risorse AWS. Espone inoltre le rotte amministrative
`/onboard-list` sulla tabella Postgres `onboard_list`, che autorizza il
provisioning dei device IoT, e il proxy di autenticazione Cognito
`/auth/*` con validazione JWT lato backend.

## Requisiti

- Node.js `>= 22.12.0` e npm.
- Tabella DynamoDB `nexpressed-telemetry` nella regione `eu-west-1`, con chiavi
  `deviceId` (S) e `timestamp` (S).
- Cognito User Pool con i gruppi `admins` e `users` e un app client con il
  flow `USER_PASSWORD_AUTH` abilitato. L'utente admin seed nasce
  `FORCE_CHANGE_PASSWORD`.
- Identità AWS con permessi `dynamodb:Query` e `dynamodb:DescribeTable` sulla
  tabella, `cognito-idp:InitiateAuth`, `cognito-idp:SignUp`,
  `cognito-idp:AdminConfirmSignUp`, `cognito-idp:AdminAddUserToGroup` e
  `cognito-idp:AdminGetUser` sul pool, più `iot:ListThings` per `GET /devices`,
  `iot-data:GetThingShadow`/`UpdateThingShadow` per lo shadow e
  `secretsmanager:GetSecretValue` sul secret onboard. Le credenziali vengono
  risolte tramite la catena default dell'SDK AWS.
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
| `COGNITO_USER_POOL_ID` | _(obbligatoria)_ | User pool che firma i JWT. Obbligatoria: l'avvio fallisce senza. |
| `COGNITO_CLIENT_ID` | _(obbligatoria)_ | App client usato per login e registrazione. Obbligatoria: l'avvio fallisce senza. |
| `ONBOARD_DB_SECRET_ARN` | _(assente)_ | ARN del secret Secrets Manager con le credenziali RDS in JSON (`username`, `password`, `host`, `port`, `dbname`). Senza questa variabile le rotte onboard/release e le verifiche ownership rispondono 503. |
| `IOT_DATA_ENDPOINT` | _(assente)_ | Endpoint data plane IoT per lo shadow; senza questa variabile le rotte shadow e il rilascio di righe `claimed` rispondono 503. |
| `TELEMETRY_ARCHIVE_DATABASE` | _(assente)_ | Database Glue dell'archivio telemetrie per Athena. La tripla con le due variabili seguenti è tutto-o-niente: parziale blocca l'avvio, assente disabilita le rotte archive (503). |
| `TELEMETRY_ARCHIVE_TABLE` | _(assente)_ | Tabella Glue dell'archivio (`telemetry`). |
| `TELEMETRY_ARCHIVE_BUCKET` | _(assente)_ | Bucket S3 dell'archivio: Athena vi scrive i risultati sotto `athena-results/`. |
| `PORT` | `3000` | Porta di ascolto HTTP, da 1 a 65535. |

La tripla dell'archivio si valorizza dagli output Terraform
(`telemetry_archive_bucket`, `telemetry_archive_glue_table`). Le credenziali
AWS del processo devono permettere `athena:StartQueryExecution`,
`athena:GetQueryExecution`, `athena:GetQueryResults`, `glue:GetTable` e
`s3:PutObject` sul bucket archivio.

Se richiesto dall'ambiente, `.env` può anche contenere
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` e `AWS_SESSION_TOKEN`. Senza queste
variabili resta attiva la normale catena delle credenziali AWS. Regione, tabella,
porta o le variabili Cognito non valide bloccano l'avvio con `ConfigurationError`.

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
il proxy Cognito (client fake), i guard JWT e ruoli (verifier fake), il filtro
ownership (store fake), più i moduli onboard-list, ownership e release con
Postgres, Secrets Manager e shadow client mockati; non richiedono credenziali
AWS né un database.

## Autenticazione

Non esiste più una chiave statica: tutte le rotte tranne `/health`,
`/health/details` e `/auth/*` richiedono un JWT Cognito nell'header
`Authorization: Bearer <idToken>`.
Il token è l'**id token** restituito dal login. Il backend lo verifica con
`aws-jwt-verify` (firma JWKS, issuer e clientId del pool) e attacca alla
richiesta `user = {sub, email, groups}`, dove `groups` viene dal claim
`cognito:groups`. Token mancante o invalido → 401; se la configurazione Cognito
manca a runtime → 503 (configurazione assente all'avvio).

### Login e challenge

```bash
curl -s -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"TEMPORANEA"}'
```

Risposta 200 per credenziali valide:

```json
{
  "user": { "email": "admin@example.com", "groups": ["admins"] },
  "tokens": { "idToken": "…", "accessToken": "…", "refreshToken": "…" }
}
```

L'admin seed nasce `FORCE_CHANGE_PASSWORD`: al primo login Cognito risponde con
il challenge `NEW_PASSWORD_REQUIRED` e il proxy risponde 200 con

```json
{ "challenge": "NEW_PASSWORD_REQUIRED", "email": "admin@example.com", "session": "…" }
```

Il cambio password completa il challenge:

```bash
curl -s -X POST http://localhost:3000/auth/new-password \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","session":"…","newPassword":"NuovaPass123!"}'
```

La risposta ha la stessa shape del login riuscito. Credenziali errate → 401 con
messaggio generico; password fuori policy → 400 con il motivo Cognito.

### Registrazione self-service

```bash
curl -s -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"owner@example.com","password":"NuovaPass123!"}'
```

Risposta 201 `{"email":"owner@example.com"}`. Il flow è SignUp → conferma
automatica (`AdminConfirmSignUp`) → aggiunta al gruppo `users`.

> Nota sandbox: la registrazione usa l'auto-conferma con
> `AdminConfirmSignUp` per non dipendere da SES (senza un'identità email
> verificata Cognito non invia il codice). In produzione la conferma avviene
> via codice ricevuto per email, non automaticamente.

Email già registrata → 409.

### Refresh

```bash
curl -s -X POST http://localhost:3000/auth/refresh \
  -H "Content-Type: application/json" \
  -d '{"refreshToken":"…"}'
```

Risposta 200 con la stessa shape del login riuscito. Il refresh token non
ruota: la risposta lo riporta invariato.

### Ruoli e ownership

Due gruppi Cognito alimentano i guard:

- `admins`: vede e opera su tutte le macchine, gestisce `/onboard-list`,
  assegna e riassegna le macchine con `PUT /devices/:deviceId/owner`.
- `users`: vede e comanda solo le macchine che gli appartengono
  (riga in `device_ownership` con `user_sub` pari al proprio sub Cognito).
  Può anche rilasciare la propria prenotazione `pending`, verificata su
  `onboard_list.owner` perché la riga ownership nasce solo al provisioning.

L'ownership vive in Postgres (`device_ownership`, creata da
`infrastructure/lambdas/onboard-hook/schema.sql`): una macchina ha un solo
proprietario, un utente può averne più di una. La riga nasce in due modi:

1. al provisioning: `POST /onboard-list` accetta un `owner` (email) opzionale;
   il backend lo risolve nel sub Cognito con `AdminGetUser` e salva il **sub**
   nella colonna `owner`. L'hook Lambda copia quella colonna in
   `device_ownership.user_sub` nella stessa transazione del claim.
2. da admin: `PUT /devices/:deviceId/owner {email}` risolve il sub e fa UPSERT
   su `device_ownership` (assegnazione o riassegnazione). Email senza utente
   Cognito corrispondente → 404.

## API

Tutte le rotte dati richiedono `Authorization: Bearer <idToken>`; `/health`,
`/health/details` e `/auth/*` sono pubbliche. Nei due endpoint su finestra temporale `from` e `to`
sono obbligatori e devono essere date ISO 8601; sono ammessi anche offset e
valori date-only. Prima della query ogni data viene normalizzata in UTC con
millisecondi e suffisso `Z`. È richiesto `from <= to`.

### Health

`GET /health` è la sonda di liveness: non tocca dipendenze, quindi resta
verde finché il processo backend è vivo. Pubblica.

```bash
curl -s http://localhost:3000/health
```

Risposta positiva:

```json
{ "status": "ok" }
```

Le dipendenze si verificano con `GET /health/details`, pubblica come `/health`;
la prima verifica è `DescribeTable` su DynamoDB. Un errore della sonda risponde
503 con il messaggio della dipendenza non raggiungibile.

```bash
curl -s http://localhost:3000/health/details
```

Risposta positiva:

```json
{ "status": "ok", "checks": { "dynamodb": "ok" } }
```

### Prefisso `/devices` condiviso

Le rotte `/devices` sono servite da tre controller separati: device, telemetry
e shadow. Sono tre domini con guardie proprie (ownership, telemetria, shadow);
il prefisso REST condiviso è deliberato e i controller non vanno fusi.

### Elenco device

Admins: tutte le macchine; users: solo le proprie.

```bash
curl -s http://localhost:3000/devices -H "Authorization: Bearer $ID_TOKEN"
```

### Assegnazione owner (admin)

```bash
curl -s -X PUT http://localhost:3000/devices/device-001/owner \
  -H "Authorization: Bearer $ADMIN_ID_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"email":"owner@example.com"}'
```

Risposta 200; `owner` è il sub Cognito risolto:

```json
{ "deviceId": "device-001", "owner": "9d0c0f16-8e9a-4f2d-a1b2-c3d4e5f60718" }
```

Ogni assegnazione o riassegnazione effettiva scrive anche un evento `assign`
nella tabella di provenance; una riassegnazione allo stesso owner è idempotente
e non aggiunge eventi.

### Rilascio macchina (vendita dell'usato)

```bash
curl -s -X POST http://localhost:3000/devices/device-001/release \
  -H "Authorization: Bearer $ID_TOKEN"
```

La risposta è 200 con la stessa shape della riga onboard restituita da claim;
dopo il rilascio `owner` è `null`:

```json
{
  "deviceId": "device-001",
  "status": "claimed",
  "owner": null,
  "createdAt": "2026-12-11T10:00:00.000Z",
  "claimedAt": "2026-12-11T11:00:00.000Z"
}
```

Gli `users` rilasciano solo le righe il cui `owner` è il proprio sub Cognito;
gli `admins` possono rilasciare qualunque owner. Ci sono due casi:

- riga `claimed`: il backend scrive prima il desired `{ "reset": true }` nello
  shadow, poi in un'unica operazione atomica Postgres pone
  `onboard_list.owner = NULL`, elimina la riga `device_ownership` e inserisce
  l'evento `release` con il sub del precedente proprietario;
- prenotazione `pending`: nessuna scrittura shadow, perché il device non è
  provisioned; la stessa operazione atomica annulla l'owner e registra
  l'evento `release`. La ownership viene verificata dal servizio su
  `onboard_list`, non da `DeviceOwnershipGuard`, perché in questo caso la riga
  `device_ownership` non esiste ancora.

Se la riga è già senza owner, in qualunque stato, la risposta è 200 idempotente:
nessun reset, mutazione o evento. Riga assente → 404 con lo stesso messaggio di
claim; riga di un altro utente → 403; `deviceId` invalido → 400.

Se la scrittura shadow fallisce, il rilascio risponde 503 prima di qualunque
mutazione Postgres: ownership e audit restano invariati. Il caso residuo
accettato è un errore Postgres successivo al reset: la macchina può restare
reset ma ancora intestata; un retry completa il rilascio.

#### Provenance ownership

Il bootstrap crea in modo idempotente `device_ownership_events` insieme alle
altre tabelle Postgres, senza modifiche all'infrastruttura:

```sql
device_ownership_events(
  event_id BIGSERIAL PRIMARY KEY,
  device_id TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('claim','release','assign')),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
```

Gli eventi `claim` e `assign` registrano il nuovo owner; `release` registra
l'owner rimosso. Gli inserimenti avvengono nella stessa operazione atomica
della transizione per prenotazione, takeover, assegnazione admin e rilascio.
Le chiamate idempotenti senza cambiamenti non producono eventi.

Gap dichiarato: l'hook Lambda di provisioning non scrive ancora in questa
tabella. L'ownership creata automaticamente al provisioning resta quindi senza
evento di audit in questo sprint.

### Ultimo record di un device

```bash
curl -s http://localhost:3000/devices/device-001/latest -H "Authorization: Bearer $ID_TOKEN"
```

Restituisce direttamente l'item DynamoDB raw più recente. Se il device non ha
record, restituisce 404.

### Telemetrie in una finestra temporale

```bash
curl -s "http://localhost:3000/devices/device-001/telemetry?from=2026-12-10T12:00:00Z&to=2026-12-10T12:10:00Z&limit=100" \
  -H "Authorization: Bearer $ID_TOKEN"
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
curl -s "http://localhost:3000/devices/device-001/telemetry/aggregate?from=2026-12-10T12:00:00Z&to=2026-12-10T12:10:00Z&bucket=60" \
  -H "Authorization: Bearer $ID_TOKEN"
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

### Shadow e comandi (digital twin)

```bash
curl -s http://localhost:3000/devices/device-001/shadow -H "Authorization: Bearer $ID_TOKEN"
curl -s -X PUT http://localhost:3000/devices/device-001/shadow/desired \
  -H "Authorization: Bearer $ID_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"power":true,"waterMl":200}'
```

Legge lo classic shadow IoT Core e imposta il desired (campi ammessi
`power`, `waterMl`, `coffeeG`, `brew`, `reset`, `descale`); l'emulatore applica il delta
via MQTT e aggiorna il reported. `brew`, `reset` e `descale` sono one-shot e
accettano solo `true`. Il desired `reset` azzera i consumabili correnti (`waterMl`, `coffeeG`)
ma conserva i contatori di vita macchina; resta nello classic shadow, quindi un
device offline lo applica alla riconnessione. Il desired `descale` marca la
manutenzione eseguita: il device azzera `brewsSinceDescale` e spegne l'avviso
`descale_due`. Il proprietario può inviarlo anche
direttamente con `PUT /devices/:deviceId/shadow/desired`.

### Manutenzione (contatori e avvisi)

```bash
curl -s http://localhost:3000/devices/device-001/maintenance -H "Authorization: Bearer $ID_TOKEN"
```

Legge l'ultima telemetria del device e normalizza i contatori di vita macchina.
Le soglie non vivono nel backend: le calcola il device sui propri contatori e
pubblica i warning (`descale_due`, `boiler_service_due`) dentro ogni telemetria.
Un item scritto prima dello sprint 5 (senza contatori) risponde con zeri e lista
avvisi vuota: la lettura non fallisce sui dati storici.

```json
{
  "deviceId": "device-001",
  "asOf": "2026-12-20T12:00:00.000Z",
  "counters": {
    "espressosBrewed": 12,
    "boilerOnMs": 3600000,
    "waterPumpedMlTotal": 360,
    "brewsSinceDescale": 12
  },
  "warnings": ["descale_due"]
}
```

### Archivio telemetrie (Athena)

```bash
curl -s "http://localhost:3000/devices/device-001/telemetry/archive?from=2026-11-20T00:00:00Z&to=2026-12-20T00:00:00Z&bucket=3600" \
  -H "Authorization: Bearer $ID_TOKEN"
```

Stessa forma e stessi parametri dell'aggregazione DynamoDB (`from`, `to`,
`bucket` in secondi), ma la sorgente è l'archivio S3 interrogato via Athena:
finestre oltre il TTL di 30 giorni. La risposta usa lo stesso modello `{buckets}`
dell'aggregazione. Richiede la tripla `TELEMETRY_ARCHIVE_*` nel `.env`: senza,
503. La query è costruita da un builder con escaping dei literal, la partizione
`ingest_date` pota lo scan S3 al range richiesto; un'attesa di alcuni secondi è
normale (polling `GetQueryExecution`, massimo 60 tentativi da 1 s).

### Onboard list (admin)

CRUD amministrativo sulla tabella Postgres `onboard_list`, che decide quali
device possono completare il provisioning IoT: un hook Lambda legge la stessa
tabella e, al termine del provisioning, porta la riga a `claimed` e copia
l'owner in `device_ownership`. Il reset per un re-provisioning è `DELETE`
seguito da un nuovo `POST`.

Prerequisiti:

- `terraform apply` dell'infrastruttura RDS e del secret Secrets Manager
  (`aws_secretsmanager_secret.onboard_db`); l'ARN del secret è nell'output
  `onboard_db_secret_arn`.
- Applicare `infrastructure/lambdas/onboard-hook/schema.sql` (aggiunge la
  colonna `owner` a `onboard_list` e crea `device_ownership`).
- Variabili `ONBOARD_DB_SECRET_ARN` e Cognito nel `.env`, più la regione AWS.
  Senza ARN le rotte rispondono 503 e il resto del servizio resta funzionante.

La tabella `onboard_list` viene creata all'avvio con `CREATE TABLE IF NOT
EXISTS`; se Postgres non è raggiungibile il servizio parte comunque e le rotte
`/onboard-list` rispondono 503 con un messaggio esplicito. Le credenziali RDS
sono lette da Secrets Manager e tenute solo in memoria: nessuna password su
disco. Ogni richiesta richiede un Bearer token di un utente del gruppo
`admins`.

`deviceId` segue il formato ThingName di AWS IoT: da 1 a 128 caratteri tra
lettere, cifre, `:`, `_` e `-`. Il campo opzionale `owner` è un'email: viene
risolta nel sub Cognito prima del salvataggio, quindi la riga risposta riporta
il sub in `owner`. Email senza utente Cognito → 404.

Inserisce una riga con stato `pending`; 409 se il device è già presente:

```bash
curl -s -X POST http://localhost:3000/onboard-list \
  -H "Authorization: Bearer $ADMIN_ID_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"deviceId":"device-001","owner":"owner@example.com"}'
```

Risposta 201 (`owner` è il sub Cognito, `null` se omesso):

```json
{
  "deviceId": "device-001",
  "status": "pending",
  "owner": "9d0c0f16-8e9a-4f2d-a1b2-c3d4e5f60718",
  "createdAt": "2026-12-11T10:00:00.000Z",
  "claimedAt": null
}
```

Elenca le righe in un array diretto, dalla più recente:

```bash
curl -s http://localhost:3000/onboard-list -H "Authorization: Bearer $ADMIN_ID_TOKEN"
```

Rimouve una riga; 404 se il device non è in lista:

```bash
curl -s -X DELETE http://localhost:3000/onboard-list/device-001 \
  -H "Authorization: Bearer $ADMIN_ID_TOKEN"
```

## Codici di risposta

| Codice | Condizione |
| --- | --- |
| 200 | Richiesta completata; per `/health/details` la verifica `DescribeTable` è riuscita. |
| 201 | `POST /auth/register` o `POST /onboard-list` hanno creato la risorsa. |
| 204 | `DELETE /onboard-list/:deviceId` ha rimosso la riga. |
| 400 | Body invalido (`deviceId`, `email`, `password`, `session`, `refreshToken`, `from`/`to`, `limit`, `bucket`, owner non risolvibile per formato), password fuori policy Cognito. |
| 401 | Bearer token mancante o invalido, credenziali di login errate, refresh token scaduto, utente non confermato. |
| 403 | Ruolo mancante (rotte admin) o device non posseduto dall'utente. |
| 404 | Nessun record per `/devices/:deviceId/latest`, device o email assente in `DELETE /onboard-list/:deviceId`, email senza utente Cognito, oppure rotta inesistente. |
| 409 | Email già registrata o `POST /onboard-list` con un `deviceId` già presente. |
| 422 | `limit` maggiore di 100. |
| 503 | Errore AWS durante `DescribeTable` o `Query`; errore Cognito inatteso; errore Postgres o Secrets Manager sulle rotte onboard/ownership; `ONBOARD_DB_SECRET_ARN` o `IOT_DATA_ENDPOINT` non configurati. |

Gli errori AWS e Postgres vengono registrati con nome e messaggio dell'errore,
senza stampare variabili d'ambiente o credenziali.
