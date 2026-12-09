# iot-device-emulator

Emulatore di condizionatore IoT (sensore ambiente + attuatori: led, fan, termostato). Genera telemetria sample e la pubblica:

- `mode: "mock"` — stampa il payload su console, nessuna dipendenza richiesta. Shadow disattivo.
- `mode: "aws"` — pubblica via MQTT verso AWS IoT Core e usa il Device Shadow.

## Uso

Progetto in TypeScript: `npm run start` compila (`tsc` → `dist/`) e avvia. Serve Node ≥ 22 (`--env-file-if-exists`). Senza argomenti esegue il loop di telemetrie; con argomenti aggiorna il desired dello shadow.

```bash
npm install
npm run start          # compila + loop telemetrie
npm run start -- --setpoint 20 --stato cool --fan true   # aggiorna il desired
npm run build          # solo compilazione
```

Esempio di output (mock):

```
[mock] devices/ac-01/data {"deviceId":"ac-01","timestamp":"2026-12-09T10:00:00.000Z","temperatura":26.1,"umidita":55.5,"batteria":99.99,"led":false,"fan":false,"thermostat":{"setpoint":22,"state":"off"},"fw":"1.1.0"}
```

Config in `config.json`:

| Campo | Descrizione |
|---|---|
| `deviceId` | Identificativo del dispositivo |
| `intervalMs` | Intervallo tra letture |
| `mode` | `"mock"` o `"aws"` |
| `topic` | Template topic, `{deviceId}` sostituito a runtime |
| `aws.certs` | Percorsi dei tre file PEM in `certs` |

L'endpoint IoT Core non sta in `config.json`: sta in `.env`, insieme alla region. `npm run start` carica `.env` con `--env-file-if-exists`:

- `AWS_IOT_ENDPOINT` — endpoint IoT Core (console AWS → IoT Core → Settings).
- `AWS_REGION` — region per la AWS CLI (es. `eu-west-1`).

Template: `cp .env.example .env`.

## Collegamento ad AWS IoT Core

1. `npm install` (necessario solo per mode `"aws"`).
2. Nella console AWS IoT Core: crea una thing, un certificato X.509 e una policy con `iot:Connect` e `iot:Publish` sul topic. Allega certificato e policy alla thing.
3. Scarica i tre file PEM in `certs` con i nomi di `aws.certs` in `config.json`.
4. In `config.json`: imposta `mode: "aws"`.
5. `cp .env.example .env`, poi imposta `AWS_IOT_ENDPOINT` con l'endpoint IoT Core (console AWS → Settings) e `AWS_REGION` con la region (es. `eu-west-1`).
6. `npm run start`.

Il dispositivo pubblica su `devices/{deviceId}/data` con QoS 1.

Payload: `deviceId`, `timestamp` (ISO 8601), `temperatura` (°C), `umidita` (%), `batteria` (%), `led`, `fan`, `termostato` (`setpoint`, `stato` = off/cool/heat), `fw`.

## Device Shadow

L'emulatore applica i delta `state.desired` ricevuti dal cloud e riporta in `state.reported` solo quando un delta viene applicato. Il termostato modifica la temperatura simulata: con `state: "cool"` l'ambiente scende verso il setpoint (il `fan` accelera lo scambio).

Settare un desired (es. accendi cooling):

```bash
npm run start -- --setpoint 20 --stato cool --fan true
```

In alternativa, la stessa operazione con la AWS CLI (i comandi eseguiti a mano richiedono `AWS_REGION` nell'ambiente, o il flag `--region`):

```bash
aws iot-data update-thing-shadow --thing-name ac-01 \
  --cli-binary-format raw-in-base64-out \
  --payload '{"state":{"desired":{"thermostat":{"setpoint":20,"state":"cool"},"fan":true}}}' \
  /dev/null
```

Leggere lo stato riportato:

```bash
aws iot-data get-thing-shadow --thing-name ac-01 /dev/stdout | jq .state.reported
```

Cancellare i desired per fermare il condizionatore:

```bash
aws iot-data delete-thing-shadow --thing-name ac-01 /dev/null   # cancella tutto il shadow
```

## Vincoli della policy IoT Core

La policy creata con Terraform (`aws_iot_policy.device`) impone:

- `deviceId` deve coincidere con il nome della thing (`thing_name` in Terraform, default `ac-01`): il clientId è uguale a `deviceId`.
- Topic publish: `devices/{deviceId}/data` (la regola IoT `devices/+/data` inoltra a Lambda e poi su DynamoDB).
- Topic shadow: `$aws/things/{thing}/shadow/update/*` (publish, subscribe, receive).
