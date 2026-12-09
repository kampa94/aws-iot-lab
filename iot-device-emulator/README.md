# iot-device-emulator

Emulatore di dispositivo IoT (sensore ambiente). Genera telemetria sample e la pubblica:

- `mode: "mock"` — stampa il payload su console, nessuna dipendenza richiesta.
- `mode: "aws"` — pubblica via MQTT verso AWS IoT Core, richiede certificati.

## Uso

```bash
npm start
```

Esempio di output (mock):

```
[mock] devices/sensor-01/data {"deviceId":"sensor-01","timestamp":"2026-12-09T10:00:00.000Z","temperatura":22.31,"umidita":48.2,"batteria":99.98,"fw":"1.0.0"}
```

Config in `config.json`:

| Campo | Descrizione |
|---|---|
| `deviceId` | Identificativo del dispositivo |
| `intervalMs` | Intervallo tra letture |
| `mode` | `"mock"` o `"aws"` |
| `topic` | Template topic, `{deviceId}` sostituito a runtime |
| `aws.endpoint` | Endpoint IoT Core (console AWS → Settings) |
| `aws.certs` | Percorsi dei tre file PEM in `certs` |

## Collegamento ad AWS IoT Core

1. `npm install` (necessario solo per mode `"aws"`).
2. Nella console AWS IoT Core: crea una thing, un certificato X.509 e una policy con `iot:Connect` e `iot:Publish` sul topic. Allega certificato e policy alla thing.
3. Scarica i tre file PEM in `certs` con i nomi di `aws.certs` in `config.json`.
4. In `config.json`: imposta `mode: "aws"` e `aws.endpoint`.
5. `npm start`.

Il dispositivo pubblica su `devices/{deviceId}/data` con QoS 1.

Payload: `deviceId`, `timestamp` (ISO 8601), `temperatura` (°C), `umidita` (%), `batteria` (%), `fw`.

## Vincoli della policy IoT Core

La policy creata con Terraform (`aws_iot_policy.device`) impone:

- `deviceId` deve coincidere con il nome della thing (`thing_name` in Terraform, default `sensor-01`): il clientId è uguale a `deviceId`.
- Topic publish: `devices/{deviceId}/data` (la regola IoT `devices/+/data` inoltra a Lambda e poi su DynamoDB).
- Topic subscribe: `devices/{deviceId}/commands`.
