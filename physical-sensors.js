// Physical BLE measurements are separate from manual JSON tests and API snapshots.
"use strict";
window.BrandonPhysical = Object.freeze({
    start({ publishPressure, connection, radio }) {
        const $ = id => document.getElementById(id);
        const env = window.BrandonEnvironment;
        const storageKey = "brandon-pressure-watermark-v1:" + env.OWN_NODE;
        let watermark = 0, observedTime = 0;
        let verifiedTime = 0;
        try {
            const saved = Number(localStorage.getItem(storageKey));
            if (Number.isSafeInteger(saved) && saved > 0) watermark = saved;
        } catch { /* Session deduplication and connection boundaries remain active. */ }
        function state(message) { $("physicalStatus").textContent = message; }
        document.addEventListener("mesh-delivery", event => {
            const record = event.detail;
            if (record.kind !== "Physical sensor" || !record.apiVerified) return;
            verifiedTime = Math.max(verifiedTime, Date.parse(record.timestamp) / 1000);
            if (verifiedTime === observedTime) state("Physical pressure verified in class API. Identity, value, and original measurement timestamp matched.");
        });
        document.addEventListener("mesh-node", event => {
            state(event.detail === env.OWN_NODE
                ? "Physical radio identified. Waiting for a new timestamped environment sample."
                : "Connect the physical radio !89ac7721 by Bluetooth. Retained values below are not new samples.");
        });
        document.addEventListener("mesh-environment", async event => {
            const sample = event.detail;
            if (sample.from !== env.OWN_NODE || radio.getNodeId() !== env.OWN_NODE || sample.source !== "BLE" || sample.viaMqtt) return;
            const nowSeconds = Math.floor(Date.now() / 1000);
            // Do not let future clock errors replace a valid display or its deduplication boundary.
            if (sample.time > nowSeconds + 5) { state("Radio clock is ahead; sample not used. Check radio time."); return; }
            if (sample.time && sample.time <= observedTime) return;
            if (sample.time) observedTime = sample.time;
            if (sample.timestamp) {
                const history = window.BrandonHistory;
                history?.add("physical:pressure", "Physical pressure (hPa)", sample.pressureHpa, sample.timestamp, sample.from);
                history?.add("physical:temperature", "Physical temperature (°F)", sample.temperatureC === null ? null : sample.temperatureC * 9 / 5 + 32, sample.timestamp, sample.from);
                history?.add("physical:humidity", "Physical humidity (% RH)", sample.relativeHumidity, sample.timestamp, sample.from);
            }
            const format = (value, unit) => value === null ? "Not reported" : value.toFixed(2) + " " + unit;
            $("physicalPressure").textContent = format(sample.pressureHpa, "hPa");
            $("physicalTemperature").textContent = format(sample.temperatureC === null ? null : sample.temperatureC * 9 / 5 + 32, "°F");
            $("physicalHumidity").textContent = format(sample.relativeHumidity, "% RH");
            $("physicalTimestamp").textContent = "Physical sensor · " + env.OWN_NODE + " · measured: " +
                (sample.timestamp ? new Date(sample.timestamp).toLocaleString() : "radio time unavailable") +
                " · received: " + new Date(sample.receivedAt).toLocaleString();
            if (!$("autoPhysicalPressure").checked) { state("Physical sample displayed. Automatic pressure publishing is paused."); return; }
            const ineligible = env.assess(sample, connection());
            if (ineligible) { state(ineligible); return; }
            try {
                const saved = Number(localStorage.getItem(storageKey));
                if (Number.isSafeInteger(saved)) watermark = Math.max(watermark, saved);
            } catch { /* Storage may be unavailable in private browsing. */ }
            if (sample.time <= watermark) { state("Physical measurement already claimed; duplicate publication prevented."); return; }
            // Claim BEFORE encryption/publishing. No automatic retry of failed/unknown outcomes.
            // An unchanged value with a genuinely newer measurement time is still a new sample.
            watermark = sample.time;
            try { localStorage.setItem(storageKey, String(watermark)); } catch { /* Memory watermark still protects this session. */ }
            state("Submitting new physical pressure to MQTT…");
            try {
                await publishPressure(sample, () => {
                    const reason = env.assess(sample, connection());
                    if (reason || !$("autoPhysicalPressure").checked) throw new Error(reason || "Automatic publishing paused.");
                });
                state(verifiedTime === sample.time ? "Physical pressure verified in class API. Original measurement timestamp matched."
                    : "Physical pressure acknowledged by MQTT broker. Waiting for class API verification.");
            } catch {
                state("Physical pressure submission failed or delivery is unknown. This sample will not be retried; waiting for a new measurement.");
            }
        });
        $("requestEnvironmentBtn").addEventListener("click", async () => {
            $("requestEnvironmentBtn").disabled = true;
            try {
                await radio.requestEnvironment();
                $("environmentRequestStatus").textContent = "Local environment request written. Waiting for telemetry; firmware support must be verified on your radio. Mesh interval unchanged.";
            } catch (error) { $("environmentRequestStatus").textContent = error.message; }
            finally { $("requestEnvironmentBtn").disabled = false; }
        });
        $("autoPhysicalPressure").addEventListener("change", () => state($("autoPhysicalPressure").checked
            ? "Automatic physical pressure enabled. Waiting for a new sample; displayed/cached data will not be sent."
            : "Automatic physical pressure paused. Local measurements remain visible."));
    }
});
