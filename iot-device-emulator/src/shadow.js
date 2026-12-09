// Shadow: riporta lo stato del dispositivo e applica i delta "desired".
// Usa il client shadow dell'SDK sulla connessione MQTT condivisa.

function createShadow(connection, deviceId, onDelta) {
    const { mqtt, iotshadow } = require('aws-iot-device-sdk-v2');
    const client = new iotshadow.IotShadowClient(connection);

    async function start() {
        await client.subscribeToShadowDeltaUpdatedEvents(
            { thingName: deviceId },
            mqtt.QoS.AtLeastOnce,
            (error, event) => {
                if (error) {
                    console.error('[shadow] errore delta:', error.toString ? error.toString() : error);
                    return;
                }
                const delta = (event && event.state) || {};
                console.log(`[shadow] delta desired: ${JSON.stringify(delta)}`);
                onDelta(delta);
            }
        );
        console.log('[shadow] sottoscritto ai delta');
    }

    async function report(reportState) {
        await client.publishUpdateShadow(
            {
                thingName: deviceId,
                state: { reported: reportState },
            },
            mqtt.QoS.AtLeastOnce
        );
        console.log(`[shadow] reported: ${JSON.stringify(reportState)}`);
    }

    return { start, report };
}

module.exports = {
    createShadow,
};
