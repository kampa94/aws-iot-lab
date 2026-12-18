import {beforeEach, describe, expect, it} from "vitest";

import {useDevice} from "./useDevice";

describe("useDevice", () => {
    beforeEach(() => {
        useDevice().select("");
    });

    it("trims the selected device id", () => {
        const {deviceId, select} = useDevice();

        select("  device-001  ");

        expect(deviceId.value).toBe("device-001");
    });

    it("shares the selection between consumers", () => {
        const first = useDevice();
        const second = useDevice();

        first.select("device-002");

        expect(second.deviceId.value).toBe("device-002");
    });
});
