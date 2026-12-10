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
- creazione di una macchina nExpressed mock
- connessione al cloud e invio telemetrie a perdere
- salvataggio telemetrie in database 
- consultazione telemetrie salvate


