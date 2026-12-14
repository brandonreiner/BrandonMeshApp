// Official telemetry.proto: Telemetry.time=fixed32(1), environment_metrics=bytes(3).
// EnvironmentMetrics: optional float temperature(1), relative_humidity(2), pressure(3).
window.BrandonEnvironment = (() => {
    "use strict";
    const OWN_NODE = "!89ac7721";
    const MAX_AGE_SECONDS = 120;
    function decode(payload) {
        if (!(payload instanceof Uint8Array) || payload.length > 512) throw new Error("Invalid telemetry payload size.");
        const fields = decodeFields(payload);
        // Respect the last oneof variant; DeviceMetrics and other telemetry are not weather.
        const variant = fields.filter(field => field.number >= 2 && field.wireType === 2).at(-1);
        if (!variant || variant.number !== 3) return null;
        const time = fields.find(field => field.number === 1 && field.wireType === 5)?.value ?? 0;
        const env = decodeFields(variant.value);
        function float(number, low, high) {
            const field = env.filter(item => item.number === number).at(-1);
            if (!field) return null; // Presence matters: an absent field is not zero.
            if (field.wireType !== 5) throw new Error("Invalid environment float wire type.");
            const buffer = new ArrayBuffer(4), view = new DataView(buffer);
            view.setUint32(0, field.value, true);
            const value = view.getFloat32(0, true);
            return Number.isFinite(value) && value >= low && value <= high ? value : null;
        }
        return { time, timestamp: time ? new Date(time * 1000).toISOString() : null,
            temperatureC: float(1, -100, 150), relativeHumidity: float(2, 0, 100), pressureHpa: float(3, 0.01, 2000) };
    }
    function assess(sample, connection, now = Date.now()) {
        if (sample.from !== OWN_NODE || connection.radioId !== OWN_NODE) return "Not the configured physical radio.";
        if (sample.source !== "BLE" || sample.viaMqtt) return "MQTT/relayed telemetry is not a local sensor input.";
        if (!sample.time || !Number.isInteger(sample.time)) return "Radio measurement time unavailable; not publishing.";
        const seconds = Math.floor(now / 1000);
        if (sample.time > seconds + 5) return "Radio clock is ahead; check time before publishing.";
        if (seconds - sample.time > MAX_AGE_SECONDS) return "Old/cached physical sample; not publishing.";
        if (!sample.radioReady || !connection.radioReady) return "Radio configuration is still loading; not publishing.";
        if (!connection.connected || !connection.since) return "MQTT disconnected; sample will not be queued.";
        if (connection.channel !== "SENG3240" || connection.node !== OWN_NODE) return "Connect SENG3240 MQTT with the physical radio ID.";
        if (sample.time <= Math.floor(Math.max(connection.since, sample.radioReadyAt || 0) / 1000)) {
            return "Sample predates the current connection; waiting for a new measurement.";
        }
        if (sample.pressureHpa === null || !Number.isFinite(sample.pressureHpa)) return "No valid physical pressure in this sample.";
        return null;
    }
    return Object.freeze({ OWN_NODE, MAX_AGE_SECONDS, decode, assess });
})();
