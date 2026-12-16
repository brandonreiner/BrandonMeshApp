// Class-compatible MQTT transport. Credential persistence is explicitly opt-in.
(() => {
    "use strict";
    const $ = id => document.getElementById(id);
    const protocol = window.BrandonMeshProtocol;
    const radio = window.BrandonMeshRadio;
    const rows = [], seen = new Map(), packetIds = new Set();
    const counts = { meshCount: 0, mqttCount: 0, publishedCount: 0, skippedCount: 0 };
    const clientId = "brandon-web-" + crypto.getRandomValues(new Uint32Array(2)).join("-");
    let client = null, config = null, generation = 0, connecting = false, mqttBusy = false;
    let mqttConnectedAt = 0;
    let lastSubmission = null, apiBusy = false, latestPressureTime = -Infinity;
    let decodeQueue = Promise.resolve(), decodePending = 0;
    const delivery = window.BrandonDelivery.create((record, latest) => {
        const row = seen.get(record.key);
        if (row && record.apiVerified) { row.delivery = "Verified in class API; mesh path not independently reported"; render(); }
        if (record.apiVerified && !record.verificationNotified) {
            record.verificationNotified = true;
            log("[API] Verified " + record.node + " pressure " + record.value + " hPa measured " + record.timestamp);
            document.dispatchEvent(new CustomEvent("mesh-delivery", { detail: record }));
        }
        if (!latest) return;
        $("deliverySummary").textContent = latest.apiVerified ? "Class API delivery verified" : "Pressure delivery pending";
        $("deliverySummary").className = latest.apiVerified ? "verified" : "pending";
        $("deliveryDetails").textContent = latest.kind + " · " + latest.node + " · " + latest.value + " hPa · " + new Date(latest.timestamp).toLocaleString();
        $("deliveryBroker").textContent = latest.broker;
        $("deliveryEcho").textContent = latest.echo;
        $("deliveryApi").textContent = latest.api;
        $("deliveryMesh").textContent = latest.mesh;
        if (record.apiVerified && record.key === latest.key && record.kind !== "Physical sensor") {
            $("pressureStatus").textContent = "Pressure verified in class API. Identity, value, and measurement timestamp matched.";
        }
    });
    const classVariables = [
        ["verification_key", "Verification key", "Christian"],
        ["ambient_temperature", "Ambient temperature", "Brandon"],
        ["ambient_humidity", "Ambient humidity", "Brandon"],
        ["barometric_pressure", "Barometric pressure", "Brandon"],
        ["soil_humidity", "Soil moisture 1", "John"],
        ["soil_humidity_2", "Soil moisture 2", "Ahmed"],
        ["door_open", "Door", "Jose"],
        ["light_level", "Light level", "Ed"],
        ["temperature", "Temperature", "Ed"],
        ["is_at_school", "At school", "Vincent"],
        ["air_quality", "Air quality", "Nick"],
        ["grade", "Grade", "Jenni"]
    ];
    let classSnapshot = "";
    function renderClassSensors(data = {}) {
        const values = data.values || {}, metadata = data.meta || {};
        const snapshot = JSON.stringify(classVariables.map(([key]) => [values[key] ?? null, metadata[key] ?? null]));
        if (snapshot === classSnapshot) return; // Avoid rebuilding unchanged cards every second.
        classSnapshot = snapshot;
        $("classSensors").replaceChildren();
        for (const [key, label, owner] of classVariables) {
            const card = document.createElement("article");
            card.className = "sensor-card";
            card.dataset && (card.dataset.historyId = "api:" + key);
            const title = document.createElement("h4");
            title.textContent = label + " · " + owner;
            const reading = document.createElement("strong");
            const value = values[key];
            const missing = value === null || value === undefined;
            let formatted = missing ? "No reading" : typeof value === "object" ? JSON.stringify(value) : String(value);
            if (!missing && key === "barometric_pressure") formatted += " hPa";
            if (key === "door_open" && [true, false, 1, 0].includes(value)) formatted = value ? "Open" : "Closed";
            if (key === "is_at_school" && [true, false, 1, 0].includes(value)) formatted = value ? "Yes" : "No";
            reading.textContent = formatted;
            reading.className = missing ? "sensor-missing" : "sensor-value";
            const source = document.createElement("small");
            const meta = metadata[key];
            const time = typeof meta?.timestamp === "string" ? Date.parse(meta.timestamp) : NaN;
            if (!missing && Number.isFinite(time)) window.BrandonHistory?.add("api:" + key, label + " · class API" + (key === "barometric_pressure" ? " (hPa)" : ""), value, meta.timestamp, typeof meta.node_id === "string" ? meta.node_id : "Unknown source");
            source.textContent = missing ? "No value reported by the class API"
                : (typeof meta?.node_id === "string" ? meta.node_id : "Unknown source") + " · " +
                  (Number.isFinite(time) ? "Reading: " + new Date(time).toLocaleString() : "Reading time unavailable");
            card.append(title, reading, source);
            $("classSensors").appendChild(card);
        }
    }
    renderClassSensors();
    const settingIds = ["brokerUrl", "mqttTopic", "mqttChannel", "mqttUsername", "mqttPassword", "mqttPsk", "mqttNodeId"];
    function increment(key) { $(key).textContent = String(++counts[key]); }
    function log(message) { if (typeof addLog === "function") addLog(message); }
    function status(message) { $("mqttStatus").textContent = message; }
    function lockSettings(locked) {
        settingIds.forEach(id => { $(id).disabled = locked; });
        $("mqttConnectBtn").disabled = locked;
        $("mqttDisconnectBtn").disabled = !locked;
    }
    function nextPacketId() {
        let id;
        do { id = crypto.getRandomValues(new Uint32Array(1))[0]; } while (!id || packetIds.has(id));
        packetIds.add(id); // Avoid encryption nonce reuse during this page session.
        return id;
    }
    function render() {
        const query = $("dashboardFilter").value.trim().toLowerCase();
        const matches = rows.filter(row => [row.channel, row.from, row.message, ...row.sources].join(" ").toLowerCase().includes(query));
        $("dashboardMessages").replaceChildren();
        $("dashboardEmpty").hidden = matches.length > 0;
        $("dashboardEmpty").textContent = rows.length ? "No matching messages." : "No received or submitted messages yet.";
        for (const row of matches) {
            const card = document.createElement("article");
            card.className = "message-card";
            const title = document.createElement("strong");
            title.textContent = row.channel + " · " + row.from;
            const meta = document.createElement("small");
            meta.textContent = new Date(row.timestamp).toLocaleString() + " · " + [...row.sources].join(" + ") +
                " · " + (row.measurementKind || "Unclassified text/class payload") + " · " + row.delivery;
            const body = document.createElement("p");
            body.textContent = row.message;
            card.append(title, meta, body);
            $("dashboardMessages").appendChild(card);
        }
    }
    function pressureReceived(text, source) {
        const pressure = protocol.readPressure(text);
        if (!pressure) return;
        const time = Date.parse(pressure.timestamp);
        if (time < latestPressureTime) return;
        latestPressureTime = time;
        $("latestPressure").textContent = pressure.value.toFixed(2) + " hPa";
        $("pressureMeta").textContent = pressure.node + " · " + source + " · " + new Date(time).toLocaleString() + " · class payload (hPa assumed)";
    }
    function display(message, source, deliveryStatus) {
        let status = deliveryStatus;
        const key = message.packetId ? message.from + ":" + message.packetId : "local:" + Date.now() + ":" + rows.length;
        if (delivery.get(key)?.apiVerified) status = "Verified in class API; mesh path not independently reported";
        const existing = seen.get(key);
        if (existing) {
            existing.sources.add(source);
            if (deliveryStatus === "Received") {
                existing.delivery = status === "Received" ? "Received; API delivery unverified" : status;
                pressureReceived(message.message, [...existing.sources].join(" + "));
            }
            render();
            return false;
        }
        const row = { ...message, sources: new Set([source]), delivery: status };
        seen.set(key, row);
        if (seen.size > 1000) seen.delete(seen.keys().next().value);
        rows.unshift(row);
        if (rows.length > 200) rows.pop();
        if (deliveryStatus === "Received") pressureReceived(message.message, source);
        render();
        return true;
    }
    function showRadioIdentity(id) {
        $("radioIdentity").textContent = id ? "Connected radio ID: " + id : "Radio identity not loaded. Enter your actual radio ID for MQTT-only use.";
        if (id && !config && !connecting) $("mqttNodeId").value = id;
    }
    document.addEventListener("mesh-node", event => showRadioIdentity(event.detail));
    showRadioIdentity(radio.getNodeId());

    async function publish(text, metadata = {}) {
        const active = client, settings = config;
        if (!active?.connected || !settings) throw new Error("Connect MQTT first.");
        metadata.validate?.();
        const from = metadata.from || settings.node;
        const packetId = metadata.packetId || nextPacketId();
        const payload = await protocol.encode({ text, from, packetId, channel: settings.channel,
            keyInfo: settings.keyInfo, dataBytes: metadata.decodedData, gateway: settings.node });
        if (client !== active || config !== settings || !active.connected) throw new Error("MQTT disconnected before publishing.");
        metadata.validate?.();
        const topic = settings.root + "/2/e/" + settings.channel + "/" + settings.node;
        const deliveryKey = from + ":" + packetId;
        const pressure = protocol.readPressure(text);
        if (pressure && !metadata.packetId) delivery.track(deliveryKey, pressure, { kind: metadata.measurementKind });
        return await new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                settled = true;
                delivery.broker(deliveryKey, false);
                reject(new Error("No broker acknowledgment within 15 seconds; delivery is unknown. A queued publish may still complete."));
            }, 15000);
            try { active.publish(topic, payload, { qos: 1, retain: false }, error => {
                clearTimeout(timer);
                delivery.broker(deliveryKey, !error);
                if (!error) {
                    increment("publishedCount");
                    log("[MQTT] Broker acknowledged packet " + packetId + "; mesh/API delivery unverified.");
                    display({ from, packetId, channel: settings.channel, message: text, timestamp: new Date().toISOString(),
                        measurementKind: metadata.measurementKind },
                        "MQTT TX", "Broker acknowledged; mesh/API delivery unverified");
                    const receipt = delivery.get(deliveryKey);
                    if (receipt?.apiVerified) { seen.get(deliveryKey).delivery = "Verified in class API; mesh path not independently reported"; render(); }
                }
                if (settled) return;
                settled = true;
                if (error) reject(new Error("Broker publish failed. Check connection and topic permissions."));
                else resolve({ from, packetId });
            }); } catch {
                clearTimeout(timer);
                settled = true;
                delivery.broker(deliveryKey, false);
                reject(new Error("MQTT publish could not be submitted."));
            }
        });
    }
    window.BrandonPhysical.start({
        radio,
        connection: () => ({ connected: Boolean(client?.connected), since: mqttConnectedAt,
            channel: config?.channel, node: config?.node, radioId: radio.getNodeId(), radioReady: radio.isReady() }),
        async publishPressure(sample, validate) {
            const payload = protocol.buildPressure("brandon", sample.pressureHpa, new Date(sample.time * 1000));
            try { await publish(JSON.stringify(payload), { measurementKind: "Physical sensor", validate }); }
            catch (error) { increment("skippedCount"); throw error; }
            lastSubmission = { node: "brandon", timestamp: payload.timestamp, value: sample.pressureHpa };
            log("[SENSOR] Physical pressure published using radio measurement time; temperature and humidity remain local.");
        }
    });
    document.addEventListener("mesh-message", event => {
        const message = event.detail;
        if (message.direction === "received") increment("meshCount");
        const added = display(message, "BLE", message.direction === "received" ? "Received" : "Submitted to radio; mesh/API delivery unverified");
        const pressure = protocol.readPressure(message.message);
        if (message.direction === "submitted" && pressure) {
            delivery.track(message.from + ":" + message.packetId, pressure, { transport: "BLE", kind: message.measurementKind });
        }
        if (!added || message.direction !== "received" || message.viaMqtt || !$("forwardBle").checked ||
            !config || message.channel !== config.channel || !client?.connected) return;
        publish(message.message, { from: message.from, packetId: message.packetId, decodedData: message.decodedData }).catch(() => {
            increment("skippedCount");
            log("[MQTT] Bluetooth forwarding failed; packet not confirmed at broker.");
        });
    });
    $("mqttConnectBtn").addEventListener("click", async () => {
        if (client || connecting) return;
        const version = ++generation;
        connecting = true;
        lockSettings(true);
        try {
            if (!window.mqtt) throw new Error("MQTT library unavailable. Check internet access and reload.");
            const url = new URL($("brokerUrl").value.trim());
            if (!["ws:", "wss:"].includes(url.protocol) || (location.protocol === "https:" && url.protocol !== "wss:")) {
                throw new Error("Use a secure wss:// MQTT endpoint on an HTTPS page.");
            }
            if (url.username || url.password) throw new Error("Use the separate credential fields.");
            const root = $("mqttTopic").value.trim().replace(/\/+$/, "");
            const channel = $("mqttChannel").value.trim();
            if (!root || /[+#\u0000]/.test(root) || new TextEncoder().encode(root).length > 256 ||
                !channel || /[/+#\u0000]/.test(channel) || new TextEncoder().encode(channel).length > 64) {
                throw new Error("Enter a topic root and channel without MQTT wildcards; channel must not contain /.");
            }
            const node = $("mqttNodeId").value.trim().toLowerCase();
            protocol.parseNode(node);
            const keyInfo = await protocol.prepareKey($("mqttPsk").value, channel);
            if (version !== generation) return;
            window.BrandonCredentials?.save();
            config = Object.freeze({ root, channel, node, keyInfo });
            const active = window.mqtt.connect(url.href, {
                clientId, username: $("mqttUsername").value || undefined, password: $("mqttPassword").value || undefined,
                clean: true, protocolVersion: 4, reconnectPeriod: 3000, connectTimeout: 15000,
                keepalive: 30, resubscribe: false, queueQoSZero: false
            });
            client = active;
            $("mqttPassword").value = "";
            $("mqttPsk").value = "";
            window.BrandonCredentials?.restore();
            status("MQTT connecting…");
            active.on("connect", () => {
                if (client !== active) return;
                mqttConnectedAt = Date.now();
                const topic = root + "/2/e/" + channel + "/#";
                active.subscribe(topic, { qos: 1 }, (error, granted) => {
                    if (client !== active) return;
                    const denied = error || !granted?.length || granted.some(item => item.qos === 128);
                    status(denied ? "MQTT connected; subscription rejected. Check topic permissions." : "MQTT connected · listening on " + topic);
                    log(denied ? "[MQTT] Subscription rejected." : "[MQTT] Connected and subscribed to " + topic);
                });
            });
            active.on("error", () => { if (client === active) status("MQTT error. Check endpoint, credentials, and permissions; retrying."); });
            active.on("close", () => { if (client === active) { mqttConnectedAt = 0; status("MQTT offline; reconnecting. New Bluetooth messages are not queued."); } });
            active.on("reconnect", () => { if (client === active) status("MQTT reconnecting…"); });
            const settings = config;
            active.on("message", (topic, payload) => {
                if (client !== active || !topic.startsWith(root + "/2/e/" + channel + "/") || payload.length > 4096 || decodePending >= 50) return;
                decodePending++;
                decodeQueue = decodeQueue.then(async () => {
                    if (client !== active || config !== settings) return;
                    try {
                        const message = await protocol.decode(new Uint8Array(payload), channel, keyInfo);
                        if (!message || client !== active || config !== settings) return;
                        delivery.echo(message.from + ":" + message.packetId);
                        if (display(message, "MQTT", "Received")) {
                            increment("mqttCount");
                            log("[MQTT] Received broadcast from " + message.from + ".");
                        }
                    } catch { increment("skippedCount"); }
                }).finally(() => { decodePending--; });
            });
        } catch (error) {
            if (version === generation) { config = null; status(error.message); lockSettings(false); }
        } finally { if (version === generation) connecting = false; }
    });
    $("mqttDisconnectBtn").addEventListener("click", () => {
        generation++;
        connecting = false;
        const previous = client;
        client = null;
        config = null;
        mqttConnectedAt = 0;
        previous?.end(true);
        $("mqttPassword").value = "";
        $("mqttPsk").value = "";
        window.BrandonCredentials?.restore();
        lockSettings(false);
        status("MQTT disconnected. Connect again using saved credentials, or enter them in broker settings.");
        log("[MQTT] Disconnected.");
    });
    function pressurePayload() { return protocol.buildPressure($("sensorNodeId").value, $("pressureValue").value); }
    function preview() {
        try { $("pressurePreview").textContent = JSON.stringify(pressurePayload(), null, 2); }
        catch (error) { $("pressurePreview").textContent = error.message; }
    }
    ["sensorNodeId", "pressureValue"].forEach(id => $(id).addEventListener("input", preview));
    preview();
    async function sendPressure(transport) {
        if (mqttBusy) return;
        mqttBusy = true;
        $("pressureMqttBtn").disabled = $("pressureBleBtn").disabled = true;
        try {
            const payload = pressurePayload();
            const text = JSON.stringify(payload);
            $("pressurePreview").textContent = JSON.stringify(payload, null, 2);
            $("pressureStatus").textContent = "Submitting manual test reading…";
            if (transport === "MQTT") {
                if (config?.channel !== "SENG3240") throw new Error("Connect MQTT on SENG3240 for class pressure data.");
                await publish(text, { measurementKind: "Manual / simulated test" });
            } else await radio.sendRawText(text);
            lastSubmission = { node: payload.node_id, timestamp: payload.timestamp, value: payload.data_packs[0].value };
            $("pressureStatus").textContent = transport === "MQTT"
                ? "Broker acknowledged pressure test. Mesh gateway and class API delivery are not yet verified."
                : "Pressure JSON submitted to Bluetooth radio. Mesh and class API delivery are not yet verified.";
            $("apiStatus").textContent = "New pressure test submitted. Use Check class API to look for its identity, value, and timestamp.";
        } catch (error) {
            increment("skippedCount");
            $("pressureStatus").textContent = error.message;
        } finally { mqttBusy = false; $("pressureMqttBtn").disabled = $("pressureBleBtn").disabled = false; }
    }
    $("pressureBleBtn").addEventListener("click", () => sendPressure("BLE"));
    $("pressureMqttBtn").addEventListener("click", () => sendPressure("MQTT"));
    $("mqttSendTextBtn").addEventListener("click", async () => {
        if (mqttBusy) return;
        mqttBusy = true;
        $("mqttSendTextBtn").disabled = true;
        try {
            const text = $("message").value.trim();
            if (!text) throw new Error("Enter a message first.");
            await publish(($("senderName").value.trim() || "Brandon R") + ": " + text);
            $("output").textContent = "MQTT broker acknowledged message; mesh/API delivery unverified.";
        } catch (error) { increment("skippedCount"); $("output").textContent = error.message; }
        finally { mqttBusy = false; $("mqttSendTextBtn").disabled = false; }
    });
    // Recognize common latest/history shapes; expose raw JSON if the schema differs.
    function apiPressures(data) {
        const found = [];
        // The class API separates numeric values from their source metadata.
        // Join by variable name before applying identity/timestamp matching.
        const value = data?.values?.barometric_pressure;
        const meta = data?.meta?.barometric_pressure;
        if (typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 2000 &&
            typeof meta?.node_id === "string" && typeof meta.timestamp === "string" &&
            Number.isFinite(Date.parse(meta.timestamp))) {
            found.push({ node: meta.node_id.toLowerCase(), value, timestamp: meta.timestamp });
        }
        let visited = 0;
        function visit(value, node = "", timestamp = "", depth = 0, pressureField = false) {
            if (++visited > 10000 || depth > 12 || value == null) return;
            if (Array.isArray(value)) { value.forEach(item => visit(item, node, timestamp, depth + 1, pressureField)); return; }
            if (typeof value !== "object") return;
            node = typeof value.node_id === "string" ? value.node_id.toLowerCase() : node;
            timestamp = typeof value.timestamp === "string" ? value.timestamp : timestamp;
            if ((pressureField || value.variable === "barometric_pressure") && typeof value.value === "number" &&
                Number.isFinite(value.value) && node && Number.isFinite(Date.parse(timestamp))) {
                found.push({ node, value: value.value, timestamp });
            }
            for (const [key, child] of Object.entries(value)) {
                const nestedNode = !node && child && typeof child === "object" &&
                    Object.prototype.hasOwnProperty.call(child, "barometric_pressure") ? key.toLowerCase() : node;
                visit(child, nestedNode, timestamp, depth + 1, key === "barometric_pressure");
            }
        }
        visit(data);
        return found;
    }
    async function checkApi() {
        if (apiBusy) return;
        apiBusy = true;
        $("apiRefreshBtn").disabled = true;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
            const url = new URL($("apiUrl").value.trim());
            if (url.protocol !== "https:" || url.username || url.password) throw new Error("Use an HTTPS API URL without embedded credentials.");
            $("apiStatus").textContent = "Checking class API…";
            const response = await fetch(url.href, { method: "GET", cache: "no-store", credentials: "omit", signal: controller.signal });
            if (!response.ok) throw new Error("API returned HTTP " + response.status + ".");
            const text = await response.text();
            if (text.length > 1000000) throw new Error("API response too large to display.");
            const data = JSON.parse(text);
            renderClassSensors(data);
            $("classRefreshStatus").textContent = "Class API checked at " + new Date().toLocaleTimeString() +
                ". Each card shows when its reading was recorded.";
            $("apiResult").textContent = JSON.stringify(data, null, 2).slice(0, 30000);
            const readings = apiPressures(data);
            delivery.verify(readings);
            const newest = [...readings].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0];
            if (newest) pressureReceived(JSON.stringify({ node_id: newest.node, timestamp: newest.timestamp,
                data_packs: [{ variable: "barometric_pressure", value: newest.value }] }), "Class API");
            const matched = delivery.latest() ? delivery.latest().apiVerified : (lastSubmission && readings.some(reading => reading.node === lastSubmission.node &&
                Math.abs(reading.value - lastSubmission.value) < 0.0001 &&
                Math.abs(Date.parse(reading.timestamp) - Date.parse(lastSubmission.timestamp)) < 1000));
            $("apiStatus").textContent = matched
                ? "Matching identity, pressure, and timestamp observed in the class API. This does not identify which gateway path delivered it."
                : lastSubmission ? "API reachable; latest submitted test has not been matched. This alone does not prove the variable is unsupported."
                : "API reachable. " + (readings.length ? "Pressure readings found; no local test submitted yet." : "No timestamped pressure records recognized; raw response shown below.");
        } catch (error) {
            $("classRefreshStatus").textContent = "Class API refresh failed. Previously displayed readings may be out of date.";
            $("apiStatus").textContent = error.name === "AbortError" ? "API check timed out; delivery remains unverified."
                : error instanceof TypeError ? "Cannot read API from this browser. Check network availability and API CORS permissions; delivery remains unverified."
                : error instanceof SyntaxError ? "API did not return JSON; delivery remains unverified." : error.message;
        } finally { clearTimeout(timer); apiBusy = false; $("apiRefreshBtn").disabled = false; }
    }
    $("apiRefreshBtn").addEventListener("click", checkApi);
    const refreshIfVisible = () => { if ($("apiAutoRefresh").checked && !document.hidden) return checkApi(); };
    setInterval(refreshIfVisible, 1000);
    $("apiAutoRefresh").addEventListener("change", refreshIfVisible);
    document.addEventListener("visibilitychange", refreshIfVisible);
    refreshIfVisible();
    $("dashboardFilter").addEventListener("input", render);
    $("clearDashboard").addEventListener("click", () => {
        rows.length = 0;
        latestPressureTime = -Infinity;
        $("latestPressure").textContent = "— hPa";
        $("pressureMeta").textContent = "No received pressure readings yet.";
        render();
    });
})();
