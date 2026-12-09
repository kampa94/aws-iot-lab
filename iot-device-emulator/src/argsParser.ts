// Aggiornamento del Device Shadow (state.desired) via AWS CLI.
// Invocato da index.ts quando `npm run start` riceve argomenti.
// Non usa il client SDK: delega alla AWS CLI, che usa le proprie credenziali/region.
import {spawnSync} from 'node:child_process';
import {loadConfig} from './config';
import {Config, DesiredState, isThermostatState, THERMOSTAT_STATES, ThermostatState} from './types';
import {errorMessage} from './errors';

const AWS_CLI_TIMEOUT_MS = 30_000;
const USAGE = [
    'Uso: npm run start -- [flag]',
    '',
    'Flag:',
    '  --setpoint <number>        setpoint del termostato',
    '  --stato <off|cool|heat>    stato del termostato',
    '  --led <true|false>         stato del led',
    '  --fan <true|false>         stato della ventola',
    '  --help                     mostra questo messaggio',
    '',
    'Ogni flag può comparire una sola volta.',
    '',
    'Esempio:',
    '  npm run start -- --setpoint 20 --stato cool --fan true',
].join('\n');

const FLAGS = ['--setpoint', '--stato', '--led', '--fan'] as const;
type Flag = typeof FLAGS[number];

export type ParsedArgs =
    | {help: true}
    | {help: false; desired: DesiredState};

function isFlag(value: string): value is Flag {
    return (FLAGS as readonly string[]).includes(value);
}

function readValue(argv: string[], index: number, flag: Flag): string {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
        throw new Error(`valore mancante per ${flag}`);
    }
    return value;
}

function parseBool(flag: Flag, value: string): boolean {
    if (value === 'true') return true;
    if (value === 'false') return false;
    throw new Error(`valore non valido per ${flag}: ${value} (atteso true|false)`);
}

function parseNum(flag: Flag, value: string): number {
    const num = Number(value);
    if (value.trim() === '' || !Number.isFinite(num)) {
        throw new Error(`valore non valido per ${flag}: ${value}`);
    }
    return num;
}

function parseState(flag: Flag, value: string): ThermostatState {
    if (!isThermostatState(value)) {
        throw new Error(`valore non valido per ${flag}: ${value} (atteso ${THERMOSTAT_STATES.join('|')})`);
    }
    return value;
}

export function parseArgs(argv: string[]): ParsedArgs {
    if (argv.length === 1 && argv[0] === '--help') return {help: true};
    if (argv.length === 0) throw new Error('nessun flag fornito');

    const desired: DesiredState = {};
    const seen = new Set<Flag>();
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        if (flag === undefined) continue;
        if (flag === '--help') throw new Error('--help non è combinabile con altri flag');
        if (!isFlag(flag)) throw new Error(`flag non riconosciuto: ${flag}`);
        if (seen.has(flag)) throw new Error(`flag duplicato: ${flag}`);
        seen.add(flag);

        const value = readValue(argv, i, flag);
        i++;
        switch (flag) {
            case '--setpoint':
                desired.thermostat = {...desired.thermostat, setpoint: parseNum(flag, value)};
                break;
            case '--stato':
                desired.thermostat = {...desired.thermostat, state: parseState(flag, value)};
                break;
            case '--led':
                desired.led = parseBool(flag, value);
                break;
            case '--fan':
                desired.fan = parseBool(flag, value);
                break;
        }
    }
    return {help: false, desired};
}

function updateShadow(deviceId: string, payload: string): number {
    if (!process.env.AWS_REGION?.trim()) {
        console.error('[change] AWS_REGION non impostata: richiesta per aggiornare lo shadow con AWS CLI');
        return 1;
    }

    const args = [
        'iot-data', 'update-thing-shadow',
        '--cli-binary-format', 'raw-in-base64-out',
        '--thing-name', deviceId,
        '--payload', payload,
        '/dev/null',
    ];
    console.log(`Eseguo: aws ${args.join(' ')}`);

    const result = spawnSync('aws', args, {
        stdio: 'inherit',
        shell: false,
        timeout: AWS_CLI_TIMEOUT_MS,
    });
    if (result.error) {
        console.error(`[change] errore AWS CLI: ${result.error.message}`);
        return 1;
    }
    if (result.signal) {
        console.error(`[change] AWS CLI terminata dal segnale ${result.signal}`);
        return 1;
    }
    if (result.status === null) {
        console.error('[change] AWS CLI terminata senza exit status');
        return 1;
    }
    return result.status;
}

export function runSetShadow(argv: string[]): number {
    let parsed: ParsedArgs;
    try {
        parsed = parseArgs(argv);
    } catch (error: unknown) {
        console.error(`Errore: ${errorMessage(error)}`);
        console.error(USAGE);
        return 1;
    }

    if (parsed.help) {
        console.log(USAGE);
        return 0;
    }

    let config: Config;
    try {
        config = loadConfig();
    } catch (error: unknown) {
        console.error(`Errore configurazione: ${errorMessage(error)}`);
        return 1;
    }
    const payload = JSON.stringify({state: {desired: parsed.desired}});

    if (config.mode === 'mock') {
        console.log(payload);
        return 0;
    }

    const status = updateShadow(config.deviceId, payload);
    if (status === 0) {
        console.log(`desired aggiornato per ${config.deviceId}`);
    }
    return status;
}
