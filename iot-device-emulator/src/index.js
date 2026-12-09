// Entry point: legge config.json, avvia publisher e loop telemetria.

const fs = require('fs');
const path = require('path');

const { FW_VERSION, createState, nextSample } = require('./telemetry');
const { createPublisher } = require('./publisher');

function loadConfig() {
  const configPath = path.join(__dirname, '..', 'config.json');
  return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
}

function resolveTopic(topicTemplate, deviceId) {
  return topicTemplate.replace('{deviceId}', deviceId);
}

function buildPayload(deviceId, sample) {
  return {
    deviceId,
    timestamp: new Date().toISOString(),
    temperatura: sample.temperatura,
    umidita: sample.umidita,
    batteria: sample.batteria,
    fw: FW_VERSION,
  };
}

async function main() {
  const config = loadConfig();
  const state = createState();
  const topic = resolveTopic(config.topic, config.deviceId);
  const publisher = await createPublisher(config);

  console.log(
    `Emulatore avviato: device=${config.deviceId} mode=${config.mode} ` +
    `topic=${topic} interval=${config.intervalMs}ms`
  );

  let running = true;
  process.on('SIGINT', () => {
    running = false;
    publisher.close().catch(() => {}).finally(() => process.exit(0));
  });

  while (running) {
    const payload = buildPayload(config.deviceId, nextSample(state));
    try {
      await publisher.publish(topic, payload);
    } catch (err) {
      console.error(`Errore publish: ${err.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, config.intervalMs));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
