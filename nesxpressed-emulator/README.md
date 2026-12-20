# nExpressed Emulator

Emulatore locale e deterministico di una macchina da caffè espresso **nExpressed**.

La documentazione di questo README resta in italiano. API, identificatori, comandi, campi di configurazione e telemetria, messaggi runtime ed esempi di output sono in inglese.

## Stato: versione base 0.1.0

La versione base è funzionante e include:

- dominio caffè con stati `off`, `heating`, `ready` e `brewing`;
- risorse acqua e caffè, temperatura del boiler e contatore degli espresso completati;
- orchestrazione applicativa condivisa e telemetria JSON su console;
- CLI non interattiva con Commander;
- REPL interattivo con simulazione temporale e telemetria periodica;
- configurazione JSON validata;
- telemetria opzionale su AWS IoT Core via MQTT QoS 0;
- classic Device Shadow con comandi desired e one-shot `brew` e `reset`;
- persistenza opzionale dello snapshot macchina su file JSON;
- fleet provisioning by claim con certificato unico per dispositivo salvato in `certs/device/<deviceId>/`;
- certificato statico di fabbrica con controlli crittografici reali sul dispositivo e sulla CA;
- test di dominio, applicazione, CLI, configurazione, certificati, composizione, scheduler e adattatore IoT con connessione simulata.

> ⚠️ **Avvertenza importante sulla sicurezza**
>
> Le fixture di questo progetto servono **solo a scopo dimostrativo e locale**. Non usare mai questo emulatore, i suoi certificati o le sue chiavi contro AWS reale, in produzione o in qualsiasi ambiente non isolato.
>
> La chiave privata del certificato di fabbrica è **condivisa, statica e pubblica nel repository**: chiunque ne disponga può impersonare il dispositivo. Trattala come materiale pubblico di test, mai come segreto.
>
> Il progetto non stabilisce connessioni TLS con le fixture di fabbrica. Solo la modalità `aws` della telemetria e il comando `provision` aprono connessioni MQTT TLS verso AWS IoT Core. Il provisioning autentica la prima connessione con il claim certificate in `certs/claim/` e la telemetria usa il certificato unico del dispositivo salvato in `certs/device/<deviceId>/`. Claim, chiavi e certificati per dispositivo sono segreti reali e non vanno mai committati.

## Requisiti

- Node.js **>= 22.12.0**, requisito anche di Commander 15.1;
- npm, incluso con Node.js.

Le dipendenze runtime sono **Commander.js** e, per la sola modalità `aws` della telemetria, **aws-iot-device-sdk-v2**. Non esistono framework di dependency injection o database. Il vincolo è dichiarato in `package.json` nel campo `engines.node`.

## Installazione

```bash
npm install
```

Il progetto non esegue script di generazione dei certificati durante installazione, build o avvio.

## Build e test

```bash
npm run build
npm test
```

La build pulisce `dist/` e compila TypeScript CommonJS per ES2022. Sono attivi, tra gli altri, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` e `noEmitOnError`.

I test usano `node:test` sui file compilati. Coprono transizioni e tick parziali, consumi atomici, errori di dominio e parsing, REPL senza timer reali, configurazione, fixture crittografiche e composizione one-shot senza `process.exit`. Coprono inoltre la configurazione immutabile condivisa, la validità temporale della CA, help e versione senza composition root, intervalli multipli maturati in un tick e cleanup SIGINT tramite scheduler iniettabile.

## Avvio non interattivo

Gli argomenti dopo `--` vengono passati alla CLI:

```bash
npm start -- --help
npm start -- --version
npm start -- status
npm start -- power-on
npm start -- power-off
npm start -- brew --beverage espresso
npm start -- refill-water --amount 250
npm start -- refill-coffee --amount 20
npm start -- descale
npm start -- provision --device-id nesxpressed-device-0001
```

Le opzioni brevi restano `-b` per `--beverage`, `-q` per `--amount` e `-d` per `--device-id`.

Ogni comando pubblica su stdout una riga JSON con `timestamp`, `event`, `state`, `waterMl`, `coffeeG`, `temperatureC`, `espressosBrewed`, i contatori di manutenzione (`boilerOnMs`, `waterPumpedMlTotal`, `brewsSinceDescale`) e gli avvisi attivi (`warnings`). In modalità `aws` l'identità del device viaggia nel topic MQTT e nel clientId, non nel payload. Gli errori attesi vanno su stderr senza stack trace. Help e versione terminano con codice 0; errori di parsing e dominio terminano con codice 1.

Esempio di `status` con la configurazione fornita:

```json
{"timestamp":"2026-12-10T12:08:22.946Z","event":"status","state":"off","waterMl":750,"coffeeG":200,"temperatureC":20,"espressosBrewed":0,"boilerOnMs":0,"waterPumpedMlTotal":0,"brewsSinceDescale":0,"warnings":[]}
```

Esempio di `brew --beverage espresso`:

```json
{"timestamp":"2026-12-10T12:08:23.726Z","event":"brew_completed","state":"ready","waterMl":720,"coffeeG":192,"temperatureC":93,"espressosBrewed":1,"boilerOnMs":10301,"waterPumpedMlTotal":30,"brewsSinceDescale":1,"warnings":[]}
```

Il timestamp cambia a ogni esecuzione. Le quantità mostrate derivano dallo stato realmente raggiunto, non da un messaggio predefinito.

Gli eventi pubblicati sono `status`, `power_on`, `power_off`, `brew_completed`, `water_refilled`, `coffee_refilled`, `factory_reset`, `periodic`, `maintenance_warning` e `descale_completed`.

### Contatori di manutenzione

La macchina accumula dati di vita, coerenti con la vendita dell'usato dello
sprint 4: sono dati della macchina, non dell'utente, quindi sopravvivono al
factory reset e al cambio di intestatario.

- `boilerOnMs`: tempo cumulativo di caldaia accesa (heating, ready, brewing);
  non si azzera mai, nemmeno con la decalcificazione.
- `waterPumpedMlTotal`: acqua erogata cumulativa, sommata al completamento di
  ogni espresso.
- `brewsSinceDescale`: espressi dall'ultima decalcificazione; si azzera con il
  comando `descale`.

Le soglie vivono in `machine.maintenance` del `config.json` (sezione
opzionale, default `{"descaleBrews": 200, "boilerServiceHours": 1000}`). Al
superamento di una soglia la telemetria porta il warning corrispondente in
`warnings` (`descale_due`, `boiler_service_due`) e viene pubblicato un evento
one-shot `maintenance_warning` per ogni nuova soglia attraversata; il warning
resta poi come stato in ogni payload finché la manutenzione non lo spegne. Il
comando `descale` azzera `brewsSinceDescale`, spegne `descale_due` e pubblica
`descale_completed`.

### Help e versione senza composizione runtime

`--help`, `-h`, `--version`, `-V`, `help [command]` e gli help di comando come `brew --help` vengono gestiti da un programma Commander statico prima del composition root. Di conseguenza terminano con codice 0 anche se `config.json` è assente o un certificato è scaduto. L'output viene prodotto una sola volta.

Il programma statico non possiede handler vuoti: un tentativo di eseguire un comando senza composizione runtime viene rifiutato. I comandi operativi continuano a richiedere configurazione e certificati validi.

### Ciclo `brew` deterministico

Il comando one-shot `brew` completa tutto il ciclo:

1. accende la macchina se è `off`;
2. avanza il riscaldamento fino a 93 °C con tick espliciti;
3. verifica le risorse e avvia l'espresso;
4. avanza di 3000 ms simulati fino al completamento;
5. pubblica lo stato finale e il contatore aggiornato.

Non ci sono attese reali: i millisecondi sono avanzati nel dominio in modo deterministico. In modalità one-shot non viene avviato alcun timer. Gli altri comandi pubblicano lo snapshot della singola esecuzione; per esempio `power-on` termina nello stato `heating` perché non esiste un timer one-shot che lo faccia avanzare ulteriormente.

Senza `persistence.statePath` non esiste persistenza tra processi: ogni invocazione `npm start -- ...` crea una nuova macchina con i valori iniziali di `config.json`. Configurando il percorso, lo stato viene invece ripristinato e salvato come descritto nella sezione **Configurazione**.

Esempio di errore di dominio, con codice di uscita 1:

```text
nesxpressed: [WATER_CAPACITY_EXCEEDED] Water refill rejected: 750 ml + 251 ml exceed the capacity of 1000 ml.
```

Esempio del messaggio di validazione per una quantità non positiva:

```text
nesxpressed: invalid amount: "0". Enter a finite, positive number.
```

## Modalità interattiva

Senza argomenti viene avviato il REPL:

```bash
npm start
```

Sono disponibili gli stessi comandi della modalità one-shot, più:

- `help`, per mostrare l'aiuto senza uscire;
- `exit`, per chiudere la sessione;
- Ctrl+C, per chiudere tramite `SIGINT`;
- EOF, per chiudere dopo avere completato le righe già ricevute.

Il REPL riutilizza la stessa factory Commander e gli stessi handler applicativi. Una sola istanza `CoffeeMachine` è condivisa per tutta la sessione, quindi accensione, riscaldamento, ricariche ed erogazioni mantengono il proprio stato.

Un unico timer nell'adattatore interattivo chiama `advance(tickMs)`. Dopo ogni `telemetryIntervalMs` simulato pubblica un evento `periodic`. Se un tick copre più intervalli, un ciclo `while` li pubblica tutti e conserva il resto: con `tickMs` pari a 12000 e `telemetryIntervalMs` pari a 5000 vengono pubblicati due eventi e restano 2000 ms accumulati. Il comando interattivo `brew` usa comunque il ciclo deterministico immediato descritto sopra.

Le righe sono elaborate in coda; gli errori di comando non chiudono il REPL. Timer e readline vengono rilasciati a uscita, EOF e SIGINT. Nei test uno `IntervalScheduler` iniettabile verifica tick, pubblicazioni e cleanup senza timer reali.

Verifica non bloccante con input scripted:

```bash
printf 'status\nexit\n' | npm start
```

## Configurazione

Il file predefinito è `config.json` nella radice del progetto. La configurazione viene caricata e validata prima della creazione del dominio. I percorsi dei tre PEM e `persistence.statePath` sono risolti rispetto alla directory del file di configurazione, non rispetto alla working directory del processo.

Valori forniti:

| Campo | Valore | Significato |
| --- | ---: | --- |
| `deviceId` | `nesxpressed-device-0001` | Identità logica separata dal certificato |
| `telemetryIntervalMs` | `5000` | Intervallo della telemetria periodica interattiva |
| `machine.ambientTemperatureC` | `20` | Temperatura iniziale e dopo spegnimento |
| `machine.targetTemperatureC` | `93` | Temperatura operativa |
| `machine.heatingRateCPerSecond` | `10` | Incremento per secondo simulato |
| `machine.waterCapacityMl` | `1000` | Capienza serbatoio |
| `machine.coffeeCapacityG` | `250` | Capienza contenitore |
| `machine.initialWaterMl` | `750` | Acqua all'avvio del processo |
| `machine.initialCoffeeG` | `200` | Caffè all'avvio del processo |
| `espressoRecipe.waterMl` | `30` | Acqua consumata all'avvio dell'erogazione |
| `espressoRecipe.coffeeG` | `8` | Caffè consumato all'avvio dell'erogazione |
| `espressoRecipe.durationMs` | `3000` | Durata simulata dell'erogazione |
| `machine.maintenance.descaleBrews` | `200` | Soglia espressi per il warning `descale_due`; sezione opzionale |
| `machine.maintenance.boilerServiceHours` | `1000` | Soglia ore caldaia per `boiler_service_due`; sezione opzionale |
| `simulation.tickMs` | `1000` | Passo del timer interattivo |
| `persistence.statePath` | assente | Percorso dello snapshot JSON; se assente la persistenza è disabilitata |
| `telemetry.mode` | `console` | Destinazione della telemetria: `console` (default) o `aws` |
| `telemetry.topic` | `devices/{deviceId}/telemetry` | Topic MQTT; `{deviceId}` viene interpolato a ogni pubblicazione |
| `telemetry.endpoint` | `null` | Endpoint IoT Core, obbligatorio solo con `telemetry.mode` uguale a `aws`; se assente si usa la variabile `AWS_IOT_ENDPOINT` |
| `certs.factory.certificate` | `certs/factory/device.crt` | Certificato dispositivo |
| `certs.factory.privateKey` | `certs/factory/device.key` | Chiave privata demo |
| `certs.factory.ca` | `certs/factory/ca.crt` | CA demo firmataria |
| `provisioning.provisioningTemplate` | `nexpressed-fleet-provisioning` | Template Fleet Provisioning |
| `provisioning.claimCertPath` | `certs/claim/cert.pem` | Certificato claim per la prima connessione |
| `provisioning.claimKeyPath` | `certs/claim/key.pem` | Chiave privata claim, non versionata |
| `provisioning.rootCAPath` | `certs/aws/AmazonRootCA1.pem` | Root CA Amazon per TLS |
| `provisioning.deviceCertsDir` | `certs/device` | Directory con una cartella per dispositivo |

Tutti i numeri devono essere finiti e positivi. `simulation.tickMs` e `telemetryIntervalMs` devono inoltre essere interi compresi tra 1 e 2147483647, limite applicato sia durante il caricamento sia all'avvio diretto del REPL. Le quantità iniziali non possono superare le rispettive capienze; la ricetta non può richiedere più risorse della capienza e il target deve essere maggiore della temperatura ambiente. `deviceId` e percorsi devono essere stringhe non vuote. `telemetry.mode` accetta solo `console` o `aws`; con `aws` l'endpoint è obbligatorio, dal file o da `AWS_IOT_ENDPOINT`, e il topic può usare solo il segnaposto `{deviceId}`. Gli errori indicano campo e valore non validi. Se `telemetry` o `provisioning` sono assenti valgono i valori predefiniti, quindi la modalità `console` resta invariata. I cinque campi di `provisioning` sono tutti opzionali e accettano gli stessi default della tabella. Se `persistence` o `persistence.statePath` sono assenti la persistenza resta disabilitata; quando presente, `statePath` deve essere una stringa non vuota.

`CoffeeMachine` copia e congela la configurazione, inclusa la ricetta, e la espone in sola lettura tramite `machine.configuration`. `CoffeeService` legge esclusivamente questa stessa configurazione: non riceve un secondo oggetto che potrebbe disallinearsi dalla macchina.

### Persistenza opzionale dello stato

Per abilitare lo snapshot JSON aggiungere al file di configurazione:

```json
{
  "persistence": {
    "statePath": "state/machine.json"
  }
}
```

All'avvio, un file valido sostituisce i valori iniziali di `config.json` con `state`, `waterMl`, `coffeeG`, `temperatureC`, `espressosBrewed`, `remainingBrewTimeMs` e i contatori di manutenzione `boilerOnMs`, `waterPumpedMlTotal`, `brewsSinceDescale`. In questo modo sopravvivono al restart sia il contatore di vita sia un'erogazione interattiva ancora in corso. Uno snapshot scritto da una build precedente (senza contatori di manutenzione) viene ripristinato con i contatori a zero; valori presenti ma corrotti sono rifiutati. Un file mancante è il primo avvio normale e la macchina parte dai valori configurati senza alcun avviso; un JSON non valido o uno snapshot incompatibile producono un avviso con prefisso `nesxpressed: persistence:` e la macchina riparte dai valori configurati, senza interrompere l'avvio.

Ogni mutazione applicativa salva sincronamente lo snapshot: comandi CLI, tick che modificano davvero lo stato e factory reset. Il JSON corrente viene confrontato con l'ultimo salvataggio, quindi i tick senza cambiamenti non riscrivono il file. Non esiste un salvataggio on-exit: il teardown CRT con connessione MQTT viva ha un rumore nativo noto e la persistenza deve già essere avvenuta sul percorso di ogni mutazione.

## Fleet provisioning

Il provisioning segue il flusso **Fleet Provisioning by Claim** di AWS IoT: la macchina non nasce con un certificato proprio, ma con un claim certificate condiviso, autorizzato dalla sola claim policy a chiedere un certificato unico.

### Prerequisiti

1. Applica la Terraform in `infrastructure/`: crea claim certificate, claim policy e template `nexpressed-fleet-provisioning` (tipo `FLEET_PROVISIONING`, parametro `ThingName`, policy inline che consente la pubblicazione su `devices/${iot:Connection.ThingName}/telemetry`).
2. Copia il claim certificate dagli output Terraform nei percorsi di `config.json`:

   ```bash
   mkdir -p certs/claim
   terraform -chdir=../infrastructure output -raw claim_certificate_pem > certs/claim/cert.pem
   terraform -chdir=../infrastructure output -raw claim_private_key > certs/claim/key.pem
   ```

3. Scarica la Root CA Amazon nel percorso configurato (`provisioning.rootCAPath`):

   ```bash
   mkdir -p certs/aws
   curl -sS https://www.amazontrust.com/repository/AmazonRootCA1.pem > certs/aws/AmazonRootCA1.pem
   ```

4. Endpoint: imposta `telemetry.endpoint` in `config.json` oppure esporta la variabile d'ambiente:

   ```bash
   export AWS_IOT_ENDPOINT="$(terraform -chdir=../infrastructure output -raw iot_endpoint)"
   ```

`certs/claim/` e `certs/device/` sono in `.gitignore`: claim e certificati per dispositivo sono segreti reali e non vanno mai committati.

### Comando e flusso

```bash
npm start -- provision --device-id nesxpressed-device-0001
```

Il comando apre una connessione MQTT TLS con il claim certificate e un clientId casuale `claim-<uuid>`: il claim non è attaccato a nessuna thing, quindi non può usare il deviceId come clientId. Tramite il servizio `iotidentity` dell'SDK esegue due fasi:

1. **CreateKeysAndCertificate**: subscribe ai topic `$aws/certificates/create/json/accepted` e `/rejected`, poi publish della richiesta. AWS risponde con certificato PEM, chiave privata e certificate ownership token.
2. **RegisterThing**: subscribe ai topic `$aws/provisioning-templates/<template>/provision/json/accepted` e `/rejected`, poi publish con `{templateName, certificateOwnershipToken, parameters: {ThingName: <deviceId>}}`. Il template crea la thing e le attacca la policy inline.

Ogni risposta `rejected` diventa un errore chiaro con status code, error code e messaggio di AWS; ogni fase scade dopo 30 secondi. Un rifiuto `403 AccessDenied` di `RegisterThing` indica il gate on-board: il dispositivo non è in `onboard_list` o è già claimed, quindi la lista va verificata con il backend/l'operatore o nei log CloudWatch della Lambda `nexpressed-onboard-hook`. Il `--device-id` accetta solo lettere, cifre, `:`, `_` e `-` perché diventa sia il `ThingName` sia il nome della cartella dei certificati. Le due fasi usano QoS 1, a differenza della telemetria fire-and-forget.

In caso di successo il comando stampa la thing registrata e salva il materiale unico del dispositivo:

- `certs/device/<deviceId>/cert.pem`
- `certs/device/<deviceId>/private.key.pem`

Dopo il provisioning, per pubblicare la telemetria su AWS imposta `telemetry.mode` su `aws` in `config.json` (o punta `telemetry.endpoint` alla variabile `AWS_IOT_ENDPOINT`) e usa un `deviceId` coerente con quello provisionato.

Il comando non sovrascrive un dispositivo già provisionato: se `certs/device/<deviceId>/cert.pem` esiste, termina con un errore esplicito. Per riprovisionare occorre rimuovere manualmente la directory del dispositivo, disattivare o revocare il vecchio certificato in AWS (`aws iot update-certificate --certificate-id <id> --new-status INACTIVE`) ed eventualmente eliminare la thing (`aws iot delete-thing --thing-name <deviceId>`). Non esiste un flag `--force`.

## Connessione AWS IoT Core

La telemetria può essere pubblicata su AWS IoT Core oltre che sulla console. La modalità predefinita resta `console`: con `"mode": "console"` nulla cambia rispetto alle versioni precedenti.

Con `"mode": "aws"` l'emulatore carica il certificato unico del dispositivo da `certs/device/<deviceId>/`, dove lo ha salvato `provision`. Il `clientId` e il topic usano il `deviceId` di `config.json`, così la policy inline del template può legare `iot:Connect` e la pubblicazione al nome della thing. Se i file non esistono, la composizione e i comandi restano validi: è solo l'adattatore AWS, al tentativo di connessione, a scrivere su stderr l'errore con il comando esatto da eseguire e a scartare la telemetria:

```text
nesxpressed: aws iot: Device certificate for "nesxpressed-device-0001" not found: looked for ".../certs/device/nesxpressed-device-0001/cert.pem" and ".../certs/device/nesxpressed-device-0001/private.key.pem". Run the provisioning command first: npm start -- provision --device-id nesxpressed-device-0001
```

Il flusso operativo è quindi: `provision --device-id <deviceId>` una volta, poi `telemetry.mode` su `aws` e i comandi normali:

```bash
npm start -- status
```

L'adattatore `AwsIotTelemetryPublisher` usa il builder mTLS dell'SDK con `cert.pem`, `private.key.pem` e la Root CA configurata in `provisioning.rootCAPath`, porta 8883 e `clientId` uguale a `deviceId`. Il dominio e il composition root restano indipendenti dall'SDK.

La pubblicazione è **fire-and-forget con QoS 0** (`mqtt.QoS.AtMostOnce`): nessun buffer, nessun retry, nessuna coda e nessuna attesa del chiamante. Di conseguenza:

- la telemetria emessa prima che la connessione sia pronta viene scartata con un avviso breve su stderr;
- un errore di publish produce un avviso breve su stderr e il messaggio va perso;
- se la connessione cade, i messaggi vengono scartati finché l'SDK non riconnette; dopo la riconnessione la pubblicazione riprende;
- l'avvio non attende la rete. Al termine del comando one-shot o del REPL la connessione viene chiusa, attendendo solo gli invii già in corso.

Con un singolo comando one-shot la connessione può non essere ancora pronta: la telemetria viene scartata con un avviso. Per una pubblicazione continua usare il REPL, che mantiene la connessione per tutta la sessione.

## Device Shadow e factory reset

In modalità `aws` l'emulatore si collega al classic Device Shadow e applica i delta desired `power`, `waterMl`, `coffeeG` e i comandi one-shot `brew`, `reset` e `descale`. Dopo ogni delta pubblica lo snapshot `reported`; i one-shot vengono anche cancellati da `desired` con valore `null`, così non vengono ripetuti alla riconnessione. Un desired ancora presente mentre il device è offline viene applicato durante il resync iniziale. Il `descale` via shadow è la controparte cloud del comando CLI: azzera `brewsSinceDescale` e spegne l'avviso `descale_due`.

Il factory reset si richiede esclusivamente via shadow, senza un comando CLI dedicato:

```json
{
  "state": {
    "desired": {
      "reset": true
    }
  }
}
```

Il reset spegne la macchina, abortisce un'eventuale erogazione in corso, azzera `waterMl` e `coffeeG`, riporta `temperatureC` al valore ambiente e pubblica l'evento `factory_reset`. `espressosBrewed` resta invariato perché è un contatore di vita macchina, utile alla manutenzione predittiva e alla garanzia. L'acknowledgement pubblica `desired: null`, cioè cancella l'intera sezione desired: ogni comando cloud pendente (`power`, `waterMl`, `coffeeG`) diventa stante nel momento in cui la macchina viene resettata e non deve sopravvivere per essere riapplicato al delta successivo. Comandi presenti nello stesso delta del reset vengono ignorati.

## Regole del dominio

- L'accensione parte da `off` ed entra in `heating`; ripeterla mentre la macchina è accesa è una no-op.
- Il boiler cresce solo tramite tick e viene limitato al target. A target raggiunto lo stato diventa `ready`.
- L'erogazione parte solo da `ready`. Una seconda richiesta durante `brewing` viene rifiutata.
- Acqua e caffè sono controllati prima di qualsiasi mutazione e consumati una sola volta all'avvio.
- Il contatore cresce soltanto quando il tempo residuo arriva a zero; lo stato finale è `ready`. Al completamento crescono anche `waterPumpedMlTotal` e `brewsSinceDescale`.
- Il tempo di caldaia accesa (`boilerOnMs`) si accumula in ogni stato acceso (heating, ready, brewing) e non si azzera mai.
- La decalcificazione azzera solo `brewsSinceDescale`; il factory reset conserva tutti i contatori di vita.
- Le soglie di manutenzione vivono nella configurazione; il dominio espone i warning derivati, il servizio li pubblica come stato in ogni payload e come evento one-shot al primo attraversamento.
- Spegnimento e ricariche durante l'erogazione vengono rifiutati; il factory reset la abortisce invece e conserva il contatore di vita.
- Lo spegnimento è idempotente da `off` e riporta il boiler alla temperatura ambiente.
- Le ricariche devono essere finite, positive e contenute nella capienza. Un errore lascia lo stato invariato.
- Gli snapshot sono oggetti congelati e di sola lettura. Gli errori di dominio espongono codici stabili e messaggi inglesi.

## Certificato statico di fabbrica

Sono versionate esattamente queste fixture statiche:

- `certs/factory/device.crt`
- `certs/factory/device.key`
- `certs/factory/ca.crt`

Non esistono script di generazione e non viene generato materiale crittografico a runtime. All'avvio l'adattatore usa `node:crypto` e `X509Certificate` per verificare:

1. presenza e parsing dei tre PEM;
2. `validFrom` e `validTo` del certificato dispositivo rispetto a un clock iniettabile;
3. `validFrom` e `validTo` del certificato CA, con errori specifici `CA_NOT_YET_VALID` e `CA_EXPIRED`;
4. corrispondenza tra chiave privata e chiave pubblica del certificato;
5. firma del certificato dispositivo tramite la CA configurata.

Il caricatore restituisce solo metadati pubblici `fingerprintSha256`, `subject`, `issuer`, `validFrom` e `validTo`. Non registra né restituisce la chiave privata. Il `deviceId` resta configurato separatamente e non viene dedotto dal certificato.

## Architettura

```text
src/
├── application/
│   └── coffee-service.ts          # CliHandler, DTO comandi e orchestrazione
├── certificates/
│   └── factory-certificate.ts     # Adattatore X509 e metadati sicuri
├── cli/
│   ├── execution.ts               # Exit code ed errori senza process.exit
│   ├── interactive.ts             # Routing REPL, readline e scheduler
│   └── program.ts                 # Factory Commander statica e runtime
├── config/
│   └── configuration.ts           # Lettura, validazione e path assoluti
├── domain/
│   ├── errors.ts                  # Errori tipizzati
│   └── coffee-machine.ts          # Aggregato puro, deterministico e configurazione unica
├── persistence/
│   └── machine-state-store.ts     # Restore e salvataggio sincrono dello snapshot JSON
├── provisioning/
│   ├── device-certificates.ts     # Percorsi dei PEM per dispositivo e hint al comando
│   └── fleet-provisioning.ts      # Flusso iotidentity: CreateKeysAndCertificate + RegisterThing
├── shadow/
│   ├── aws-shadow-client.ts       # Adattatore iotshadow dell'SDK
│   └── device-shadow.ts           # Delta desired, one-shot e stato reported
├── telemetry/
│   ├── aws-iot-publisher.ts       # Adattatore MQTT QoS 0 verso IoT Core
│   ├── console-publisher.ts       # Adattatore JSON Lines
│   └── telemetry.ts               # DTO e porta di pubblicazione
├── composition.ts                 # Composition root
├── index.ts                       # Help statico, selezione modalità e main
└── clock.ts                       # Porta clock e implementazione di sistema
```

Il dominio non importa CLI, filesystem, console, timer o AWS. `CliHandler`, `BrewOptions` e `RefillOptions` risiedono in `application`; `cli/program.ts` importa questi tipi, mentre `application` non importa mai la CLI. La porta di telemetria isola la destinazione degli eventi. Il composition root costruisce configurazione, certificato, aggregato, servizio, publisher e factory CLI; i comandi non creano dipendenze sparse.

## Limiti intenzionali

- La telemetria cloud è solo MQTT QoS 0, senza buffer o retry; i comandi remoti usano il classic Device Shadow.
- Il provisioning usa solo il flusso CreateKeysAndCertificate: nessun flusso CSR, nessuna rotazione dei certificati.
- La telemetria risolve il certificato dal `deviceId` di `config.json`: un `--device-id` diverso in `provision` richiede un `deviceId` coerente per la pubblicazione.
- Le fixture di fabbrica non vengono mai usate per connessioni TLS reali.
- Solo espresso; nessuna bevanda con latte o ricette multiple.
- Nessun modello di pressione, macinatura, manutenzione, guasti hardware o raffreddamento graduale.
- Nessuna simulazione di concorrenza distribuita o di più dispositivi nella stessa sessione.
- Certificati condivisi non adatti ad autenticazione reale o produzione.
