AWS IoT Core è il broker MQTT gestito di AWS, con identità dei dispositivi, sicurezza e instradamento dei dati.

1. Thing e Thing Registry
   Ogni dispositivo è un thing con nome, tipo e attributi. Si organizzano in gruppi per gestirli a flotte.

2. Sicurezza (mTLS)
   Ogni dispositivo ha un certificato X.509 e una chiave privata, e si autentica con TLS reciproco. Il certificato si associa al thing e a una policy.

3. Policy IoT
   Documenti JSON che autorizzano iot:Connect, Publish, Subscribe e Receive su client ID e topic specifici. Usa le variabili come ${iot:Connection.Thing.ThingName}, così una sola policy vale per tutta la flotta.

4. Message broker
   MQTT 3.1.1 e 5 su porta 8883 (o WebSocket). Supporta QoS 0 e 1, ma non QoS 2. Ha sessioni persistenti, LWT e retained message. Il topic $aws/... è riservato ai servizi AWS.

5. Rules Engine
   Una query SQL-like (SELECT temperature FROM 'devices/+/data' WHERE temperature > 30) filtra i messaggi e li invia a Lambda, Kinesis, S3, DynamoDB, Timestream o SQS. Serve un ruolo IAM per ogni azione.

6. Device Shadow
   Un documento JSON con stato desired e reported, che permette di comandare un dispositivo anche se è offline. Al ritorno online si sincronizza.

7. Provisioning
   Per pochi dispositivi basta la registrazione manuale. Per la produzione si usano Fleet Provisioning o JITP, con certificati generati automaticamente.

8. Esercizi pratici

Crea un thing con certificato e connettiti con mosquitto_pub o l'SDK.
Scrivi una policy con variabili per thing.
Crea una regola che inoltra a una Lambda.
Prova lo shadow: imposta desired e osserva reported.

Con il tuo Mosquitto hai già la base MQTT, quindi la parte nuova è soprattutto policy, regole e shadow. 

## Comandi
terraform output -raw certificate_pem 
terraform output -raw private_key