
// Brandon Mesh App
// Connected Devices II
// Bluetooth, Channels, Send and Receive Messages

let meshDevice = null;
let meshServer = null;
let meshService = null;
let radioNodeId = "";
let radioReadyAt = 0;
let lastEnvironmentRequestAt = 0;

let toRadio = null;
let fromRadio = null;
let fromNum = null;

let connecting = false;
let reading = false;
let readPending = false;
let configComplete = false;
let sending = false;

let selectedChannel = "";
let selectedChannelIndex = null;

const channels = new Map();
const receivedMessages = [];

const CONFIG_ID = 1;
const BROADCAST_ADDRESS = 0xFFFFFFFF;
const TEXT_MESSAGE_APP = 1;

const DEFAULT_MESSAGE =
    "Hello from Brandon Mesh App!";

// ==================================================
// Meshtastic Bluetooth UUIDs
// ==================================================

const MESH_SERVICE_UUID =
    "6ba1b218-15a8-461f-9fa8-5dcae273eafd";

const TO_RADIO_UUID =
    "f75c76d2-129e-4dad-a1dd-7866124401e7";

const FROM_RADIO_UUID =
    "2c55e69e-4993-11ed-b878-0242ac120002";

const FROM_NUM_UUID =
    "ed9da18c-a800-4f66-a670-aa7547e34453";

// ==================================================
// HTML Elements
// ==================================================

const statusText =
    document.getElementById("status");

const connectBtn =
    document.getElementById("connectBtn");

const channelStatus =
    document.getElementById("channelStatus");

const channelName =
    document.getElementById("channelName");

const sendBtn =
    document.getElementById("sendBtn");

const output =
    document.getElementById("output");

const senderInput =
    document.getElementById("senderName");

const messageInput =
    document.getElementById("message");

// Default test message

senderInput.value = "Brandon R";

messageInput.value = DEFAULT_MESSAGE;

// Create channel selection list

const channelList =
    document.createElement("datalist");

channelList.id = "availableChannels";

document.body.appendChild(channelList);

channelName.setAttribute(
    "list",
    "availableChannels"
);

// ==================================================
// Create Message Log
// ==================================================

const logSection = document.createElement("section");

const logHeading = document.createElement("h2");

logHeading.textContent = "Activity log";

const messageLog = document.createElement("pre");

messageLog.style.whiteSpace = "pre-wrap";
messageLog.style.overflowWrap = "anywhere";
messageLog.style.maxHeight = "350px";
messageLog.style.overflowY = "auto";
messageLog.style.padding = "12px";
messageLog.style.backgroundColor = "#f3f4f6";
messageLog.style.fontSize = "13px";

messageLog.textContent =
    "No messages received yet.\n";

const clearButton = document.createElement("button");

clearButton.textContent = "Clear Log";

clearButton.addEventListener("click", () => {

    receivedMessages.length = 0;

    messageLog.textContent = "";

});

logSection.appendChild(logHeading);
logSection.appendChild(messageLog);
logSection.appendChild(clearButton);

(document.getElementById("activityLog") || document.body).appendChild(logSection);

// ==================================================
// Logging
// ==================================================

function addLog(message) {

    const time = new Date().toLocaleTimeString();

    messageLog.textContent +=
        "[" + time + "] " + message + "\n";

    messageLog.scrollTop =
        messageLog.scrollHeight;

    // Bound the log during long-running phone bridge sessions.
    if (messageLog.textContent.length > 60000) {
        messageLog.textContent = messageLog.textContent.slice(-40000);
    }

    console.log(message);

}

// ==================================================
// Protobuf Encoding
// ==================================================

function encodeVarint(value) {

    let number = BigInt(value);

    const bytes = [];

    while (number > 127n) {

        bytes.push(
            Number((number & 127n) | 128n)
        );

        number >>= 7n;

    }

    bytes.push(Number(number));

    return bytes;

}

function encodeVarintField(field, value) {

    return [

        ...encodeVarint(field * 8),

        ...encodeVarint(value)

    ];

}

function encodeFixed32Field(field, value) {

    const number = value >>> 0;

    return [

        ...encodeVarint(field * 8 + 5),

        number & 255,

        (number >>> 8) & 255,

        (number >>> 16) & 255,

        (number >>> 24) & 255

    ];

}

function encodeBytesField(field, bytes) {

    return [

        ...encodeVarint(field * 8 + 2),

        ...encodeVarint(bytes.length),

        ...bytes

    ];

}

// ==================================================
// Protobuf Decoding
// ==================================================

function decodeFields(bytes) {

    const fields = [];

    let offset = 0;

    function readVarint() {

        let value = 0n;

        let shift = 0n;

        while (
            offset < bytes.length &&
            shift < 70n
        ) {

            const byte = bytes[offset++];

            value |=
                BigInt(byte & 127) << shift;

            if ((byte & 128) === 0) {

                return value;

            }

            shift += 7n;

        }

        throw new Error("Invalid varint");

    }

    while (offset < bytes.length) {

        const tag = Number(readVarint());

        const fieldNumber =
            Math.floor(tag / 8);

        const wireType = tag % 8;

        let value;

        if (fieldNumber === 0) {

            throw new Error("Invalid field");

        }

        if (wireType === 0) {

            value = readVarint();

        } else if (wireType === 1) {

            if (offset + 8 > bytes.length) {

                throw new Error("Invalid fixed64");

            }

            value = bytes.slice(
                offset,
                offset + 8
            );

            offset += 8;

        } else if (wireType === 2) {

            const length =
                Number(readVarint());

            if (length > bytes.length - offset) {

                throw new Error("Invalid length");

            }

            value = bytes.slice(
                offset,
                offset + length
            );

            offset += length;

        } else if (wireType === 5) {

            if (offset + 4 > bytes.length) {

                throw new Error("Invalid fixed32");

            }

            value = new DataView(

                bytes.buffer,

                bytes.byteOffset + offset,

                4

            ).getUint32(0, true);

            offset += 4;

        } else {

            throw new Error(
                "Unsupported wire type " + wireType
            );

        }

        fields.push({

            number: fieldNumber,

            wireType: wireType,

            value: value

        });

    }

    return fields;

}

function getField(fields, number) {

    return fields.find(

        field => field.number === number

    )?.value;

}

// ==================================================
// Update Channel List
// ==================================================

function updateChannelList() {

    channelList.replaceChildren();

    const enabledChannels = Array.from(

        channels.values()

    ).filter(channel => channel.role !== 0);

    enabledChannels.sort(

        (a, b) => a.index - b.index

    );

    for (const channel of enabledChannels) {

        const option =
            document.createElement("option");

        option.value = channel.name;

        option.label =
            "Channel " + channel.index;

        channelList.appendChild(option);

    }

    if (selectedChannelIndex === null) {

        channelStatus.textContent =

            "Available channels: " +

            enabledChannels.map(

                channel =>

                    channel.name +
                    " (" + channel.index + ")"

            ).join(", ");

    }

}

// ==================================================
// Decode Channel Configuration
// ==================================================

function decodeChannel(bytes) {

    const fields = decodeFields(bytes);

    const index = Number(
        getField(fields, 1) ?? 0
    );

    const settingsBytes =
        getField(fields, 2);

    const role = Number(
        getField(fields, 3) ?? 0
    );

    if (role === 0 || !settingsBytes) {

        channels.delete(index);

        updateChannelList();

        return;

    }

    const settings =
        decodeFields(settingsBytes);

    const nameBytes =
        getField(settings, 3);

    let name = nameBytes

        ? new TextDecoder().decode(nameBytes)

        : "";

    if (!name) {

        name = index === 0

            ? "Primary"

            : "Channel " + index;

    }

    channels.set(index, {

        index: index,

        name: name,

        role: role

    });

    console.log(

        "Channel discovered:",

        index,

        name

    );

    updateChannelList();

}

// ==================================================
// Decode Incoming Text Messages
// ==================================================

function decodeMeshPacket(bytes) {

    const fields = decodeFields(bytes);

    const from = Number(
        getField(fields, 1) ?? 0
    );

    const to = Number(
        getField(fields, 2) ?? 0
    );

    const channelIndex = Number(
        getField(fields, 3) ?? 0
    );

    const packetId = Number(
        getField(fields, 6) ?? 0
    );

    const decodedBytes =
        getField(fields, 4);

    if (!decodedBytes) return;

    const data = decodeFields(decodedBytes);

    const portNum = Number(
        getField(data, 1) ?? 0
    );

    const payload = getField(data, 2);

    // Environment telemetry may be broadcast, phone-only, or a unicast reply.
    // It must be handled before the existing broadcast-text filter.
    if (portNum === 67 && payload instanceof Uint8Array && window.BrandonEnvironment &&
        ("!" + from.toString(16).padStart(8, "0")) === window.BrandonEnvironment.OWN_NODE &&
        radioNodeId === window.BrandonEnvironment.OWN_NODE) {
        try {
            const environment = window.BrandonEnvironment.decode(payload);
            if (environment) document.dispatchEvent(new CustomEvent("mesh-environment", { detail: {
                ...environment, from: radioNodeId, packetId, source: "BLE",
                viaMqtt: Boolean(getField(fields, 14) ?? 0),
                radioReady: configComplete, radioReadyAt, receivedAt: Date.now()
            }}));
        } catch { addLog("[BLE] Invalid environment telemetry ignored."); }
        return;
    }

    // Only process broadcast text messages

    if (
        portNum !== TEXT_MESSAGE_APP ||
        !payload ||
        to !== BROADCAST_ADDRESS
    ) {

        return;

    }

    const text =
        new TextDecoder().decode(payload);

    const nodeId = "!" +

        from.toString(16).padStart(8, "0");

    if (
        packetId !== 0 &&
        receivedMessages.some(

            item =>
                item.from === nodeId &&
                item.packetId === packetId

        )
    ) {

        return;

    }

    receivedMessages.push({

        from: nodeId,

        packetId: packetId,

        channelIndex: channelIndex,

        message: text,

        time: new Date().toLocaleTimeString()

    });

    document.dispatchEvent(new CustomEvent("mesh-message", { detail: {
        direction: "received", from: nodeId, to: "!ffffffff",
        packetId, channelIndex,
        viaMqtt: Boolean(getField(fields, 14) ?? 0),
        decodedData: decodedBytes.slice(),
        channel: channels.get(channelIndex)?.name || "Channel " + channelIndex,
        message: text, timestamp: new Date().toISOString()
    }}));
    if (receivedMessages.length > 500) receivedMessages.shift();

    // Only display messages from selected channel

    if (channelIndex === selectedChannelIndex) {

        addLog(

            "RECEIVED [" +

            selectedChannel +

            "] " +

            nodeId +

            ": " +

            text

        );

    }

}

// ==================================================
// Process FromRadio Packet
// ==================================================

function processRadioPacket(bytes) {

    try {

        const fields = decodeFields(bytes);

        for (const field of fields) {

            // FromRadio.my_info.my_node_num identifies the actual radio sender.
            if (field.number === 3 && field.wireType === 2) {
                const nodeNumber = Number(getField(decodeFields(field.value), 1) ?? 0);
                if (nodeNumber) {
                    radioNodeId = "!" + nodeNumber.toString(16).padStart(8, "0");
                    document.dispatchEvent(new CustomEvent("mesh-node", { detail: radioNodeId }));
                }
            }

            // FromRadio.packet

            if (
                field.number === 2 &&
                field.wireType === 2
            ) {

                decodeMeshPacket(field.value);

            }

            // FromRadio.channel

            if (
                field.number === 10 &&
                field.wireType === 2
            ) {

                decodeChannel(field.value);

            }

            // FromRadio.config_complete_id

            if (
                field.number === 7 &&
                field.wireType === 0
            ) {

                const configId =
                    Number(field.value);

                if (configId === CONFIG_ID) {

                    configComplete = true;
                    radioReadyAt = Date.now();
                    document.dispatchEvent(new CustomEvent("mesh-ready", { detail: radioReadyAt }));

                    updateChannelList();

                    statusText.textContent =

                        "Connected to " +

                        (meshDevice.name ||
                            "Mesh Radio") +

                        " - Channels loaded";

                    statusText.style.color =
                        "green";

                    addLog(
                        "Radio configuration complete."
                    );

                    console.table(
                        Array.from(channels.values())
                    );

                }

            }

        }

    } catch (error) {

        console.error(

            "Packet decoding error:",

            error

        );

    }

}

// ==================================================
// Read Radio Packets
// ==================================================

async function readRadioPackets() {

    readPending = true;

    if (reading || sending) return;

    reading = true;

    try {

        while (readPending && !sending) {

            readPending = false;

            while (

                meshDevice?.gatt?.connected &&

                fromRadio &&

                !sending

            ) {

                const data =
                    await fromRadio.readValue();

                if (data.byteLength === 0) {

                    break;

                }

                const bytes = new Uint8Array(

                    data.buffer,

                    data.byteOffset,

                    data.byteLength

                );

                console.log(

                    "Radio packet received:",

                    bytes.length,

                    "bytes"

                );

                processRadioPacket(bytes);

            }

        }

    } catch (error) {

        console.error(
            "Radio read error:",
            error
        );

    } finally {

        reading = false;

    }

}

// ==================================================
// Clear Connection State
// ==================================================

function clearConnectionState() {

    radioNodeId = "";
    radioReadyAt = 0;
    lastEnvironmentRequestAt = 0;
    document.dispatchEvent(new CustomEvent("mesh-node", { detail: "" }));

    meshServer = null;
    meshService = null;

    toRadio = null;
    fromRadio = null;
    fromNum = null;

    configComplete = false;

    readPending = false;

    selectedChannel = "";
    selectedChannelIndex = null;

    channels.clear();

    receivedMessages.length = 0;

    channelList.replaceChildren();

    channelStatus.textContent =
        "No channel selected";

    channelStatus.style.color = "black";

}

// ==================================================
// Bluetooth Disconnection
// ==================================================

function handleDisconnect() {

    clearConnectionState();

    statusText.textContent =
        "Disconnected";

    statusText.style.color = "red";

    addLog("Mesh device disconnected.");

}

// ==================================================
// Connect to Mesh Device
// ==================================================

connectBtn.addEventListener("click", async () => {

    if (

        connecting ||

        reading ||

        sending ||

        meshDevice?.gatt?.connected

    ) {

        return;

    }

    connecting = true;

    connectBtn.disabled = true;

    try {

        if (!navigator.bluetooth) {

            throw new Error(

                "Web Bluetooth is not supported."

            );

        }

        clearConnectionState();

        statusText.textContent =
            "Searching for mesh devices...";

        statusText.style.color = "orange";

        meshDevice =
            await navigator.bluetooth.requestDevice({

                acceptAllDevices: true,

                optionalServices: [
                    MESH_SERVICE_UUID
                ]

            });

        meshDevice.removeEventListener(

            "gattserverdisconnected",

            handleDisconnect

        );

        meshDevice.addEventListener(

            "gattserverdisconnected",

            handleDisconnect

        );

        statusText.textContent =
            "Connecting...";

        meshServer =
            await meshDevice.gatt.connect();

        meshService =
            await meshServer.getPrimaryService(

                MESH_SERVICE_UUID

            );

        toRadio =
            await meshService.getCharacteristic(

                TO_RADIO_UUID

            );

        fromRadio =
            await meshService.getCharacteristic(

                FROM_RADIO_UUID

            );

        fromNum =
            await meshService.getCharacteristic(

                FROM_NUM_UUID

            );

        console.log("ToRadio ready");
        console.log("FromRadio ready");
        console.log("FromNum ready");

        fromNum.addEventListener(

            "characteristicvaluechanged",

            readRadioPackets

        );

        await fromNum.startNotifications();

        console.log("Notifications enabled");

        statusText.textContent =
            "Requesting radio configuration...";

        const configRequest =
            new Uint8Array([

                0x18,

                CONFIG_ID

            ]);

        await toRadio.writeValueWithResponse(

            configRequest

        );

        console.log(
            "Radio configuration requested"
        );

        await readRadioPackets();

        if (!meshDevice.gatt.connected) {

            throw new Error(

                "Radio disconnected during configuration."

            );

        }

        if (!configComplete) {

            statusText.textContent =

                "Connected - Waiting for configuration";

        }

        console.log(

            "Connection initialized:",

            new Date().toLocaleTimeString()

        );

    } catch (error) {

        if (meshDevice?.gatt?.connected) {

            meshDevice.gatt.disconnect();

        }

        clearConnectionState();

        statusText.textContent =

            "Connection failed: " +

            error.message;

        statusText.style.color = "red";

        console.error(

            "Connection error:",

            error

        );

    } finally {

        connecting = false;

        connectBtn.disabled = false;

    }

});

// ==================================================
// Select Actual Radio Channel
// ==================================================

document.getElementById("addChannelBtn")

    .addEventListener("click", () => {

        if (!meshDevice?.gatt?.connected) {

            alert("Connect to your mesh device first.");

            return;

        }

        if (!configComplete) {

            alert("Radio configuration is still loading.");

            return;

        }

        const requestedChannel =
            channelName.value.trim();

        const match = Array.from(

            channels.values()

        ).find(channel =>

            channel.name.toLowerCase() ===

            requestedChannel.toLowerCase()

        );

        if (!match) {

            alert("Channel not found on your radio.");

            return;

        }

        selectedChannel = match.name;

        selectedChannelIndex = match.index;

        channelStatus.textContent =

            "Selected channel: " +

            selectedChannel +

            " (Index " +

            selectedChannelIndex +

            ")";

        channelStatus.style.color = "green";

        messageLog.textContent = "";

        addLog(

            "Selected channel: " +

            selectedChannel

        );

        // Display previously received messages
        // from this channel during this session

        for (const item of receivedMessages) {

            if (
                item.channelIndex ===
                selectedChannelIndex
            ) {

                messageLog.textContent +=

                    "[" + item.time + "] " +

                    "RECEIVED [" +

                    selectedChannel +

                    "] " +

                    item.from +

                    ": " +

                    item.message + "\n";

            }

        }

    });

// ==================================================
// Encode Outgoing Meshtastic Message
// ==================================================

function createTextPacket(message, channelIndex) {

    const payload =
        new TextEncoder().encode(message);

    if (payload.length > 200) {

        throw new Error(

            "Message exceeds 200 UTF-8 bytes."

        );

    }

    const packetId =

        crypto.getRandomValues(

            new Uint32Array(1)

        )[0] || 1;

    // Data protobuf

    const decodedData = [

        ...encodeVarintField(

            1,

            TEXT_MESSAGE_APP

        ),

        ...encodeBytesField(

            2,

            payload

        )

    ];

    // MeshPacket protobuf

    const meshPacket = [

        // Destination: broadcast

        ...encodeFixed32Field(

            2,

            BROADCAST_ADDRESS

        ),

        // Channel index

        ...encodeVarintField(

            3,

            channelIndex

        ),

        // Decoded application data

        ...encodeBytesField(

            4,

            decodedData

        ),

        // Unique packet ID

        ...encodeFixed32Field(

            6,

            packetId

        ),

        // Hop limit

        ...encodeVarintField(

            9,

            3

        )

    ];

    // ToRadio.packet protobuf

    const packet = new Uint8Array([

        ...encodeBytesField(

            1,

            meshPacket

        )

    ]);

    return {

        packet: packet,

        packetId: packetId

    };

}

// ==================================================
// Send Actual Mesh Message
// ==================================================

async function sendMeshText() {

    if (sending || connecting) return;

    if (!meshDevice?.gatt?.connected || !toRadio) {

        alert("Connect to your mesh device first.");

        return;

    }

    if (!configComplete) {

        alert("Radio configuration is not complete.");

        return;

    }

    if (selectedChannelIndex === null) {

        alert("Select a channel first.");

        return;

    }

    const sender = senderInput.value.trim()

        || "Brandon R";

    const message = messageInput.value.trim()

        || DEFAULT_MESSAGE;

    const formattedMessage =

        sender + ": " + message;

    const channel = selectedChannel;

    const index = selectedChannelIndex;

    sending = true;

    sendBtn.disabled = true;
    document.getElementById("bluetoothOnlyBtn").disabled = true;

    try {

        // Avoid overlapping Bluetooth read/write
        // operations.

        const deadline = Date.now() + 5000;

        while (reading) {

            if (Date.now() > deadline) {

                throw new Error(
                    "Radio is busy reading packets."
                );

            }

            await new Promise(

                resolve => setTimeout(resolve, 50)

            );

        }

        if (!meshDevice?.gatt?.connected || !toRadio) {

            throw new Error("Radio disconnected.");

        }

        const result = createTextPacket(

            formattedMessage,

            index

        );

        console.log(

            "Writing mesh packet:",

            result.packet.length,

            "bytes"

        );

        await toRadio.writeValueWithResponse(

            result.packet

        );

        document.dispatchEvent(new CustomEvent("mesh-message", { detail: {
            direction: "submitted", from: radioNodeId || sender, to: "!ffffffff",
            packetId: result.packetId, channelIndex: index, channel,
            message: formattedMessage, timestamp: new Date().toISOString()
        }}));

        output.textContent = JSON.stringify({

            channel: channel,

            channelIndex: index,

            sender: sender,

            message: message,

            packetId: result.packetId,

            status: "Bluetooth write successful",

            meshDelivery: "Not yet verified"

        }, null, 2);

        addLog(

            "SUBMITTED TO RADIO [" +

            channel +

            "] " +

            formattedMessage

        );

    } catch (error) {

        addLog(

            "SEND FAILED: " +

            error.message

        );

        output.textContent =

            "Send failed: " +

            error.message;

        console.error(

            "Transmission error:",

            error

        );

    } finally {

        sending = false;

        sendBtn.disabled = false;
        document.getElementById("bluetoothOnlyBtn").disabled = false;

        if (meshDevice?.gatt?.connected) {

            readRadioPackets();

        }

    }

}
sendBtn.addEventListener("click", sendMeshText);
document.getElementById("bluetoothOnlyBtn").addEventListener("click", sendMeshText);

// Separate raw JSON path; ordinary Bluetooth text sending above is preserved.
window.BrandonMeshRadio = Object.freeze({
    getNodeId: () => radioNodeId,
    isReady: () => Boolean(meshDevice?.gatt?.connected && configComplete),
    async requestEnvironment() {
        if (sending || connecting) throw new Error("Bluetooth is busy. Try again shortly.");
        if (!meshDevice?.gatt?.connected || !toRadio || !configComplete) throw new Error("Connect Bluetooth and wait for configuration first.");
        if (radioNodeId !== window.BrandonEnvironment.OWN_NODE) throw new Error("Connect the configured physical radio !89ac7721.");
        if (Date.now() - lastEnvironmentRequestAt < 60000) throw new Error("Wait 60 seconds between local telemetry requests.");
        const packetId = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
        // Empty environment_metrics selects the requested Telemetry oneof.
        const data = [...encodeVarintField(1, 67), ...encodeBytesField(2, [0x1a, 0x00]), ...encodeVarintField(3, 1)];
        const packet = new Uint8Array(encodeBytesField(1, [
            ...encodeFixed32Field(2, parseInt(radioNodeId.slice(1), 16)),
            ...encodeBytesField(4, data), ...encodeFixed32Field(6, packetId),
            ...encodeVarintField(9, 0)
        ]));
        sending = true;
        sendBtn.disabled = true;
        try {
            const deadline = Date.now() + 5000;
            while (reading) {
                if (Date.now() > deadline) throw new Error("Radio is busy reading packets.");
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            if (!meshDevice?.gatt?.connected || !toRadio) throw new Error("Radio disconnected.");
            await toRadio.writeValueWithResponse(packet);
            lastEnvironmentRequestAt = Date.now();
            addLog("[BLE] Requested environment telemetry from the local node, hop limit 0; broadcast interval unchanged.");
            return packetId;
        } finally {
            sending = false;
            sendBtn.disabled = false;
            if (meshDevice?.gatt?.connected) readRadioPackets();
        }
    },
    async sendRawText(text) {
        if (sending || connecting) throw new Error("Bluetooth is busy. Try again shortly.");
        if (!meshDevice?.gatt?.connected || !toRadio) throw new Error("Connect Bluetooth first.");
        if (!configComplete || selectedChannelIndex === null) throw new Error("Load and select a radio channel first.");
        if (selectedChannel !== "SENG3240") throw new Error("Select SENG3240 before sending class pressure data.");
        const index = selectedChannelIndex;
        const channel = selectedChannel;
        sending = true;
        sendBtn.disabled = true;
        try {
            const deadline = Date.now() + 5000;
            while (reading) {
                if (Date.now() > deadline) throw new Error("Radio is busy reading packets.");
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            if (!meshDevice?.gatt?.connected || !toRadio) throw new Error("Radio disconnected.");
            const result = createTextPacket(text, index);
            await toRadio.writeValueWithResponse(result.packet);
            document.dispatchEvent(new CustomEvent("mesh-message", { detail: {
                direction: "submitted", from: radioNodeId || "Local radio", to: "!ffffffff",
                measurementKind: "Manual / simulated test",
                packetId: result.packetId, channelIndex: index, channel,
                message: text, timestamp: new Date().toISOString()
            }}));
            addLog("[BLE] Pressure JSON submitted to radio; mesh delivery unverified.");
            return result;
        } finally {
            sending = false;
            sendBtn.disabled = false;
            if (meshDevice?.gatt?.connected) readRadioPackets();
        }
    }
});
