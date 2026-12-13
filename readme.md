# Esercizi Aws Iot
Un esercizio per simulare un caso di implementazione di utilizzo di servizi AWS per IoT.

## nExpressed
nExpressed è un azienda di macchine da caffe domestiche che richiede che ogni macchina da caffè sia connessa al cloud e possa inviare e ricevere dati secondo le necessita.

### Stato iniziale
Ogni macchina ha già l hardware per potersi connettere ad internet e aggiornare il proprio firmware.
Ogni macchina ha la possibilità di accedere a qualsiasi valore attuale di qualsiasi componente.
Ogni macchina possiede lo stesso certificato, ma può essere sostituito.

### Richieste
- Ogni macchina deve poter essere monitorata in realtime
- Ogni macchina deve poter essere comandata da remoto
- Gestione vendita usato
- Manuntezione predittiva
- Autodistruzione (requisito non indispensabile)

## Passi per implementazione
### Sprint 1
1. creazione di una macchina nExpressed mock
2. connessione al cloud e invio telemetrie a perdere
3. salvataggio telemetrie in database
4. consultazione telemetrie salvate

#### Come implementare
##### Emulatore IoT
creato con ai. richiesto di farlo in funzione di crescere. imposto di usase TS e commander

##### Primi invii a perdere
semplice smoke test utilizzando il certificato "di fabbrica"

##### DB Telemetrie 
utilizzato dynamo perche aws non supporta timestream LiveAnalytics per i nuovi account. Per ovviare alle aggregazoni ho scelto di usare cloudwatch metrics. Se necessario realtime in futuro: o lambda o app monitor solo per gestire in visualizzazione il primi 60sec

##### consultazione telemetrie
creato un backend con nestjs. semplice inizialmente ma permette di aggiungere funzioni aggiuntive in modo pulito.
Realizzata anche interfaccia grafica basilare

### Sprint 2
1. implementazione di flusso di onboarding
2. implementazione della digital twin
3. aggiunta api per modificare desired state
4. scrittura di un frontend multipiattaforma
5. refactor frontend usando flat design

#### Come implementare
##### provisioning by claim
è presente una tabella su postgres con lista device da ombordare.
ad ogni RegisterThing legge la tabella onboard_list su PostgreSQL e nega il provisioning se il ThingName non è presente.
Presente un EP API solo admin nel backend su /onboard-list pre amministare.
Ogni dispositivo ha un cert di default da fabbrica che poi viene sostituito.  
**Non e presentente un bastion in questo caso
di test. Da implementare il prod**

##### digital twin (classic shadow)
- Policy per-dispositivo nel template fleet: Publish/Subscribe/Receive su `$aws/things/<thing>/shadow/*` con variabile `iot:Connection.Thing.ThingName`. La policy del template vale solo per cert nuovi: ai device già provisionati è attaccata via CLI la policy addendum `nexpressed-shadow-addendum` con gli stessi statement.
- Backend: `GET /devices/:id/shadow` e `PUT /devices/:id/shadow/desired` (guard admin) su IoT data plane. Dep `@aws-sdk/client-iot-data-plane`, env `IOT_DATA_ENDPOINT`; senza endpoint l'API risponde 503 fail-closed come le API onboard senza `ADMIN_KEY`.
- Desired whitelist: `power` (on/off), `waterMl` e `coffeeG` (target assoluti: la macchina rabbocca fino al target, non può drenare), `brew` (one-shot, consumato e azzerato dal device quando riesce).
- Emulatore: `IotShadowClientv2` dell'SDK JS v2 sulla stessa connessione MQTT della telemetria; resync del desired all'avvio, delta applicati con gli stessi handler della CLI; il reported non viene ripubblicato se invariato (loop guard).
- Frontend: pannello "Comandi macchina" che legge desired/reported e invia i campi compilati.

##### console frontend (Vue)
Refactor completo: Vue 3 + vue-router (hash mode) con shell dashboard — sidebar (Dispositivo, Comandi, Statistiche, Admin), topbar con health pill e toggle tema chiaro/scuro (persistenza localStorage, primo avvio da `prefers-color-scheme`). Device selezionato e chiave admin condivisi via composables; la chiave resta solo in memoria. `api.ts`, `charts.ts`, `formatting.ts` riusati senza modifiche.

## Todo later (cose che mi vengono in mente)
- implementazione cognito per managing utenti
- caricamento backend su ec2
- load balancer/asg
- deploy frontend in aws
- action git
- gestire sicurezza RDS
- gestire casi di error scrittura Dynamo
- gestire onboarding con transaction (se fallisce ob rollback di tutto)
- flusso revoca cert device a backend
- rimuovere path harcoded
- definire flussso generazione documentazione (swagger, change log ecc)