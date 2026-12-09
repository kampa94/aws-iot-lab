import {Actuators, Payload, ShadowState, TelemetrySample} from './types';
import {FW_VERSION} from './telemetry';
import {snapshot} from './actuators';

export type Clock = () => Date;

export function resolveTopic(topicTemplate: string, deviceId: string): string {
    return topicTemplate.replace('{deviceId}', deviceId);
}

export function buildPayload(
    deviceId: string,
    sample: TelemetrySample,
    actuators: Actuators,
    clock: Clock = () => new Date()
): Payload {
    return {
        deviceId,
        timestamp: clock().toISOString(),
        temperature: sample.temperature,
        humidity: sample.humidity,
        battery: sample.battery,
        led: actuators.led,
        fan: actuators.fan,
        thermostat: {...actuators.thermostat},
        fw: FW_VERSION,
    };
}

export function buildShadowState(sample: TelemetrySample, actuators: Actuators): ShadowState {
    return {
        temperature: sample.temperature,
        humidity: sample.humidity,
        battery: sample.battery,
        ...snapshot(actuators),
    };
}
