
// Brandon Mesh App
// Connected Devices II
// Bluetooth communication and channel decoding

let selectedChannel = "";
let selectedChannelIndex = null;

let meshDevice = null;
let meshServer = null;
let meshService = null;

let toRadio = null;
let fromRadio = null;
let fromNum = null;

let reading = false;
let readPending = false;
let connecting = false;
let configComplete = false;

const channels = new Map();
const CONFIG_ID = 1;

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

const statusText = document.getElementById("status");
const connectBtn = document.getElementById("connectBtn");
const channelStatus = document.getElementById("channelStatus");
const channelName = document.getElementById("channelName");

// Create channel list without modifying HTML

const channelList = document.createElement("datalist");

channelList.id = "availableChannels";

document.body.appendChild(channelList);

channelName.setAttribute("list", "availableChannels");

// ==================================================
// Protobuf Decoder
// ==================================================

function decodeFields(bytes) {

    const fields = [];

    let offset = 0;

    function readVarint() {

        let value = 0n;
        let shift = 0n;

        while (offset < bytes.length && shift < 70n) {

            const byte = bytes[offset++];

            value |= BigInt(byte & 0x7F) << shift;

            if ((byte & 0x80) === 0) {
                return value;
            }

            shift += 7n;

        }

        throw new Error("Invalid protobuf varint.");

    }

    while (offset < bytes.length) {

        const tag = Number(readVarint());

        const fieldNumber = Math.floor(tag / 8);
        const wireType = tag % 8;

        let value;

        if (fieldNumber === 0) {
            throw new Error("Invalid protobuf field.");
        }

        if (wireType === 0) {

            value = readVarint();

        } else if (wireType === 1) {

            if (offset + 8 > bytes.length) {
                throw new Error("Invalid fixed64 field.");
            }

            value = bytes.slice(offset, offset + 8);
            offset += 8;

        } else if (wireType === 2) {

            const length = Number(readVarint());

            if (length > bytes.length - offset) {
                throw new Error("Invalid protobuf length.");
            }

            value = bytes.slice(offset, offset + length);
            offset += length;

        } else if (wireType === 5) {

            if (offset + 4 > bytes.length) {
                throw new Error("Invalid fixed32 field.");
            }

            value = new DataView(
                bytes.buffer,
                bytes.byteOffset + offset,
                4
            ).getUint32(0, true);

            offset += 4;

        } else {

            throw new Error(
                "Unsupported wire type: " + wireType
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

// ==================================================
// Retrieve Individual Protobuf Field
// ==================================================

function getField(fields, number) {

    return fields.find(
        field => field.number === number
    )?.value;

}

// ==================================================
// Update Available Channels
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

        const option = document.createElement("option");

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

    const settingsBytes = getField(fields, 2);

    const role = Number(
        getField(fields, 3) ?? 0
    );

    if (role === 0 || !settingsBytes) {

        channels.delete(index);

        updateChannelList();

        return;

    }

    const settings = decodeFields(settingsBytes);

    const nameBytes = getField(settings, 3);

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
// Decode FromRadio Packet
// ==================================================

function processRadioPacket(bytes) {

    try {

        const fields = decodeFields(bytes);

        for (const field of fields) {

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

                const configId = Number(field.value);

                if (configId === CONFIG_ID) {

                    configComplete = true;

                    console.log(
                        "Radio configuration complete."
                    );

                    console.table(
                        Array.from(channels.values())
                    );

                    updateChannelList();

                    statusText.textContent =
                        "Connected to " +
                        (meshDevice.name || "Mesh Radio") +
                        " - Channels loaded";

                    statusText.style.color = "green";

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
// Read Incoming Radio Packets
// ==================================================

async function readRadioPackets() {

    readPending = true;

    if (reading) {
        return;
    }

    reading = true;

    try {

        while (readPending) {

            readPending = false;

            while (
                meshDevice?.gatt?.connected &&
                fromRadio
            ) {

                const data = await fromRadio.readValue();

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

        console.error("Radio read error:", error);

    } finally {

        reading = false;

    }

}

// ==================================================
// Clear Connection State
// ==================================================

function clearConnectionState() {

    meshServer = null;
    meshService = null;

    toRadio = null;
    fromRadio = null;
    fromNum = null;

    readPending = false;
    configComplete = false;

    selectedChannel = "";
    selectedChannelIndex = null;

    channels.clear();

    channelList.replaceChildren();

    channelStatus.textContent =
        "No channel selected";

}

// ==================================================
// Bluetooth Disconnection
// ==================================================

function handleDisconnect() {

    clearConnectionState();

    statusText.textContent = "Disconnected";
    statusText.style.color = "red";

    console.log(
        "Mesh device disconnected:",
        new Date().toLocaleTimeString()
    );

}

// ==================================================
// Bluetooth Connection
// ==================================================

connectBtn.addEventListener("click", async () => {

    if (
        connecting ||
        reading ||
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

        meshDevice = await navigator.bluetooth.requestDevice({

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

        statusText.textContent = "Connecting...";

        meshServer = await meshDevice.gatt.connect();

        console.log(
            "Connected device:",
            meshDevice.name
        );

        meshService = await meshServer.getPrimaryService(
            MESH_SERVICE_UUID
        );

        console.log("Mesh service ready");

        toRadio = await meshService.getCharacteristic(
            TO_RADIO_UUID
        );

        fromRadio = await meshService.getCharacteristic(
            FROM_RADIO_UUID
        );

        fromNum = await meshService.getCharacteristic(
            FROM_NUM_UUID
        );

        console.log("ToRadio ready");
        console.log("FromRadio ready");
        console.log("FromNum ready");

        // Enable incoming packet notifications

        fromNum.addEventListener(
            "characteristicvaluechanged",
            readRadioPackets
        );

        await fromNum.startNotifications();

        console.log("Notifications enabled");

        // Request configuration

        statusText.textContent =
            "Requesting radio configuration...";

        const configRequest = new Uint8Array([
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

            statusText.style.color = "orange";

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
            "Connection failed: " + error.message;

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

            alert(
                "Radio configuration is still loading."
            );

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

            alert(
                "Channel not found on your radio."
            );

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

        console.log(
            "Selected channel:",
            selectedChannel,
            "Index:",
            selectedChannelIndex
        );

    });

// ==================================================
// Format Message
// ==================================================

document.getElementById("sendBtn")
    .addEventListener("click", () => {

        if (!meshDevice?.gatt?.connected) {

            alert("Connect to your mesh device first.");

            return;

        }

        if (selectedChannelIndex === null) {

            alert("Select a channel first.");

            return;

        }

        const sender = document
            .getElementById("senderName")
            .value.trim();

        const message = document
            .getElementById("message")
            .value.trim();

        if (!sender || !message) {

            alert("Please complete all fields.");

            return;

        }

        const formattedMessage = {

            channel: selectedChannel,

            channelIndex: selectedChannelIndex,

            sender: sender,

            message: message

        };

        document.getElementById("output")
            .textContent =
                JSON.stringify(formattedMessage, null, 2);

        console.log(
            "Formatted message:",
            formattedMessage
        );

        console.log(
            "Message formatted locally. " +
            "Radio transmission not implemented yet."
        );

    });
