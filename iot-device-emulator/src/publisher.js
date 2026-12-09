// Publisher telemetria: "mock" stampa su console, "aws" pubblica via MQTT su IoT Core.
// Il publisher aws carica aws-iot-device-sdk-v2 solo quando serve: la modalità mock
// funziona anche senza npm install.

function createMockPublisher() {
    return {
        async publish(topic, payload) {
            console.log(`[mock] ${topic} ${JSON.stringify(payload)}`);
        },
        async close() {
        },
    };
}

function createAwsPublisher(awsConfig, deviceId) {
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

    const connection = new mqtt.MqttClient().new_connection(config);

    return {
        async start() {
            await connection.connect();
            console.log('[aws] connessione IoT Core stabilita');
        },
        async publish(topic, payload) {
            await connection.publish(topic, JSON.stringify(payload), mqtt.QoS.AtLeastOnce);
            console.log(`[aws] ${topic} ${JSON.stringify(payload)}`);
        },
        async close() {
            await connection.disconnect();
        },
    };
}

function createPublisher(config) {
    if (config.mode !== 'aws') {
        return Promise.resolve(createMockPublisher());
    }
    if (!config.aws || !config.aws.endpoint) {
        throw new Error('mode "aws" richiede aws.endpoint in config.json');
    }
    const publisher = createAwsPublisher(config.aws, config.deviceId);
    return publisher.start().then(() => publisher);
}

module.exports = {
    createPublisher,
};
