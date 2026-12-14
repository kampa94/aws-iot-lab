
# Sprint 1
1. creazione di una macchina nExpressed mock
2. connessione al cloud e invio telemetrie a perdere
3. salvataggio telemetrie in database
4. consultazione telemetrie salvate

## Implementazione
### Emulatore IoT
Imposto di usase Typescritp e libreria commander.
Permetterà di espandere le funzionalità in modo relativamente semplice. 
Sarà possibile utilizzarlo per test E2E Automatici.

### Primi invii a perdere
Semplice smoke test utilizzando il certificato "di fabbrica".
Solo il certificato di fabbrica permette di pubblicare su qualsiasi topic mqtt. 
In futuro andra implementato mTLS con certificato univoco per macchina con permessi specifici su quali topic pubblicare.

### DB Telemetrie
utilizzato dynamo perche aws non supporta timestream LiveAnalytics per i nuovi account. Per ovviare alle aggregazoni ho scelto di usare cloudwatch metrics.  
In futuro andrà implementato firehorse + s3 + athena

##### consultazione telemetrie
creato un backend con nestjs. 
Semplice inizialmente ma permette di aggiungere funzioni aggiuntive in modo pulito.
Realizzata anche interfaccia grafica basilare
