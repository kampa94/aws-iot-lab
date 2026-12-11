import {ref} from "vue";

/** Device id shared between the telemetry dashboard and the command view. */
const deviceId = ref("");

export function useDevice() {
    function select(value: string): void {
        deviceId.value = value.trim();
    }

    return {deviceId, select};
}
