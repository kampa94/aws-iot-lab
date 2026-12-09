const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {validateConfig} = require('../dist/config');

const CONFIG_DIR = '/progetto';
const ENV = {AWS_IOT_ENDPOINT: 'example-ats.iot.eu-west-1.amazonaws.com'};

function rawConfig(mode = 'aws') {
    return {
        deviceId: 'ac-01',
        intervalMs: 5000,
        mode,
        topic: 'devices/{deviceId}/data',
        aws: {
            port: 8883,
            certs: {
                certificatePath: 'certs/aws.certs',
                privateKeyPath: 'certs/private.key',
                caPath: 'certs/AmazonRootCA1.pem',
            },
        },
    };
}

test('config aws: valida e risolve i certificati rispetto al file', () => {
    const config = validateConfig(rawConfig(), ENV, CONFIG_DIR);

    assert.equal(config.mode, 'aws');
    assert.equal(config.aws.endpoint, ENV.AWS_IOT_ENDPOINT);
    assert.equal(config.aws.certs.certificatePath, path.resolve(CONFIG_DIR, 'certs/aws.certs'));
    assert.equal(config.aws.certs.privateKeyPath, path.resolve(CONFIG_DIR, 'certs/private.key'));
    assert.equal(config.aws.certs.caPath, path.resolve(CONFIG_DIR, 'certs/AmazonRootCA1.pem'));
});

test('config mock: aws è opzionale e un blocco esistente resta compatibile', () => {
    const withoutAws = rawConfig('mock');
    delete withoutAws.aws;
    const minimal = validateConfig(withoutAws, {}, CONFIG_DIR);
    assert.equal(minimal.mode, 'mock');
    assert.equal('aws' in minimal, false);

    const withAws = validateConfig(rawConfig('mock'), {}, CONFIG_DIR);
    assert.equal(withAws.mode, 'mock');
    assert.equal(withAws.aws.endpoint, '');
    assert.equal(withAws.aws.certs.caPath, path.resolve(CONFIG_DIR, 'certs/AmazonRootCA1.pem'));
});

test('config aws: endpoint e blocco aws sono obbligatori', () => {
    assert.throws(
        () => validateConfig(rawConfig(), {}, CONFIG_DIR),
        /AWS_IOT_ENDPOINT/
    );

    const missingAws = rawConfig();
    delete missingAws.aws;
    assert.throws(
        () => validateConfig(missingAws, ENV, CONFIG_DIR),
        /config\.aws è obbligatorio/
    );
});

test('config: rifiuta campi principali non validi', () => {
    const cases = [
        ['deviceId', (raw) => { raw.deviceId = '   '; }, /config\.deviceId/],
        ['intervalMs zero', (raw) => { raw.intervalMs = 0; }, /config\.intervalMs/],
        ['intervalMs frazionario', (raw) => { raw.intervalMs = 1.5; }, /config\.intervalMs/],
        ['topic senza placeholder', (raw) => { raw.topic = 'devices/data'; }, /placeholder \{deviceId\}/],
        ['topic con due placeholder', (raw) => { raw.topic = '{deviceId}/{deviceId}'; }, /esattamente un placeholder/],
        ['porta zero', (raw) => { raw.aws.port = 0; }, /config\.aws\.port/],
        ['porta oltre il massimo', (raw) => { raw.aws.port = 65536; }, /config\.aws\.port/],
        ['certificato mancante', (raw) => { delete raw.aws.certs.caPath; }, /config\.aws\.certs\.caPath/],
    ];

    for (const [name, mutate, expected] of cases) {
        const raw = rawConfig();
        mutate(raw);
        assert.throws(() => validateConfig(raw, ENV, CONFIG_DIR), expected, name);
    }
});
