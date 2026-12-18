import { iotshadow } from "aws-iot-device-sdk-v2";

import type {
  ShadowClientPort,
  ShadowDeltaStream,
} from "./device-shadow";

/** Shared request-response client limits for the classic shadow. */
const SHADOW_CLIENT_OPTIONS = {
  maxRequestResponseSubscriptions: 3,
  maxStreamingSubscriptions: 1,
  operationTimeoutInSeconds: 20,
} as const;

/**
 * Adapts the SDK request-response shadow client to the minimal port used by
 * the device shadow. Loaded lazily: `console` mode never imports this module.
 */
export function createShadowClientPort(
  connection: Parameters<
    typeof iotshadow.IotShadowClientv2.newFromMqtt311
  >[0],
): ShadowClientPort {
  const client = iotshadow.IotShadowClientv2.newFromMqtt311(
    connection,
    SHADOW_CLIENT_OPTIONS,
  );

  return {
    getShadow: (request) => client.getShadow(request),
    // The SDK types do not accept `desired: null`, but the classic shadow
    // protocol does: it is the only way a device can wipe the whole desired
    // section (factory reset acknowledgement).
    updateShadow: (request) =>
      client.updateShadow(
        request as Parameters<typeof client.updateShadow>[0],
      ),
    createDeltaStream: (config): ShadowDeltaStream => {
      const stream = client.createShadowDeltaUpdatedStream(config);
      return {
        open: () => stream.open(),
        close: () => stream.close(),
        on: (event, listener) => {
          stream.on(event, listener);
        },
      };
    },
    close: () => client.close(),
  };
}
