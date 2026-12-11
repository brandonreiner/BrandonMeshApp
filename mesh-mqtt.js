// ServiceEnvelope -> encrypted MeshPacket -> Data(TEXT_MESSAGE_APP).
window.BrandonMeshProtocol = (() => {
    "use strict";
    const encoder = new TextEncoder();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const nodeId = number => "!" + (number >>> 0).toString(16).padStart(8, "0");
    function parseNode(id) {
        if (!/^![0-9a-f]{8}$/i.test(id) || ["!00000000", "!ffffffff"].includes(id.toLowerCase())) {
            throw new Error("Enter a valid sender radio ID such as !1234abcd.");
        }
        return parseInt(id.slice(1), 16) >>> 0;
    }
    function nonce(id, from) {
        const bytes = new Uint8Array(16);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, id >>> 0, true);
        view.setUint32(8, from >>> 0, true);
        return bytes;
    }
    function uint32(value, label, nonzero = false) {
        if (!Number.isInteger(value) || value < (nonzero ? 1 : 0) || value > 0xffffffff) throw new Error("Invalid " + label + ".");
        return value;
    }
    async function prepareKey(base64, channel) {
        let raw;
        try { raw = Uint8Array.from(atob(base64.trim().replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)); }
        catch { throw new Error("Channel key must be valid Base64."); }
        if (![16, 32].includes(raw.length)) throw new Error("Enter the full 16-byte or 32-byte channel PSK in Base64; shortened key codes are not supported.");
        if (!crypto.subtle) throw new Error("Encryption requires HTTPS or localhost with Web Crypto support.");
        let hash = 0;
        for (const byte of encoder.encode(channel)) hash ^= byte;
        for (const byte of raw) hash ^= byte;
        const key = await crypto.subtle.importKey("raw", raw, "AES-CTR", false, ["encrypt", "decrypt"]);
        raw.fill(0);
        return Object.freeze({ key, hash });
    }
    async function encode({ text, from, packetId, channel, keyInfo, dataBytes, gateway = from }) {
        const sender = parseNode(from);
        uint32(packetId, "packet ID", true);
        const payload = encoder.encode(text);
        if (!payload.length || payload.length > 233) throw new Error("MQTT text must contain 1–233 UTF-8 bytes.");
        parseNode(gateway);
        // A relayed packet keeps the exact original Data bytes and nonce. Rebuilding
        // Data could change plaintext under a nonce already used by the radio.
        const data = dataBytes || new Uint8Array([...encodeVarintField(1, 1), ...encodeBytesField(2, payload)]);
        if (!(data instanceof Uint8Array) || data.length > 300) throw new Error("Invalid radio Data bytes.");
        const encrypted = new Uint8Array(await crypto.subtle.encrypt(
            { name: "AES-CTR", counter: nonce(packetId, sender), length: 64 }, keyInfo.key, data));
        const packet = [
            ...encodeFixed32Field(1, sender), ...encodeFixed32Field(2, 0xffffffff),
            ...encodeVarintField(3, keyInfo.hash), ...encodeBytesField(5, encrypted),
            ...encodeFixed32Field(6, packetId), ...encodeVarintField(9, 3), ...encodeVarintField(15, 3)
        ];
        return new Uint8Array([
            ...encodeBytesField(1, packet), ...encodeBytesField(2, encoder.encode(channel)),
            ...encodeBytesField(3, encoder.encode(gateway.toLowerCase()))
        ]);
    }
    async function decode(bytes, channel, keyInfo) {
        if (!(bytes instanceof Uint8Array) || bytes.length > 4096) throw new Error("Invalid MQTT envelope size.");
        const env = decodeFields(bytes);
        const packetBytes = getField(env, 1);
        const channelBytes = getField(env, 2);
        if (!(packetBytes instanceof Uint8Array) || !(channelBytes instanceof Uint8Array)) throw new Error("Missing envelope fields.");
        if (decoder.decode(channelBytes) !== channel) throw new Error("Envelope belongs to a different channel.");
        const packet = decodeFields(packetBytes);
        const from = uint32(Number(getField(packet, 1) ?? 0), "sender", true);
        const id = uint32(Number(getField(packet, 6) ?? 0), "packet ID", true);
        if (Number(getField(packet, 2) ?? 0) !== 0xffffffff) return null;
        const encrypted = getField(packet, 5);
        if (!(encrypted instanceof Uint8Array) || encrypted.length > 300) throw new Error("Expected encrypted class packet.");
        if (Number(getField(packet, 3) ?? 0) !== keyInfo.hash) throw new Error("Channel key/hash does not match.");
        const plain = new Uint8Array(await crypto.subtle.decrypt(
            { name: "AES-CTR", counter: nonce(id, from), length: 64 }, keyInfo.key, encrypted));
        const data = decodeFields(plain);
        if (Number(getField(data, 1) ?? 0) !== 1) return null;
        const payload = getField(data, 2);
        if (!(payload instanceof Uint8Array) || payload.length > 233) throw new Error("Invalid text payload.");
        return { from: nodeId(from), packetId: id, channel, message: decoder.decode(payload),
            timestamp: new Date().toISOString(), direction: "received" };
    }
    function buildPressure(identity, rawValue, date = new Date()) {
        const name = identity.trim().toLowerCase();
        const value = Number(rawValue);
        if (!/^[a-z0-9_!.-]{1,64}$/.test(name)) throw new Error("Use a short application identity with letters, digits, _, !, . or -.");
        if (String(rawValue).trim() === "" || !Number.isFinite(value) || value <= 0 || value > 2000) {
            throw new Error("Enter a pressure greater than 0 and at most 2000 hPa.");
        }
        return { node_id: name, timestamp: date.toISOString(), data_packs: [{ variable: "barometric_pressure", value }] };
    }
    function readPressure(text) {
        try {
            const data = JSON.parse(text);
            if (typeof data.node_id !== "string" || !Array.isArray(data.data_packs) || !Number.isFinite(Date.parse(data.timestamp))) return null;
            const item = data.data_packs.find(pack => pack?.variable === "barometric_pressure" &&
                typeof pack.value === "number" && Number.isFinite(pack.value) && pack.value > 0 && pack.value <= 2000);
            return item ? { node: data.node_id.toLowerCase(), value: item.value, timestamp: data.timestamp } : null;
        } catch { return null; }
    }
    return Object.freeze({ prepareKey, encode, decode, parseNode, nodeId, buildPressure, readPressure });
})();
