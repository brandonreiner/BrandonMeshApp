// Correlates local submissions with broker echoes and actual API observations.
// No acknowledgment packets are fabricated or published by this tracker.
window.BrandonDelivery = Object.freeze({
    create(onChange, now = () => Date.now()) {
        const records = new Map();
        let latestKey = null;
        function notify(record) { onChange(record, records.get(latestKey)); }
        return {
            track(key, pressure, { transport = "MQTT", kind = "Manual / simulated test" } = {}) {
                if (records.has(key)) return records.get(key);
                const record = { key, ...pressure, transport, kind, submittedAt: now(),
                    broker: transport === "MQTT" ? "Waiting" : "Not used (Bluetooth)",
                    echo: "Not observed", apiVerified: false, api: "Waiting for class API", mesh: "No independent mesh receipt" };
                records.set(key, record);
                latestKey = key;
                if (records.size > 100) records.delete(records.keys().next().value);
                notify(record);
                return record;
            },
            broker(key, success) {
                const record = records.get(key);
                if (!record) return;
                record.broker = success ? "Acknowledged" : "Failed or unknown";
                notify(record);
            },
            echo(key) {
                const record = records.get(key);
                if (!record) return;
                record.echo = "Received (broker echo only)";
                notify(record);
            },
            verify(readings) {
                let matches = 0;
                for (const record of records.values()) {
                    if (record.apiVerified) continue;
                    if (readings.some(reading => reading.node === record.node && Math.abs(reading.value - record.value) < 0.0001 &&
                        Math.abs(Date.parse(reading.timestamp) - Date.parse(record.timestamp)) < 1000)) {
                        record.apiVerified = true;
                        record.verifiedAt = now();
                        record.api = "Verified in class API";
                        notify(record);
                        matches++;
                    }
                }
                return matches;
            },
            latest: () => records.get(latestKey),
            get: key => records.get(key)
        };
    }
});
