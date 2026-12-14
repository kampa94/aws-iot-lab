# Sprint 2
1. implementazione di flusso di onboarding
2. implementazione della digital twin
3. aggiunta api per modificare desired state
4. scrittura di un frontend multipiattaforma
5. refactor frontend usando flat design


## Implementazione
### provisioning by claim
è presente una tabella su postgres con lista device che possono completare l onboarding.
Ad ogni chiamata RegisterThing, viene letta la tabella onboard_list  e viene autorizzato il provisioning solo se il ThingName è presente.  
è presente un EP API solo admin nel backend su /onboard-list per aggiungere device in tabella.  
Il certificato di default di fabbrica viene sostituito da un nuovo cert. Questo verrà utilizzato per firmare le telemetrie.

**Non e presentente un bastion in questo caso
di test. Da implementare in una situazione reale**

### digital twin (classic shadow)
Il digital twin di ogni macchina è realizzato con il servizio AWS IoT Device Shadow nella modalità classic shadow.
Si calcola il delta dalla differenza tra lo stato desired e il reported. Viene notificata al dispositivo, che la applica e aggiorna il reported.

In futuro si potra switchare a named shadow per assistenza remota. 


##### console frontend (Vue)
Il frontend è stato riscritto interamente con Vue 3 e vue-router in modalità hash, con un'interfaccia a dashboard così strutturata:

sidebar con le sezioni Dispositivo, Comandi, Statistiche e Admin;
topbar con indicatore di stato del backend (health pill) e selettore del tema chiaro/scuro. La preferenza è salvata in localStorage; al primo avvio il tema segue prefers-color-scheme.