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
- certificato statico di fabbrica con controlli crittografici reali sul dispositivo e sulla CA;
- test di dominio, applicazione, CLI, configurazione, certificati, composizione, scheduler e adattatore IoT con connessione simulata.

> ⚠️ **Avvertenza importante sulla sicurezza**
>
> Le fixture di questo progetto servono **solo a scopo dimostrativo e locale**. Non usare mai questo emulatore, i suoi certificati o le sue chiavi contro AWS reale, in produzione o in qualsiasi ambiente non isolato.
>
> La chiave privata del certificato di fabbrica è **condivisa, statica e pubblica nel repository**: chiunque ne disponga può impersonare il dispositivo. Trattala come materiale pubblico di test, mai come segreto.
>
> Il progetto non stabilisce connessioni TLS con le fixture di fabbrica. Solo la modalità `aws` della telemetria apre una connessione MQTT TLS verso AWS IoT Core, usando i certificati reali forniti in `certs/aws/`.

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
```

Le opzioni brevi restano `-b` per `--beverage` e `-q` per `--amount`.

Ogni comando pubblica su stdout una riga JSON con `timestamp`, `event`, `state`, `waterMl`, `coffeeG`, `temperatureC` ed `espressosBrewed`. In modalità `aws` l'identità del device viaggia nel topic MQTT e nel clientId, non nel payload. Gli errori attesi vanno su stderr senza stack trace. Help e versione terminano con codice 0; errori di parsing e dominio terminano con codice 1.

Esempio di `status` con la configurazione fornita:

```json
{"timestamp":"2026-12-10T12:08:22.946Z","event":"status","state":"off","waterMl":750,"coffeeG":200,"temperatureC":20,"espressosBrewed":0}
```

Esempio di `brew --beverage espresso`:

```json
{"timestamp":"2026-12-10T12:08:23.726Z","event":"brew_completed","state":"ready","waterMl":720,"coffeeG":192,"temperatureC":93,"espressosBrewed":1}
```

Il timestamp cambia a ogni esecuzione. Le quantità mostrate derivano dallo stato realmente raggiunto, non da un messaggio predefinito.

Gli eventi pubblicati sono `status`, `power_on`, `power_off`, `brew_completed`, `water_refilled`, `coffee_refilled` e `periodic`.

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

**Non esiste persistenza tra processi.** Ogni invocazione `npm start -- ...` crea una nuova macchina con i valori iniziali di `config.json`.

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

Il file predefinito è `config.json` nella radice del progetto. La configurazione viene caricata e validata prima della creazione del dominio. I percorsi dei tre PEM sono risolti rispetto alla directory del file di configurazione, non rispetto alla working directory del processo.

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
| `simulation.tickMs` | `1000` | Passo del timer interattivo |
| `telemetry.mode` | `console` | Destinazione della telemetria: `console` o `aws` |
| `telemetry.topic` | `devices/{deviceId}/telemetry` | Topic MQTT; `{deviceId}` viene interpolato a ogni pubblicazione |
| `telemetry.endpoint` | `null` | Endpoint IoT Core; se assente si usa la variabile `AWS_IOT_ENDPOINT` |
| `certs.factory.certificate` | `certs/factory/device.crt` | Certificato dispositivo |
| `certs.factory.privateKey` | `certs/factory/device.key` | Chiave privata demo |
| `certs.factory.ca` | `certs/factory/ca.crt` | CA demo firmataria |
| `certs.aws.certificate` | `certs/aws/device.crt` | Certificato dispositivo AWS |
| `certs.aws.privateKey` | `certs/aws/device.key` | Chiave privata AWS, non versionata |
| `certs.aws.ca` | `certs/aws/AmazonRootCA1.pem` | Root CA Amazon |

Tutti i numeri devono essere finiti e positivi. `simulation.tickMs` e `telemetryIntervalMs` devono inoltre essere interi compresi tra 1 e 2147483647, limite applicato sia durante il caricamento sia all'avvio diretto del REPL. Le quantità iniziali non possono superare le rispettive capienze; la ricetta non può richiedere più risorse della capienza e il target deve essere maggiore della temperatura ambiente. `deviceId` e percorsi devono essere stringhe non vuote. `telemetry.mode` accetta solo `console` o `aws`; con `aws` l'endpoint è obbligatorio, dal file o da `AWS_IOT_ENDPOINT`, e il topic può usare solo il segnaposto `{deviceId}`. Gli errori indicano campo e valore non validi. Se `telemetry` o `certs.aws` sono assenti valgono i valori predefiniti, quindi la modalità `console` resta invariata.

`CoffeeMachine` copia e congela la configurazione, inclusa la ricetta, e la espone in sola lettura tramite `machine.configuration`. `CoffeeService` legge esclusivamente questa stessa configurazione: non riceve un secondo oggetto che potrebbe disallinearsi dalla macchina.

## Connessione AWS IoT Core

La telemetria può essere pubblicata su AWS IoT Core oltre che sulla console. La modalità predefinita resta `console`: con `"mode": "console"` nulla cambia rispetto alle versioni precedenti.

I certificati AWS non vanno committati: `certs/aws/` è in `.gitignore`. Esportali dagli output Terraform e scarica la Root CA Amazon:

```bash
mkdir -p certs/aws
terraform output -raw certificate_pem > certs/aws/device.crt
terraform output -raw private_key > certs/aws/device.key
curl -sS https://www.amazontrust.com/repository/AmazonRootCA1.pem > certs/aws/AmazonRootCA1.pem
export AWS_IOT_ENDPOINT="$(terraform output -raw iot_endpoint)"
```

Poi imposta `"mode": "aws"` in `config.json`. Se il file contiene anche `"endpoint"`, quel valore ha precedenza sulla variabile d'ambiente. Il comando è lo stesso delle altre modalità:

```bash
npm start -- status
```

L'adattatore `AwsIotTelemetryPublisher` usa il builder mTLS dell'SDK con `device.crt`, `device.key` e `AmazonRootCA1.pem`, porta 8883 e `clientId` uguale a `deviceId`, così la policy IoT può legare `iot:Connect` al nome della thing. Il dominio e il composition root restano indipendenti dall'SDK.

La pubblicazione è **fire-and-forget con QoS 0** (`mqtt.QoS.AtMostOnce`): nessun buffer, nessun retry, nessuna coda e nessuna attesa del chiamante. Di conseguenza:

- la telemetria emessa prima che la connessione sia pronta viene scartata con un avviso breve su stderr;
- un errore di publish produce un avviso breve su stderr e il messaggio va perso;
- se la connessione cade, i messaggi vengono scartati finché l'SDK non riconnette; dopo la riconnessione la pubblicazione riprende;
- l'avvio non attende la rete. Al termine del comando one-shot o del REPL la connessione viene chiusa, attendendo solo gli invii già in corso.

Con un singolo comando one-shot la connessione può non essere ancora pronta: la telemetria viene scartata con un avviso. Per una pubblicazione continua usare il REPL, che mantiene la connessione per tutta la sessione.

## Regole del dominio

- L'accensione parte da `off` ed entra in `heating`; ripeterla mentre la macchina è accesa è una no-op.
- Il boiler cresce solo tramite tick e viene limitato al target. A target raggiunto lo stato diventa `ready`.
- L'erogazione parte solo da `ready`. Una seconda richiesta durante `brewing` viene rifiutata.
- Acqua e caffè sono controllati prima di qualsiasi mutazione e consumati una sola volta all'avvio.
- Il contatore cresce soltanto quando il tempo residuo arriva a zero; lo stato finale è `ready`.
- Spegnimento e ricariche durante l'erogazione vengono rifiutati.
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

- La telemetria cloud è solo MQTT QoS 0: nessun Device Shadow, comando remoto, provisioning o persistenza.
- Le fixture di fabbrica non vengono mai usate per connessioni TLS reali.
- Nessuna persistenza tra processi.
- Solo espresso; nessuna bevanda con latte o ricette multiple.
- Nessun modello di pressione, macinatura, manutenzione, guasti hardware o raffreddamento graduale.
- Nessuna simulazione di concorrenza distribuita o di più dispositivi nella stessa sessione.
- Certificati condivisi non adatti ad autenticazione reale o produzione.
