// Shadow: riporta lo stato del dispositivo e applica i delta "desired".
// Usa il client shadow dell'SDK sulla connessione MQTT condivisa.

import {mqtt, iotshadow} from 'aws-iot-device-sdk-v2';
import {Shadow, ShadowState} from './types';

export function createShadow(
    connection: mqtt.MqttClientConnection,
    deviceId: string,
    onDelta: (delta: Record<string, unknown>) => void
): Shadow {
    const client = new iotshadow.IotShadowClient(connection);

    async function subscribe(): Promise<void> {
        await client.subscribeToShadowDeltaUpdatedEvents(
            {thingName: deviceId},
            mqtt.QoS.AtLeastOnce,
            (error, event) => {
                if (error) {
                    console.error('[shadow] errore delta:', error.toString());
                    return;
                }
                const delta = (event && event.state) || {};
                console.log(`[shadow] delta desired: ${JSON.stringify(delta)}`);
                onDelta(delta as Record<string, unknown>);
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

    return {subscribe: subscribe, publish};
}
