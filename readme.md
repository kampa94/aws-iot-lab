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
3. **EDIT: utilizzato dynamo perche aws non supporta timestream LiveAnalytics per i nuovi account. Per ovviare alle aggregazoni ho scelto di usare cloudwatch metrics.  Se necessario realtime in futuro: o lambda o app monitor solo per gestire in visualizzazione il primi 30s**  scelto di utilizzare Timestream per storage.  valutato anche dynamo e s3: nessuno dei due soddisfa insieme il monitoraggio in realtime e le query temporali con aggregazioni, che Timestream offre nativamente. Nota: Timestream non è disponibile sull'account di deploy (SubscriptionRequiredException), quindi si ripiega su DynamoDB con la tabella `nexpressed-telemetry` (PK `deviceId`, SK `timestamp` in formato ISO, TTL di 30 giorni); le aggregazioni su finestra sono demandate alla fase di consultazione.  
scelto di usare dimension definite per salvare in db * come dimension. ma ho deciso di rimuovere  il device id dalla telemetria. l id verra preso dal topic.  per ora ho messo retention 2h e magnetic retenction 30gg per risparmiare ma andrebbe qualcosa come 24h e 365gg