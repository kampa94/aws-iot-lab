# nExpressed — istruzioni agent

Progetto esercizio AWS IoT: macchine caffè connesse (azienda fittizia nExpressed).
Lingua: italiano per docs e commit discussi; codice inglese.

## Layout
- `nesxpressed-emulator/` — emulatore macchina (Node/TS, Commander, aws-iot-device-sdk-v2). Test: `npm test`, build `npm run build`.
- `backend/` — NestJS 11, auth Cognito (login/registrazione/refresh proxy), telemetria read-only da DynamoDB + API admin onboard-list e ownership. Test: `npm test` (node:test).
- `frontend/` — Vite + TS vanilla, proxy `/api`.
- `infrastructure/` — Terraform, provider aws ~>5.0, region eu-west-1. tfstate locale.
- `infrastructure/lambdas/onboard-hook/` — Lambda pre-provisioning hook (CommonJS, no build). Prima di `terraform apply`: `npm install --omit=dev` (lo zip include node_modules, git-ignored).

## Flussi chiave
- Provisioning: Fleet Provisioning by Claim. Cert claim condiviso (`certs/claim/`, gitignored) → `npm start -- provision --device-id <id>` → cert unico AWS in `certs/device/<id>/` (gitignored). Telemetria solo con cert per-dispositivo (fail-fast con hint).
- Onboard gate: solo deviceId in tabella Postgres `onboard_list` (RDS `nexpressed-onboard`) completano il provisioning. Hook Lambda `nexpressed-onboard-hook` fail-closed: UPDATE pending→claimed RETURNING owner; se owner (sub Cognito) non nullo, UPSERT `device_ownership` nella stessa transazione (INSERT fallita → rollback, riga resta pending); il provisioning senza owner riesce e la macchina resta senza intestatario finché un utente non la riscatta. Seed via `POST /onboard-list` (JWT admins, campo opzionale `owner` = email risolta in sub lato backend). Reset re-provision: DELETE + re-POST. Schema Postgres creato idempotente al bootstrap del backend (`backend/src/lib/onboard.ts`). Un utente autenticato può riscattare con `POST /devices/:deviceId/claim` (solo gruppo users) sia una riga pending senza owner (prenotazione: ownership creata all'hook al provisioning) sia una riga claimed senza owner (presa di possesso: owner + UPSERT `device_ownership` atomica); riga assente 404, owner di altri 403, già propria idempotente.
- Telemetria: MQTT QoS0 `devices/<id>/telemetry` → topic rule → DynamoDB `nexpressed-telemetry` (TTL 30gg) + archivio S3 `nexpressed-telemetry-archive-<account>` partizionato `ingest_date=<data>` (azione s3 della rule; Firehose non sottoscrivibile dall'account, documentato in `infrastructure/readme.md`) → Glue table `nexpressed_telemetry_archive.telemetry` con partition projection → backend `GET .../telemetry/archive` via Athena. Contatori usura e warning nel payload (sprint 5): `GET .../maintenance` li normalizza dall'ultima telemetria.
- Comandi (digital twin): frontend → backend `PUT /devices/:id/shadow/desired` (JWT: admins sempre; users solo sulle proprie macchine) → classic shadow IoT Core → delta MQTT → emulatore applica (power/waterMl/coffeeG/brew/descale one-shot, reset one-shot che cancella l'intero desired) → reported aggiornato dal device. `descale` azzera `brewsSinceDescale` e spegne `descale_due`.
- Auth e ownership: Cognito User Pool, gruppi `admins`/`users`. Frontend `POST /auth/login` → backend proxy `InitiateAuth USER_PASSWORD_AUTH`, Bearer = idToken, guard `aws-jwt-verify` + `@Roles`. Registrazione self-service `POST /auth/register` con auto-conferma (SES in sandbox: dichiarato nel README backend). `GET /devices` filtrato per ownership sugli users; assegnazione macchina: colonna owner al claim (hook) o `PUT /devices/:id/owner` (admin, email→sub→UPSERT). Token frontend solo in memoria.

## Regole AWS IoT imparate (verificate, non reinventare)
1. Topic RegisterThing: `$aws/provisioning-templates/<t>/provision/json`, non `register/json` (fonte: SDK js v2 installato).
2. Policy claim: Resource in forma ARN `arn:aws:iot:<region>:<acct>:topic/...` + `topicfilter/` per Subscribe; topic nudi rifiutati.
3. Template fleet: Certificate richiede `Status: "Active"`.
4. Role provisioning: policy gestita `service-role/AWSIoTThingsRegistration`.
5. Variabile policy: `iot:Connection.Thing.ThingName` (clientId deve = thing name).
6. Pre-provisioning hook: IoT abbandona la Lambda dopo ~5s; il body rejected non trasporta reason custom (hint lato client).
7. RDS Postgres 16: `rds.force_ssl=1` default → client pg richiede `ssl`.
8. `aws_iot_provisioning_template.pre_provisioning_hook` ha bisogno della lambda permission PRIMA dell'update: usa source_arn costruito, non il reference (dipendenza circolare).
9. SDK v3 `client-iot-data-plane` (3.1189.0): endpoint deve avere schema esplicito (`https://...`); hostname nudo → `TypeError: Invalid URL`. Il backend normalizza, l'env accetta entrambi.
10. `aws-iot-device-sdk-v2` JS ESPORTE `iotshadow` (`IotShadowClientv2.newFromMqtt311`): classic shadow senza topic MQTT manuali, riusando la stessa connessione mTLS.
11. La policy dentro il template fleet vale solo per cert NUOVI: ai device già provisionati serve una policy addendum attaccata via CLI (in account: `nexpressed-shadow-addendum`, variabili `iot:Connection.Thing.ThingName`).
12. Node 25 + aws-crt: uscendo dal REPL con connessione MQTT viva, il processo completa tutto e poi stampa backtrace/abort nativo (teardown bug CRT, pre-esiste allo shadow). Il flusso funziona; non inseguire l'exit code.
13. Cognito client: `ALLOW_USER_PASSWORD_AUTH` e `ALLOW_REFRESH_TOKEN_AUTH` vanno dichiarati in `explicit_auth_flows` (non sono default). Client senza secret per il proxy backend.
14. Utente creato da Terraform/CLI nasce FORCE_CHANGE_PASSWORD: il login risponde challenge `NEW_PASSWORD_REQUIRED`, non token; il proxy gestisce il cambio al primo accesso.
15. SES in sandbox non invia email senza identità verificata: la registrazione usa auto-conferma backend (`AdminConfirmSignUp`), trade-off dichiarato nel README backend.
16. Il refresh di Cognito non ruota il refresh token: il token in input va riportato in risposta e riusato.
17. `SubscriptionRequiredException` su chiamate AWS = servizio fuori whitelist dell'account (sandbox didattico), non problema IAM: verificare prima con una chiamata di sola lettura (es. `ListDeliveryStreams` per Firehose). L'account nExpressed non può usare Firehose; l'archivio telemetrie usa l'azione `s3` diretta della topic rule.
18. Substitution template dell'azione S3 in una IoT rule NON vede gli alias del SELECT (es. `${ingestDate}` rende vuoto). Nella key funzionano `${newuuid()}` e `${parse_time("yyyy-MM-dd", timestamp())}` (timestamp di processamento). Nell'IoT SQL: `parse_time` a 3 argomenti non è valida (campo assente dal payload) e `substring(str, start, end)` ha semantica start/end, non start/length.
19. Athena engine v3: gli identificatori backquoted sono rifiutati (usare il doppio apice, es. `"timestamp"`) e `unix_timestamp` non è registrata: per bucketare un ISO timestamp usare `TO_UNIXTIME(FROM_ISO8601_TIMESTAMP("timestamp"))`. Verificato con query live: i test con client finto non possono vedere questi errori.

## Vincoli e cautele
- RDS pubblicamente accessibile (SG 0.0.0.0/0:5432): trade-off esercizio per backend locale. Password solo in Secrets Manager. In prod: SG per IP, bastion o VPC endpoint.
- Mai committare: `certs/claim/`, `certs/device/`, `*.tfplan`, `.env`, zip lambda.
- Terraform: sempre `fmt` + `validate` prima di apply; `plan` attesi espliciti, a fronte destroy inattesi fermarsi e riportare.
- Terraform apply + e2e richiedono credenziali AWS (`terraform-deploy`) e env `AWS_REGION=eu-west-1`.
