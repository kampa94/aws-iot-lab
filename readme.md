# Esercizi Aws Iot
Un esercizio per simulare un caso di implementazione di utilizzo di servizi AWS per IoT.

## nExpressed
nExpressed è un azienda di macchine da caffe domestiche che richiede che ogni macchina da caffè  sia connessa al cloud e possa inviare e ricevere dati secondo le necessita.

### Stato attuale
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
1. creato con ai. richiesto di farlo in funzione di crescere. imposto di usase TS e commander
2. semplice smoke test utilizzando il certificato "di fabbrica"
3. utilizzato dynamo perche aws non supporta timestream LiveAnalytics per i nuovi account. Per ovviare alle aggregazoni ho scelto di usare cloudwatch metrics.  Se necessario realtime in futuro: o lambda o app monitor solo per gestire in visualizzazione il primi 60sec
4. creato un backend con nestjs. semplice inizialmente ma permette di aggiungere funzioni aggiuntive in modo pulito  realizzata anche interfaccia grafica basilare

### Sprint 2
1. implementazione di flusso di onboarding
2. implementazione della digital twin
3. aggiunta api per modificare desired state
4. scrittura di un frontend multipiattaforma

#### Come implementare
1. implementato fleet provisioning by claim nell'emulatore: il comando `provision --device-id <id>` connette con il claim certificate, scambia il certificato unico via CreateKeysAndCertificate e crea la thing via RegisterThing (template `nexpressed-fleet-provisioning`, parametro `ThingName`). Il certificato per dispositivo viene salvato in `certs/device/<deviceId>/` e la telemetria lo usa con clientId uguale al deviceId. Terraform fornisce claim certificate, claim policy e template.

#### Come implementare
1. provisioning by claim: ogni dispositivo ha un cert di default da fabbrica che poi viene sostituito.  implementata una tabella postgres "onboard-list". solo se e presente in tabella si procede con onboarding..  
