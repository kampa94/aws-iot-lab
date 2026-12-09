// Shadow: riporta lo stato del dispositivo e applica i delta "desired".
// Usa il client shadow dell'SDK sulla connessione MQTT condivisa.

import {mqtt, iotshadow} from 'aws-iot-device-sdk-v2';
import {Shadow, ShadowDelta, ShadowDeltaHandler, ShadowState} from './types';
import {errorMessage} from './errors';

function isRecord(value: unknown): value is ShadowDelta {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createShadow(
    connection: mqtt.MqttClientConnection,
    deviceId: string
): Shadow {
    const client = new iotshadow.IotShadowClient(connection);

    async function subscribe(onDelta: ShadowDeltaHandler): Promise<void> {
        await client.subscribeToShadowDeltaUpdatedEvents(
            {thingName: deviceId},
            mqtt.QoS.AtLeastOnce,
            (error, event) => {
                if (error) {
                    console.error('[shadow] errore delta:', error.toString());
                    return;
                }
                const eventState: unknown = event?.state;
                if (eventState !== undefined && eventState !== null && !isRecord(eventState)) {
                    console.error(`[shadow] delta non valido per ${deviceId}: atteso un oggetto`);
                    return;
                }
                const delta: ShadowDelta = isRecord(eventState) ? eventState : {};
                console.log(`[shadow] delta desired: ${JSON.stringify(delta)}`);
                // Il client SDK non attende il callback: aggancio sempre la rejection.
                void Promise.resolve()
                    .then(() => onDelta(delta))
                    .catch((callbackError: unknown) => {
                        console.error(`[shadow] errore applicazione delta per ${deviceId}: ${errorMessage(callbackError)}`);
                    });
            }
        );
        console.log('[shadow] sottoscritto ai delta');
    }

    async function publish(reportState: ShadowState): Promise<void> {
        await client.publishUpdateShadow(
            {
                thingName: deviceId,
                state: {reported: reportState},
            },
            mqtt.QoS.AtLeastOnce
        );
        console.log(`[shadow] reported: ${JSON.stringify(reportState)}`);
    }

    return {subscribe, publish};
}
