const test = require('node:test');
const assert = require('node:assert/strict');

const {parseArgs, runSetShadow} = require('../dist/argsParser');

test('parser CLI: costruisce il desired condiviso', () => {
    assert.deepEqual(
        parseArgs(['--setpoint', '20', '--stato', 'cool', '--led', 'true', '--fan', 'false']),
        {
            help: false,
            desired: {
                led: true,
                fan: false,
                thermostat: {setpoint: 20, state: 'cool'},
            },
        }
    );
});

test('parser CLI: rileva valori mancanti anche prima di un altro flag', () => {
    assert.throws(() => parseArgs(['--fan']), /valore mancante per --fan/);
    assert.throws(
        () => parseArgs(['--fan', '--led', 'true']),
        /valore mancante per --fan/
    );
});

test('parser CLI: rifiuta duplicati e valori non validi', () => {
    assert.throws(
        () => parseArgs(['--led', 'true', '--led', 'false']),
        /flag duplicato: --led/
    );
    assert.throws(() => parseArgs(['--setpoint', 'Infinity']), /valore non valido/);
    assert.throws(() => parseArgs(['--stato', 'warm']), /off\|cool\|heat/);
    assert.throws(() => parseArgs(['--led', 'yes']), /atteso true\|false/);
    assert.throws(() => parseArgs(['--sconosciuto', '1']), /flag non riconosciuto/);
});

test('parser CLI: riconosce --help senza caricare la configurazione', () => {
    assert.deepEqual(parseArgs(['--help']), {help: true});
    assert.throws(() => parseArgs(['--help', '--fan', 'true']), /non è combinabile/);

    const originalLog = console.log;
    const output = [];
    console.log = (...args) => output.push(args.join(' '));
    try {
        assert.equal(runSetShadow(['--help']), 0);
    } finally {
        console.log = originalLog;
    }
    assert.match(output.join('\n'), /Uso: npm run start -- \[flag\]/);
});

test('runSetShadow restituisce errore invece di terminare il processo', () => {
    const originalError = console.error;
    console.error = () => {};
    try {
        assert.equal(runSetShadow([]), 1);
    } finally {
        console.error = originalError;
    }
});
