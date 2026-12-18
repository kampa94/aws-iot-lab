import { iot, mqtt } from "aws-iot-device-sdk-v2";

/** Standard MQTT over TLS port for AWS IoT Core. */
export const AWS_IOT_PORT = 8883;

/** mTLS connection material and identity for an AWS IoT Core MQTT client. */
export interface MtlsConnectionOptions {
  readonly endpoint: string;
  readonly clientId: string;
  readonly certificatePath: string;
  readonly privateKeyPath: string;
  readonly caPath: string;
}

/** Builds an mTLS MQTT connection through the SDK builder. */
export function createMtlsConnection(
  options: MtlsConnectionOptions,
): mqtt.MqttClientConnection {
  const config = iot.AwsIotMqttConnectionConfigBuilder.new_mtls_builder_from_path(
    options.certificatePath,
    options.privateKeyPath,
  )
    .with_endpoint(options.endpoint)
    .with_port(AWS_IOT_PORT)
    .with_client_id(options.clientId)
    .with_certificate_authority_from_path(undefined, options.caPath)
    .build();
  return new mqtt.MqttClient().new_connection(config);
}
