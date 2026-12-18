# Sprint 4
1. refactoring dichiarato su infrastruttura, backend, frontend ed emulatore, a comportamento invariato
2. vendita dell'usato: rilascio della macchina da parte del proprietario
3. factory reset del device al passaggio di proprietà
4. gestione dei dati legati alla vendita: provenance, telemetrie, identità del device


## Implementazione

### Prima il refactoring, dichiarato a priori
Tre sprint hanno accumulato duplicazioni: stesso builder MQTT in due moduli, stesso helper notice in cinque view, stesso ARN ripetuto nove volte in Terraform. Dichiaro il refactoring come obiettivo dello sprint, non come ripasso a fine progetto.
Contratto: nessun cambio di comportamento, i test esistenti restano verdi dopo ogni area. Commit separati per area, la history dichiara il refactoring e il revert resta facile.
Ordine per rischio crescente: backend ed emulatore prima (hanno test automatici), poi infrastruttura (gate sul plan), frontend per ultimo.
Gate tra refactoring e feature: smoke e2e manuale, provision → telemetria → shadow → claim.

### Refactoring infrastruttura
locals per l'ARN iot (nove occorrenze) e per le assume-role policy (tre, differiscono solo per il principal service). Variabili nuove per engine version, instance class, runtime e timeout; username e dbname del DB con un'unica fonte.
`iot.tf` si spezza nei tre argomenti che mescola: certificato claim con policy, template fleet provisioning, topic rule.
Output aggiunti: porta del DB, nomi dei gruppi Cognito (il backend li consuma via env), id del certificato claim.
La topic rule telemetria riceve una SQS DLQ come error action: le scritture DynamoDB fallite non spariscono nel silenzio.
Il rename del secret onboard-db al prefisso `${var.project}` è accettato: forza la ricreazione della risorsa, la password resta quella di `random_password`, breve blip sull'hook durante l'apply.
Gate: `terraform plan` atteso a zero modifiche, tranne la sola recreate del secret. La `source_arn` costruita come stringa nella lambda permission non si tocca: dipendenza circolare documentata in sprint 3.

### Refactoring backend
Helper condivisi al posto delle copie: `throwUnavailable` (quattro volte), il parse degli errori (~dieci), `ensureMigrated` (due), `parseDeviceId` uniformato sul `validate()` di telemetry.
`auth.service.ts` si spezza: `register` esce dal file, il decode dei claims JWT si unifica tra service e guard (stessa interfaccia, stesso filtro gruppi, due copie).
Contratto errori unico: gli store lanciano errori custom, la traduzione in HTTP avviene in un punto solo. Oggi convivono Nest exceptions sparse e traduzioni nei client.
Il wrap `{items}` ridondante di `onboard.service.list()` via.

### Refactoring frontend
Zero test esistenti: prima rete minima di vitest su composables e api, poi si tocca il resto. Il refactoring blind era l'area a rischio più alto.
Dead code via: `getTelemetry`, sparkline con la sua CSS orfana, StatisticsView con la route (si reintroduce allo sprint manutenzione predittiva, coi grafici veri).
Il componente Notice e il composable useNotice sostituiscono l'helper `showNotice` e il markup duplicati in cinque view; un composable generico LoadState raccoglie i quattro state-machine types duplicati.
`authHeaders()` entra nel wrapper di fetch, i path `/api` si centralizzano, gruppi e messaggi di validazione diventano costanti condivise.
Il router guadagna il role gate: `/admin` admins-only, il backend già protegge ma la UI non deve nemmeno arrivarci. Il link Admin in nav si nasconde per ruolo.
`DeviceDashboard.vue` (512 righe) perde la sezione claim, che diventa componente proprio.
Il README frontend si corregge: dice "non usa framework UI", è Vue dallo sprint 2.

### Refactoring emulatore
Il path di configurazione hardcoded `resolve(__dirname, "../../config.json")` rompe al primo cambio di layout del build: entra un flag `--config` con fallback env.
Helper condivisi al posto delle copie: `describe()` (tre volte), i default `writeOut/writeErr` (sette), il formato errori `nesxpressed: ` (quattro), `AWS_IOT_PORT` (due).
Il builder MQTT di provisioning e quello di telemetria sono lo stesso codice: una fonte sola. Lo scaffolding subscribe-await di `exchangeClaimForCertificate` e `registerThing` diventa helper generico.
`loadConfiguration` (180 righe) si spezza in parseMachine/parseTelemetry/parseCerts; la validazione cross-field duplicata tra `configuration.ts` e `coffee-machine.ts` torna a un'unica fonte.
`lastReported` era un array con solo l'indice 0 usato: diventa valore scalare.

### Vendita: il compratore esiste già
Il flusso di presa di possesso (riga claimed senza intestatario → utente) è già il percorso dell'acquirente di usato, funzionante dallo sprint 3. Manca solo il venditore.

### Rilascio
Rotta release: gli users rilasciano solo le proprie macchine (guard DeviceOwnershipGuard riusata), gli admins qualunque.
Due casi, entrambi atomici su Postgres:
- claimed con owner → owner nullo: la macchina torna riscattabile da chiunque;
- pending riservata → owner nullo: l'utente annulla la propria prenotazione.
Se IoT è irraggiungibile il rilascio aborte con 503 e l'ownership resta intatta: niente mezzi passaggi di proprietà.

### Factory reset via shadow
Il reset viaggia come desired one-shot, come già `brew`: consumabili correnti azzerati (water, coffee), contatori di vita macchina conservati. Servono alla manutenzione predittiva e alla garanzia: sono dati della macchina, non dell'utente.
Il desired persiste nel classic shadow: un device offline applica il reset alla riconnessione.
Un dettaglio imparato dall'e2e: lo shadow fa merge del desired, quindi i comandi precedenti (`power`, `waterMl`) sopravvivrebbero al reset e verrebbero riapplicati al delta successivo. Il factory reset del device pubblica quindi `desired: null`, cancellando l'intera sezione: ogni comando cloud pendente muore con il reset. Comandi nello stesso delta del reset vengono ignorati.
Race nota e accettata: venditore rilascia, compratore riscatta prima che il reset arrivi. Il reset agisce su dati macchina, il compratore non perde nulla.

### Persistenza dell'emulatore
Senza storage, "i totali restano" era finzione: ogni restart azzerava comunque i contatori. Da qui lo snapshot JSON a ogni mutazione, path da config.json.
Non on-exit: il teardown CRT con connessione viva è un bug noto, il salvataggio sta sul percorso di ogni cambiamento di stato.

### Dati macchina vs dati utente
Le telemetrie sono keyed by deviceId, zero PII utente: alla vendita restano, servono alla predittiva. Scienza dei dati della macchina, non dossier del proprietario.
Cert e thing non ruotano alla vendita: l'identità fisica del device è diversa dall'intestatario. Production note: la cert rotation resta un'opzione, fuori da questo sprint.
Provenance: tabella audit `device_ownership_events` (device_id, sub, claim/release/assign, ts) scritta nelle stesse transazioni esistenti. Chi possedeva cosa e quando: è la storia della vendita, vale per garanzia. Schema creato idempotente al bootstrap del backend come `device_ownership`: infrastruttura a zero modifiche.

### Fuori scope, dichiarato
Cert rotation, purge delle telemetrie, CI/CD, hardening RDS: sprint successivi, niente scope creep.
