# nExpressed — istruzioni agent

Progetto esercizio AWS IoT: macchine caffè connesse (azienda fittizia nExpressed).
Lingua: italiano per docs e commit discussi; codice inglese.

## Layout
- `nesxpressed-emulator/` — emulatore macchina (Node/TS, Commander, aws-iot-device-sdk-v2). Test: `npm test`, build `npm run build`.
- `backend/` — NestJS 11, read-only telemetria da DynamoDB + API admin onboard-list. Test: `npm test` (node:test).
- `frontend/` — Vite + TS vanilla, proxy `/api`.
- `infrastructure/` — Terraform, provider aws ~>5.0, region eu-west-1. tfstate locale.
- `infrastructure/lambdas/onboard-hook/` — Lambda pre-provisioning hook (CommonJS, no build). Prima di `terraform apply`: `npm install --omit=dev` (lo zip include node_modules, git-ignored).

## Flussi chiave
- Provisioning: Fleet Provisioning by Claim. Cert claim condiviso (`certs/claim/`, gitignored) → `npm start -- provision --device-id <id>` → cert unico AWS in `certs/device/<id>/` (gitignored). Telemetria solo con cert per-dispositivo (fail-fast con hint).
- Onboard gate: solo deviceId in tabella Postgres `onboard_list` (RDS `nexpressed-onboard`) completano il provisioning. Hook Lambda `nexpressed-onboard-hook` fail-closed: UPDATE pending→claimed RETURNING. Seed via `POST /onboard-list` con header `X-Admin-Key`. Reset re-provision: DELETE + re-POST.
- Telemetria: MQTT QoS0 `devices/<id>/telemetry` → topic rule → DynamoDB `nexpressed-telemetry` → backend GET → frontend.
- Comandi (digital twin): frontend → backend `PUT /devices/:id/shadow/desired` (guard admin) → classic shadow IoT Core → delta MQTT → emulatore applica (power/waterMl/coffeeG/brew one-shot) → reported aggiornato dal device.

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

## Vincoli e cautele
- RDS pubblicamente accessibile (SG 0.0.0.0/0:5432): trade-off esercizio per backend locale. Password solo in Secrets Manager. In prod: SG per IP, bastion o VPC endpoint.
- Mai committare: `certs/claim/`, `certs/device/`, `*.tfplan`, `.env`, zip lambda.
- Terraform: sempre `fmt` + `validate` prima di apply; `plan` attesi espliciti, a fronte destroy inattesi fermarsi e riportare.
- Terraform apply + e2e richiedono credenziali AWS (`terraform-deploy`) e env `AWS_REGION=eu-west-1`.
