# onboard-hook

Lambda pre-provisioning hook del Fleet Provisioning by claim. AWS IoT la invoca
a ogni `RegisterThing` del template fleet, prima della creazione di thing,
certificato e policy. Gira fuori dalla VPC e raggiunge l'endpoint pubblico di
Secrets Manager e il RDS `nexpressed-onboard`.

CommonJS puro, nessun build step: `index.js` è il codice distribuito. La zip di
deploy è prodotta da `data.archive_file.onboard_hook` in `infrastructure/lambda.tf`
e include `node_modules`: prima di `terraform apply` eseguire
`npm install --omit=dev` in questa cartella, altrimenti la Lambda fallisce con
`Cannot find module 'pg'` e rifiuta ogni provisioning.

## Variabili d'ambiente

| Variabile | Descrizione |
| --- | --- |
| `SECRET_ARN` | ARN del secret Secrets Manager con le credenziali RDS in JSON (`username`, `password`, `host`, `port`, `dbname`). |
| `DBNAME` | Nome del database; se assente vale `dbname` del secret. |

Il secret è letto una sola volta per container caldo e tenuto in memoria.

## Comportamento

Input (payload version `2020-04-01`): `parameters.ThingName` è il device id.
Output: `{ allowProvisioning: <bool>, parameterOverrides: {} }`.

Il device passa solo se `onboard_list` ha una riga con
`device_id = ThingName` e `status = 'pending'`. La funzione esegue una sola
transazione:

1. `UPDATE onboard_list SET status = 'claimed', claimed_at = now() WHERE device_id = $1 AND status = 'pending' RETURNING device_id, owner`.
   Se non torna esattamente una riga la transazione fa rollback e la risposta è
   `allowProvisioning: false`.
2. Se `owner` non è `NULL`, nella stessa transazione:
   `INSERT INTO device_ownership (device_id, user_sub) VALUES ($1, $2) ON CONFLICT (device_id) DO UPDATE SET user_sub = EXCLUDED.user_sub, updated_at = now()`.

Fail-closed su tutto: parametro mancante, secret mancante, errore DB o INSERT di
ownership fallita (rollback, la riga resta `pending`).

## Schema Postgres

Lo schema (`onboard_list` con `owner`, più `device_ownership`) è creato in modo
idempotente dal bootstrap del backend NestJS in `backend/src/lib/onboard.ts`:
`CREATE TABLE IF NOT EXISTS` per le tabelle e `ALTER TABLE ADD COLUMN IF NOT
EXISTS` per la colonna `owner`. È la stessa filosofia documentata in
`infrastructure/rds.tf`: nessun DDL manuale, il backend ripara uno schema
incompleto a ogni avvio.

Non serve alcun passo `psql` prima del provisioning. Senza
`onboard_list.owner` e `device_ownership` la Lambda fallisce chiusa e ogni
`RegisterThing` riceve `rejected`.

## Test

Questa cartella non ha test: `package.json` non definisce script e non ci sono
file di test. La verifica del codice è manuale (`node --check index.js`) più il
provisioning end-to-end dell'emulatore.
