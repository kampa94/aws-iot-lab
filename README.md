# nExpressed: piattaforma AWS IoT per macchine da caffè connesse

Questo progetto è un esercizio per simulare un caso di implementazione di utilizzo di servizi AWS per IoT.  
Il caso d'uso è quello di un'azienda di macchine da caffè domestiche, che vuole che ogni sua macchina sia connessa al cloud, monitorabile in real time e comandabile da remoto.


## Come si sviluppa questo progetto

| Area | Cosa si vede nel codice |
|---|---|
| **Infrastruttura** | Sono utilizzati solo servizi AWS e definiti come IaC con Terraform. |
| **Architettura** | Le decisioni architetturali vengono prese tenendo in considerazione questi punti:<br/> - Scalabilità sulle utenze e sui devices <br/> - Facilità di implementazioni future <br/> - Resilienza dell'applicazione|
| **Sicurezza** | Si applica il principio del privilegio minimo, sia ai devices che alle utenze. |
| **Metodo** | Ho deciso di emulare uno sviluppo incrementale per sprint, tracciando le decisioni prese per ogni principale scelta.|

## Scenario

nExpressed produce macchine da caffè domestiche e richiede che ognuna sia connessa al cloud e possa inviare telemetrie e ricevere dati per eseguire attuazioni.

**Stato iniziale**  
Ipotizzo questa situazione come punto di partenza per lo sviluppo del progetto:
- Ogni macchina ha già l'hardware per connettersi a internet e aggiornare il proprio firmware.
- Ogni macchina può leggere il valore attuale di qualsiasi suo componente.
- Ogni macchina possiede lo stesso certificato di fabbrica, che può però essere sostituito.
- al momento  esiste un solo modello di macchina da caffè

**Requisiti**  
Il mio ipotetico cliente vuole queste funzionalità:
- Monitoraggio in real time di ogni macchina
- Comando da remoto di ogni macchina
- Gestione della vendita dell'usato e la gestione dei dati relativi
- Aggiornamento firmware 
- Manutenzione predittiva
- Aggiunta di nuovi modelli al parco macchine

### Assegnazione macchine all'utente

L'utente registrato inserisce l'identificatore della macchina per riscattarla, in qualsiasi momento: prima che la macchina vada online (la riga pending viene riservata e l'ownership nasce al provisioning) oppure dopo (la macchina già provisionata senza intestatario passa a lui). Una macchina riscattata da un altro utente non è ottenibile; l'assegnazione resta comunque possibile da admin.

Nota per un ambiente di produzione: l'identificatore non è un nome scelto dall'utente, ma un id univoco della macchina, ad esempio quello stampato su un QR code apposto sul corpo della macchina; l'utente lo scansiona o lo digita, il flusso non cambia.

## Infrastruttura 

## Architettura
![infrastruttura](/mds/src/infrastruttura.jpeg)

Lo schema sopra è l'architettura di riferimento a fine esercizio. Lo stato attuale differisce per tre punti, sufficienti così ai fini dell'esercizio:

- **Frontend e backend**: lo schema prevede CloudFront + S3, WAF + API Gateway, EC2 in ASG dietro load balancer; per l'esercizio girano in locale (Vite + NestJS sul laptop, proxy `/api`).
- **Postgres**: lo schema prevede RDS Proxy; per l'esercizio l'accesso è diretto (istanza pubblica, trade-off documentato in `infrastructure/readme.md`).
- **Provisioning**: lo schema non mostra il gate di onboarding (claim certificate, template fleet, Lambda hook): è implementato e attivo, vedi `infrastructure/readme.md`.

## Percorso di sviluppo

| Sprint | Tema | Dettaglio e decisioni |
|---|---|---|
| 1 | Telemetria: emulatore, invio, salvataggio e consultazione | [Sprint 1](/mds/sprint01.md) |
| 2 | Onboarding, digital twin e console frontend | [Sprint 2](/mds/sprint02.md) |
| 3 | Gestione utenze: Cognito, ruoli admin/user, ownership macchine | [Sprint 3](/mds/sprint03.md) |
| 4 | Refactoring dichiarato di tutte le aree + vendita dell'usato e dati collegati | [Sprint 4](/mds/sprint04.md) |
| 5 | Manutenzione predittiva: usura, archivio S3+Athena, statistiche, descale | [Sprint 5](/mds/sprint05.md) |

## Decisioni tecniche

Il progetto tiene traccia del delle scelte attraverso  un **README di sprint**.  
Ognuno ha una tabella con tutte le decisioni rilevanti e le moticazioni.

## Uso dell'AI
Il codice è stato generato con l'AI, definendo vincoli espliciti da parte mia, e imponendo le scelte tecniche prese.

## Stack
Per la parte non infrastrutturale ho deciso di utilizzare linguaggi e componenti che conosco già in modo da poter comprendere nel dettaglio il codice e prendere decisioni con cognizione di causa:
- TypeScript 
  - NestJS 
  - Vue 3
- PostgreSQL
- DynamoDB

## Avvio
Il progetto si prefigge di essere pull and play nei limiti del possibile.
Ogni componente ha un readme con le istruzioni per l'avvio.
