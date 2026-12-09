// Publisher telemetria: "mock" stampa su console, "aws" pubblica via MQTT su IoT Core.
// La connessione MQTT è unica e condivisa: telemetria e shadow la usano insieme.

function createMockPublisher() {
    return {
        async publish(topic, payload) {
            console.log(`[mock] ${topic} ${JSON.stringify(payload)}`);
        },
        async close() {
        },
    };
}

function createMqttConnection(awsConfig, deviceId) {
    // Require lazy: attivo solo in mode "aws".
    const {mqtt, iot} = require('aws-iot-device-sdk-v2');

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
            .with_certificate_authority_from_path(null, awsConfig.certs.caPath)
            .build();

    return new mqtt.MqttClient().new_connection(config);
}

function createAwsPublisher(connection) {
    const {mqtt} = require('aws-iot-device-sdk-v2');
    return {
        async publish(topic, payload) {
            await connection.publish(topic, JSON.stringify(payload), mqtt.QoS.AtLeastOnce);
            console.log(`[aws] ${topic} ${JSON.stringify(payload)}`);
        },
        async close() {
            await connection.disconnect();
        },
    };
}

// Ritorna { publisher, connection }: connection è null in mock mode,
// il shadow è attivo solo con una connessione reale.
async function createPublisher(config) {
    if (config.mode !== 'aws') {
        return {publisher: createMockPublisher(), connection: null};
    }
    if (!config.aws || !config.aws.endpoint) {
        throw new Error('mode "aws" richiede aws.endpoint in config.json');
    }
    const connection = createMqttConnection(config.aws, config.deviceId);
    await connection.connect();
    console.log('[aws] connessione IoT Core stabilita');
    return {publisher: createAwsPublisher(connection), connection};
}

module.exports = {
    createPublisher,
};
