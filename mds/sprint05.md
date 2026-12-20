# Sprint 5

1. manutenzione predittiva: contatori di usura, avvisi e archivio dati lungo
2. pipeline archivio: telemetrie oltre il TTL DynamoDB, interrogabili
3. statistiche nel frontend con dati veri: contatori, avvisi, storico
4. comando di manutenzione `descale` che chiude il loop warning → intervento

Lo sprint 4 l'aveva preparato: contatori conservati al reset "servono alla predittiva",
telemetrie che restano alla vendita, StatisticsView reintroducibile "coi grafici veri".

## Usura in emulatore (prima area, test densi)

Contatori di vita macchina, coerenti con la scelta dello sprint 4: dati della macchina, non
dell'utente, quindi sopravvivono a factory reset e cambio di intestatario.
- `boilerOnMs`: tempo cumulativo di caldaia accesa (heating, ready, brewing). Non si azzera
  mai, nemmeno con la decalcificazione: è una proprietà fisica della caldaia.
- `waterPumpedMlTotal`: acqua erogata, sommata al completamento di ogni espresso.
- `brewsSinceDescale`: espressi dall'ultima decalcificazione, azzerato da `descale`.

Soglie nel `config.json` (`machine.maintenance`, opzionale, default `descaleBrews` 200,
`boilerServiceHours` 1000): il modello di macchina decide quando è ora, non il cloud.
Al superamento la telemetria porta il warning (`descale_due`, `boiler_service_due`) come
stato in ogni payload, e un evento one-shot `maintenance_warning` annuncia la soglia appena
attraversata. Un restore oltre soglia non riannuncia: lo stato non è una notizia.

"Predittiva" dichiarata onesta: soglie + contatori, niente ML. Il vantaggio vero è il dato
grezzo per-machine, collected per costruzione.

Snapshot retrocompatibile: i file scritti prima dei contatori si ripristinano con zeri;
valori presenti ma corrotti sono rifiutati. Test: 156 → 180.

## Archivio: Firehose pianificato, S3 diretto imposto dal provider

Il piano era Kinesis Firehose → S3 (buffering, batching, gzip). L'account AWS
dell'esercizio non può sottoscriverlo: ogni chiamata, anche `ListDeliveryStreams`,
risponde `SubscriptionRequiredException`. Whitelist di servizi tipica degli account
sandbox: S3, Glue, Athena passano, Firehose no. Decisione documentata nei README e qui:
azione `s3` diretta nella topic rule, un oggetto per messaggio, key
`telemetry/ingest_date=<data>/<uuid>.json`. Al volume dell'esercizio il trade-off è
irrilevante; su un account normale il blocco `firehose` sostituisce l'azione senza
toccare il resto.

La data nella key l'ha insegnata il provider, in tre passi:
1. gli alias del SELECT non esistono nei substitution template dell'azione S3:
   `${ingestDate}` rendeva vuoto anche con il campo nel payload;
2. `parse_time` a tre argomenti non è valida nell'IoT SQL (campo assente dal payload) e
   `substring` ha semantia start/end inattesa (`"026--"`);
3. `${parse_time("yyyy-MM-dd", timestamp())}` — la funzione sul timestamp di processamento —
   è la forma che funziona: partizione per data di ingest, coerente col significato che
   dava Firehose.

Glue + Athena partition projection sul prefisso `ingest_date`: niente crawler, niente
Lambda di refresh, IaC pura. Le colonne Glue sono dichiarate minuscole: il SerDe OpenX
mappa i campi camelCase del payload sulle colonne in modo case-insensitive.

Alarm console-only, scelta esplicita: `temperature-overheating` (Maximum della metrica
già pubblicata dalla rule, 2 periodi su 5 min) e `telemetry-silent` (SampleCount con
missing data = breaching: la flotta non pubblica). Nessuna SNS: verifica in console
durante lo smoke.

## Backend: manutenzione letta, non calcolata

Le soglie vivono nel modello di macchina (emulatore): duplicarle nel backend per
derivare gli stati sarebbe una seconda fonte di verità. Il device calcola e pubblica
`warnings` in ogni telemetria; `GET /devices/:id/maintenance` normalizza i contatori
dall'ultima telemetria. Item pre-sprint 5 (senza contatori) rispondono con zeri: la
lettura della storia non fallisce.

`GET /devices/:id/telemetry/archive`: stessa forma dell'aggregazione DynamoDB
(`from`, `to`, `bucket`), sorgente Athena sull'archivio S3: finestre oltre i 30 giorni
di TTL. SQL costruito da un builder puro con escaping dei literal; l'IoT dei comandi è
lo stesso del twin (Jwt + ownership). Configurazione `TELEMETRY_ARCHIVE_*`
tutto-o-niente: parziale blocca l'avvio, assente disabilita le rotte con 503.

L'e2e vero ha corretto il builder due volte, entrambe errori che i test con client
finto non potevano vedere: Athena engine v3 rifiuta gli identificatori backquoted
(doppio apice) e non registra `unix_timestamp` (vale
`TO_UNIXTIME(FROM_ISO8601_TIMESTAMP(...))`). La query live ora torna bucket corretti.
Test: 95 → 100.

## Frontend: Statistiche, la reintroduzione promessa

`StatisticsView` su `/statistiche`: pannello manutenzione (contatori, avvisi, timestamp
di rilevazione) + storico archivio con bucket 1 ora/1 giorno/personalizzato. Il grafico
non è un componente nuovo: `bucketBars` era già un helper condiviso in `charts.ts`
dalla sprint 4, la view lo consuma come la dashboard — correzione rispetto al piano,
che prevedeva l'estrazione.

`descale` in Comandi come checkbox one-shot accanto a `brew`: warning nella vista
Statistiche, intervento in Comandi, contatore azzera al delta applicato. Il reported
guadagna i tre contatori. Test: 19 → 21.

## Smoke e2e

REPL emulatore → MQTT → rule: DynamoDB riceve l'item con contatori e warnings, S3
riceve l'oggetto sotto `ingest_date=2026-12-20/`, Athena risponde SUCCEEDED con
bucket allineati, alarm in stato OK in console. Il one-shot CLI resta in racing col
connect (publish prima della connessione): lo smoke usa il REPL, che connette prima
dei comandi.

## Fuori scope, dichiarato

Firmware OTA, deploy AWS (EC2/ASG/ALB, CloudFront, WAF), CI/CD — sprint separato per
decisione esplicita —, rotazione certificati, ML vero, notifiche SNS.
