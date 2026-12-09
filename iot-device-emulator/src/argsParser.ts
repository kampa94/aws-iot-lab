// Aggiornamento del Device Shadow (state.desired) via AWS CLI.
// Invocato da index.ts quando `npm run start` riceve argomenti.
// Non usa il client SDK: delega alla AWS CLI, che usa le proprie credenziali/region.
import {spawnSync} from "node:child_process";
import {loadConfig} from "./utils";
import {THERMOSTAT_STATES, thermostatState} from "./types";

const USAGE = [
    "Uso: npm run start -- [flag]",
    "",
    "Flag:",
    "  --setpoint <number>        setpoint del termostato",
    "  --stato <off|cool|heat>    stato del termostato",
    "  --led <true|false>         stato del led",
    "  --fan <true|false>         stato della ventola",
    "",
    "Esempio:",
    "  npm run start -- --setpoint 20 --stato cool --fan true",
].join("\n");

interface Desired {
    led?: boolean;
    fan?: boolean;
    thermostat?: {
        setpoint?: number;
        state?: thermostatState;
    };
}

function fail(msg: string): never {
    console.error(`Errore: ${msg}`);
    console.error(USAGE);
    process.exit(1);
}

function parseBool(flag: string, valore: string | undefined): boolean {
    if (valore === "true") {
        return true;
    }
    if (valore === "false") {
        return false;
    }
    fail(`valore non valido per ${flag}: ${valore ?? "(mancante)"} (atteso true|false)`);
}

function parseNum(flag: string, valore: string | undefined): number {
    const num = Number(valore);
    if (valore === undefined || valore.trim() === "" || !Number.isFinite(num)) {
        fail(`valore non valido per ${flag}: ${valore ?? "(mancante)"}`);
    }
    return num;
}

function parseEnum<T extends string>(
    flag: string,
    valore: string | undefined,
    ammessi: readonly T[],
): T {
    if (valore === undefined || !ammessi.includes(valore as T)) {
        fail(`valore non valido per ${flag}: ${valore ?? "(mancante)"} (atteso ${ammessi.join("|")})`);
    }
    return valore as T;
}

function parseArgs(argv: string[]): Desired {
    if (argv.length === 0) {
        fail("nessun flag fornito");
    }

    const desired: Desired = {};
    for (let i = 0; i < argv.length; i += 2) {
        const flag = argv[i];
        const valore = argv[i + 1];
        switch (flag) {
            case "--setpoint":
                desired.thermostat = {...desired.thermostat, setpoint: parseNum(flag, valore)};
                break;
            case "--stato":
                desired.thermostat = {...desired.thermostat, state: parseEnum(flag, valore, THERMOSTAT_STATES)};
                break;
            case "--led":
                desired.led = parseBool(flag, valore);
                break;
            case "--fan":
                desired.fan = parseBool(flag, valore);
                break;
            default:
                fail(`flag non riconosciuto: ${flag}`);
        }
    }
    return desired;
}

function updateShadow(deviceId: string, payload: string): number {
    const comando = [
        "aws", "iot-data", "update-thing-shadow",
        "--cli-binary-format", "raw-in-base64-out",
        "--thing-name", deviceId,
        "--payload", payload,
        "/dev/null",
    ];
    console.log(`Eseguo: ${comando.join(" ")}`);

    if (!process.env.AWS_REGION) {
        console.error("[change] AWS_REGION non impostata: aws CLI può fallire con NoRegion");
    }

    const risultato = spawnSync(comando[0], comando.slice(1), {stdio: "inherit"});
    return risultato.status ?? 1;
}

export function runSetShadow(argv: string[]): void {
    const desired = parseArgs(argv);
    const config = loadConfig();
    const payload = JSON.stringify({state: {desired}});

    if (config.mode === "mock") {
        console.log(payload);
        return;
    }

    const status = updateShadow(config.deviceId, payload);
    if (status === 0) {
        console.log(`desired aggiornato per ${config.deviceId}`);
    }
    process.exit(status);
}