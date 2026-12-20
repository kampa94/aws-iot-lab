# nExpressed Infrastructure

Infrastructure as code della piattaforma nExpressed: Terraform con provider
AWS `~> 5.0`, regione `eu-west-1`. Contiene claim certificate, template di
Fleet Provisioning con pre-provisioning hook, topic rule verso DynamoDB e
archivio S3, istanza Postgres, user pool Cognito e i secret in Secrets Manager.

## Layout

```text
infrastructure/
├── main.tf          # Provider, required versions, data sources (caller identity, endpoint IoT)
├── locals.tf        # Valori condivisi: ARN IoT, nome template, credenziali DB, assume-role policy
├── variables.tf     # Input: region, project, TTL, admin email, engine/class RDS, runtime/timeout Lambda, retention archivio
├── outputs.tf       # Endpoint IoT, claim certificate, nomi tabelle, ARN secret, id Cognito, archivio
├── iot-claim.tf     # Claim certificate/policy e attachment
├── iot-provisioning.tf  # Template fleet, ruolo e hook binding
├── iot-topic-rule.tf    # Topic rule telemetria (DynamoDB, S3 archivio, metriche), ruolo writer, DLQ SQS
├── telemetry-archive.tf # Bucket S3 archivio, Glue database/table, alarm CloudWatch, ruolo writer S3
├── dynamodb.tf      # Tabella telemetria
├── rds.tf           # Istanza Postgres onboard, secret, security group, subnet group
├── lambda.tf        # Lambda onboard-hook, zip, ruolo, permission IoT
├── cognito.tf       # User pool, client, gruppi, admin seed, secret credenziali
└── lambdas/
    └── onboard-hook/  # Sorgente Lambda (CommonJS, no build) con README dedicato
```

Nessun backend remoto: lo state è `terraform.tfstate` locale, ignorato da Git
insieme a `.terraform/`, `*.tfstate`, `*.tfstate.*`, `crash.log` e
`lambdas/*.zip`.

## Prerequisiti e avvio

- Terraform `>= 1.5`.
- Credenziali AWS risolte dalla catena default dell'SDK: il provider dichiara
  solo `region`, nessun `profile`. Variabili d'ambiente o `AWS_PROFILE`
  funzionano senza modifiche.
- Node.js e npm per la zip della Lambda: `data.archive_file.onboard_hook`
  include `node_modules`, quindi prima di ogni `terraform apply` eseguire
  `npm install --omit=dev` in `lambdas/onboard-hook`. Senza, la Lambda fallisce
  con `Cannot find module 'pg'`.

```bash
terraform fmt
terraform validate
terraform plan
terraform apply
```

## Variabili

| Variabile | Default | Uso |
| --- | --- | --- |
| `region` | `eu-west-1` | Regione del provider e degli ARN IoT. |
| `project` | `nexpressed` | Prefisso dei nomi delle risorse e namespace metriche. |
| `telemetry_ttl_days` | `30` | Giorni di TTL della telemetria, usati dalla topic rule per calcolare `expiresAt`. |
| `telemetry_archive_retention_days` | `365` | Giorni prima che S3 espire un oggetto dell'archivio telemetrie. |
| `telemetry_archive_partition_start` | `2026-12-01` | Prima data del range di partition projection Athena (formato `YYYY-MM-DD`). |
| `temperature_alarm_threshold_c` | `105` | Soglia °C dell'alarm di surriscaldamento sulla metrica della rule. |
| `cognito_admin_email` | `admin@nexpressed.local` | Email dell'utente admin seed, anche username del secret. |
| `rds_engine_version` | `16.16` | Versione engine PostgreSQL dell'istanza onboard. |
| `rds_instance_class` | `db.t4g.micro` | Instance class dell'istanza onboard. |
| `lambda_runtime` | `nodejs22.x` | Runtime della Lambda onboard-hook. |
| `lambda_timeout` | `10` | Timeout in secondi della Lambda onboard-hook. |

Nessun `.tfvars` nel repository: i default sono pensati per l'esercizio.

## Inventario risorse

### IoT Core (`iot-claim.tf`, `iot-provisioning.tf`, `iot-topic-rule.tf`)

| Risorsa | Nome | Scopo |
| --- | --- | --- |
| `aws_iot_certificate.claim` | — | Claim certificate attivo per la prima connessione dei device. |
| `aws_iot_policy.claim` | `nexpressed-claim-policy` | Autorizza solo i topic di registrazione. |
| `aws_iot_policy_attachment.claim` | — | Attacca la policy al solo claim certificate. |
| `aws_iam_role.iot_provisioning` | `nexpressed-iot-provisioning` | Provisioning role assunto da `iot.amazonaws.com`. |
| `aws_iam_role_policy_attachment.iot_provisioning` | `service-role/AWSIoTThingsRegistration` | Policy gestita per registrare thing e certificati. |
| `aws_iot_provisioning_template.fleet` | `nexpressed-fleet-provisioning` | Template `FLEET_PROVISIONING`, parametro `ThingName`, policy inline, hook. |
| `aws_iot_topic_rule.telemetry_to_dynamodb` | `nexpressed_telemetry_to_dynamodb` | `FROM 'devices/+/telemetry'` → `PutItem` su DynamoDB, oggetto S3 nell'archivio, metriche CloudWatch; error action sulla DLQ SQS. |
| `aws_sqs_queue.telemetry_dlq` | `nexpressed-telemetry-dlq` | DLQ delle scritture fallite della topic rule. |

La claim policy consente solo `iot:Connect` e publish/receive/subscribe sui
topic `$aws/certificates/create/json` e
`$aws/provisioning-templates/nexpressed-fleet-provisioning/provision/json`
(con suffissi `/json/*`): risorse in forma ARN `topic/...` e filtri
`topicfilter/...`.

La policy inline del template vale solo per i certificati creati con esso:
lega `iot:Connect` e `iot:Publish` a `${iot:Connection.Thing.ThingName}` sui
topic `devices/<thing>/telemetry` e `$aws/things/<thing>/shadow/*`. I device
provisionati prima dell'estensione ai topic shadow mantengono la policy
originale e richiedono la policy addendum `nexpressed-shadow-addendum`
attaccata via CLI.

### Archivio telemetrie (`telemetry-archive.tf`)

| Risorsa | Nome | Scopo |
| --- | --- | --- |
| `aws_s3_bucket.telemetry_archive` | `nexpressed-telemetry-archive-<account>` | Archivio lungo: oggetti JSON sotto `telemetry/ingest_date=<data>/`, SSE-S3, public access block, lifecycle `telemetry_archive_retention_days`. |
| `aws_iam_role.iot_s3_archive_writer` | `nexpressed-iot-s3-archive-writer` | Assunto dalla topic rule per l'azione S3. |
| `aws_iam_role_policy.iot_s3_archive_writer` | — | Solo `s3:PutObject` sul bucket archivio. |
| `aws_glue_catalog_database.telemetry_archive` | `nexpressed_telemetry_archive` | Catalogo per Athena (i nomi Glue rifiutano i trattini). |
| `aws_glue_catalog_table.telemetry_archive` | `telemetry` | Tabella esterna OpenX JSON SerDe, colonne minuscole, partition key `ingest_date`, partition projection (`projection.ingest_date.*`, template `storage.location.template`). |
| `aws_cloudwatch_metric_alarm.temperature_overheating` | `nexpressed-temperature-overheating` | Maximum `temperatureC` > `temperature_alarm_threshold_c` per 2 periodi da 5 min. |
| `aws_cloudwatch_metric_alarm.telemetry_silent` | `nexpressed-telemetry-silent` | `SampleCount` = 0 per 4 periodi da 15 min, missing data = breaching: la flotta non pubblica. |

**Perché S3 diretto e non Firehose.** Il design naturale per l'archivio è una
Kinesis Firehose delivery stream (buffering, batching, gzip), ma l'account AWS
usato per l'esercizio non può sottoscrivere Firehose: ogni chiamata, anche
`ListDeliveryStreams`, risponde
`SubscriptionRequiredException: The AWS Access Key Id needs a subscription
for the service`. È una whitelist di servizi tipica degli account sandbox
didattici: S3, Glue e Athena passano, Firehose no. La topic rule scrive quindi
ogni telemetria direttamente su S3 con l'azione `s3`: la key
`telemetry/ingest_date=${ingestDate}/${newuuid()}.json` usa `ingestDate`,
calcolato nel SQL della rule con `parse_time`, così il prefisso resta
partizionato per data. Trade-off dichiarato: un oggetto piccolo per messaggio,
niente buffering né compressione; al volume dell'esercizio è irrilevante. Su un
account normale la sostituzione è un blocco `firehose` nella rule più la
delivery stream, il resto non cambia.

La tabella Glue usa la partition projection di Athena: le partizioni
`ingest_date` sono derivate dal prefisso S3 al momento della query, senza
crawler Glue né Lambda di refresh. Il range parte da
`telemetry_archive_partition_start` e arriva a `NOW`: data precedente al
default → partizioni invisibili ad Athena finché la variabile non si aggiorna.

### DynamoDB (`dynamodb.tf`, ruolo in `iot-topic-rule.tf`)

| Risorsa | Nome | Scopo |
| --- | --- | --- |
| `aws_dynamodb_table.telemetry` | `nexpressed-telemetry` | Chiavi `deviceId` (S) + `timestamp` (S), `PAY_PER_REQUEST`, TTL su `expiresAt`. |
| `aws_iam_role.iot_dynamodb_writer` | `nexpressed-iot-dynamodb-writer` | Assunto dalla topic rule. |
| `aws_iam_role_policy.iot_dynamodb_writer` | `nexpressed-iot-dynamodb-writer` | `dynamodb:PutItem` sulla tabella, `cloudwatch:PutMetricData`, `sqs:SendMessage` sulla DLQ. |

`expiresAt` non è scritto dai device: lo calcola la topic rule con
`floor(time_to_epoch(timestamp, "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'") / 1000) +
telemetry_ttl_days * 86400`.

### RDS e Secrets Manager (`rds.tf`)

| Risorsa | Nome | Scopo |
| --- | --- | --- |
| `random_password.onboard_db_master` | — | Password master, 32 caratteri. |
| `aws_secretsmanager_secret.onboard_db` | `${var.project}/onboard-db` (`nexpressed/onboard-db`) | Credenziali RDS in JSON: `username`, `password`, `host`, `port`, `dbname`. |
| `aws_secretsmanager_secret_version.onboard_db` | — | Valorizza il secret. |
| `aws_db_subnet_group.onboard` | `nexpressed-onboard` | Subnet della VPC default. |
| `aws_security_group.onboard_db` | `nexpressed-onboard-db` | Ingresso tcp `5432` da `0.0.0.0/0`. |
| `aws_vpc_security_group_ingress_rule.onboard_db_from_internet` | — | La regola di ingresso sopra. |
| `aws_db_instance.onboard` | `nexpressed-onboard` | Postgres `var.rds_engine_version` (`16.16`), `var.rds_instance_class` (`db.t4g.micro`), storage `gp3` 20 GB, database `onboard`, utente `nexpressed_app`, storage criptato, pubblico. |

### Cognito (`cognito.tf`)

| Risorsa | Nome | Scopo |
| --- | --- | --- |
| `aws_cognito_user_pool.users` | `nexpressed-users` | Login via email, MFA off, password policy 12 caratteri. |
| `aws_cognito_user_pool_client.console` | `nexpressed-console` | Senza secret, `ALLOW_USER_PASSWORD_AUTH` + `ALLOW_REFRESH_TOKEN_AUTH`. |
| `aws_cognito_user_group.admins` / `.users` | `admins` / `users` | Gruppi con precedence 1 e 2. |
| `random_password.cognito_admin` | — | Password temporanea dell'admin seed. |
| `aws_secretsmanager_secret.cognito_admin` | `nexpressed/cognito-admin` | JSON `username`, `password`. |
| `aws_secretsmanager_secret_version.cognito_admin` | — | Valorizza il secret. |
| `aws_cognito_user.admin` | `var.cognito_admin_email` | Utente admin seed. |
| `aws_cognito_user_in_group.admin` | — | Admin nel gruppo `admins`. |

I due `explicit_auth_flows` sono dichiarati esplicitamente perché non sono
attivi di default. L'utente seed nasce `FORCE_CHANGE_PASSWORD`: al primo
login Cognito risponde con il challenge `NEW_PASSWORD_REQUIRED`.

### Lambda (`lambda.tf`)

| Risorsa | Nome | Scopo |
| --- | --- | --- |
| `data.archive_file.onboard_hook` | `lambdas/onboard-hook.zip` | Zip da `lambdas/onboard-hook/`, include `node_modules`. |
| `aws_iam_role.onboard_hook` | `nexpressed-onboard-hook` | Ruolo di esecuzione. |
| `aws_iam_role_policy_attachment.onboard_hook_logs` | `service-role/AWSLambdaBasicExecutionRole` | Log base. |
| `aws_iam_role_policy.onboard_hook_secrets` | `read-onboard-db-secret` | Solo `secretsmanager:GetSecretValue` sul secret onboard. |
| `aws_lambda_function.onboard_hook` | `nexpressed-onboard-hook` | `var.lambda_runtime` (`nodejs22.x`), handler `index.handler`, 256 MB, `var.lambda_timeout` (10 s), env `SECRET_ARN` + `DBNAME=onboard`. |
| `aws_lambda_permission.onboard_hook` | `AllowIoTFleetProvisioning` | Invocazione da `iot.amazonaws.com`. |

Il timeout è 10 s ma IoT abbandona l'hook dopo ~5 s: oltre quel tempo il
provisioning fallisce anche se la Lambda poi completa. Comportamento e
schema: [`lambdas/onboard-hook/README.md`](lambdas/onboard-hook/README.md).

## Cablaggio

Dipendenze non ovvie tra le risorse:

- `aws_iot_provisioning_template.fleet` referenzia
  `aws_lambda_function.onboard_hook.arn` come `pre_provisioning_hook`
  (payload version `2020-04-01`).
- `aws_lambda_permission.onboard_hook` usa un `source_arn` costruito come
  stringa (`arn:aws:iot:<region>:<account>:provisioningtemplate/nexpressed-fleet-provisioning`)
  e non il reference al template: il reference creerebbe la dipendenza
  circolare template → permission → template.
- `aws_iot_topic_rule.telemetry_to_dynamodb` assume
  `aws_iam_role.iot_dynamodb_writer` per `PutItem` e
  `aws_iam_role.iot_s3_archive_writer` per l'azione S3; il suo SQL calcola
  `expiresAt` (TTL DynamoDB) e `ingestDate` (partizione dell'archivio).
- `aws_glue_catalog_table.telemetry_archive` referenzia il bucket archivio nei
  parametri di partition projection: il template
  `storage.location.template` replica il prefisso scritto dalla rule.
- `aws_lambda_function.onboard_hook` legge il secret `nexpressed/onboard-db`
  da `SECRET_ARN`: lo stesso secret serve al backend con
  `ONBOARD_DB_SECRET_ARN`.
- `random_password.onboard_db_master` genera la password RDS che finisce solo
  nel secret: nessuna credenziale in chiaro nel codice.
- Lo schema Postgres (`onboard_list`, `device_ownership`) non vive in
  Terraform: lo crea in modo idempotente il bootstrap del backend
  (`backend/src/lib/onboard.ts`). Nessun passo `psql` manuale.
- `data.aws_caller_identity.current` alimenta `source_account` della
  permission; `data.aws_iot_endpoint.data` (`iot:Data-ATS`) alimenta l'output
  `iot_endpoint`.

## Outputs

| Output | Contenuto |
| --- | --- |
| `iot_endpoint` | Endpoint data plane ATS. |
| `claim_certificate_pem` / `claim_private_key` | Materiale del claim certificate (sensitive). |
| `telemetry_table_name` | `nexpressed-telemetry`. |
| `onboard_db_address` | Host dell'istanza RDS. |
| `onboard_db_secret_arn` | ARN del secret `nexpressed/onboard-db`. |
| `cognito_user_pool_id` / `cognito_client_id` | Id del pool e del client. |
| `cognito_admin_password_secret_arn` | Secret con le credenziali dell'admin seed. |
| `onboard_db_port` | Porta dell'istanza RDS onboard. |
| `cognito_group_names` | Nomi dei gruppi Cognito `admins` e `users`. |
| `claim_certificate_id` | Id del claim certificate usato dal fleet provisioning. |
| `telemetry_archive_bucket` | Bucket S3 dell'archivio telemetrie. |
| `telemetry_archive_glue_table` | Database e tabella Glue che espongono l'archivio ad Athena. |

```bash
terraform output -raw iot_endpoint
terraform output -raw claim_certificate_pem > ../nesxpressed-emulator/certs/claim/cert.pem
terraform output -raw claim_private_key     > ../nesxpressed-emulator/certs/claim/key.pem
```

I due PEM sono sensitive: `certs/claim/` è gitignored e non va mai committato.

## Flusso di onboarding

1. Riga `pending` in `onboard_list` per il `ThingName` (seed via backend).
2. `RegisterThing` sul template invoca l'hook prima di creare thing,
   certificato e policy.
3. L'hook porta la riga a `claimed` (`UPDATE ... RETURNING owner`); se
   `owner` non è nullo fa UPSERT su `device_ownership` nella stessa
   transazione. Fail-closed: riga assente o già claimed → provisioning
   rifiutato.

## Trade-off

RDS pubblicamente accessibile (`5432` da `0.0.0.0/0`): scelta deliberata per
l'esercizio, con backend locale senza connettività VPC. In produzione: security
group per IP noti, bastion o VPC endpoint, più RDS Proxy. Coerenti con
l'ambiente dimostrativo anche `multi_az = false`, `backup_retention_period = 0`
e `skip_final_snapshot = true`.
