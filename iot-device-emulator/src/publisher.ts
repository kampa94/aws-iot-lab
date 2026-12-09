// Publisher telemetria: "mock" stampa su console, "aws" pubblica via MQTT su IoT Core.
// La connessione MQTT è unica e condivisa: telemetria e shadow la usano insieme.

import {iot, mqtt} from 'aws-iot-device-sdk-v2';
import {AwsConfig, Config, Payload, IPublisher} from './types';

export interface Connected {
    publisher: IPublisher;
    // Null in mock mode: il shadow è attivo solo con una connessione reale.
    connection: mqtt.MqttClientConnection | null;
}

function createMockPublisher(): IPublisher {
    return {
        async publish(topic: string, payload: Payload): Promise<void> {
            console.log(`[mock] ${topic} ${JSON.stringify(payload)}`);
        },
        async close(): Promise<void> {
        },
    };
}

function createMqttConnection(awsConfig: AwsConfig, deviceId: string): mqtt.MqttClientConnection {
    const config =
        iot.AwsIotMqttConnectionConfigBuilder.new_mtls_builder_from_path(
            awsConfig.certs.certificatePath,
            awsConfig.certs.privateKeyPath
        )
            .with_endpoint(awsConfig.endpoint)
            .with_port(awsConfig.port || 8883)
            // Il clientId deve coincidere con il nome della thing: la policy
            // IoT Core permette iot:Connect solo per client/$${iot:Connection.Thing.ThingName}.
            .with_client_id(deviceId)
            .with_clean_session(false)
            .with_certificate_authority_from_path(undefined, awsConfig.certs.caPath)
            .build();

    return new mqtt.MqttClient().new_connection(config);
}

function createAwsPublisher(connection: mqtt.MqttClientConnection): IPublisher {
    return {
        async publish(topic: string, payload: Payload): Promise<void> {
            await connection.publish(topic, JSON.stringify(payload), mqtt.QoS.AtLeastOnce);
            console.log(`[aws] ${topic} ${JSON.stringify(payload)}`);
        },
        async close(): Promise<void> {
            await connection.disconnect();
        },
    };
}

export async function createPublisher(config: Config): Promise<Connected> {
    if (config.mode !== 'aws') {
        return {publisher: createMockPublisher(), connection: null};
    }
    if (!config.aws || !config.aws.endpoint) {
        throw new Error("mode \"aws\" richiede AWS_IOT_ENDPOINT (file .env o variabile d'ambiente)");
    }
    const connection = createMqttConnection(config.aws, config.deviceId);
    await connection.connect();
    console.log('[aws] connessione IoT Core stabilita');
    return {publisher: createAwsPublisher(connection), connection};
}
