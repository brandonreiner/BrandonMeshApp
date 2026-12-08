
// Brandon Mesh App
// Connected Devices II

let selectedChannel = "";
let meshDevice = null;
let meshServer = null;
let meshService = null;

let toRadio = null;
let fromRadio = null;
let fromNum = null;

let reading = false;
let readPending = false;
let connecting = false;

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

const statusText = document.getElementById("status");
const connectBtn = document.getElementById("connectBtn");

// ==================================================
// 1. Read Incoming Radio Packets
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

            while (meshDevice?.gatt?.connected && fromRadio) {

                const data = await fromRadio.readValue();

                if (data.byteLength === 0) {
                    break;
                }

                console.log(
                    "Radio packet received:",
                    data.byteLength,
                    "bytes"
                );

            }

        }

    } catch (error) {

        console.error("Radio read error:", error);

    } finally {

        reading = false;

    }

}

// ==================================================
// 2. Handle Bluetooth Disconnection
// ==================================================

function handleDisconnect() {

    meshServer = null;
    meshService = null;

    toRadio = null;
    fromRadio = null;
    fromNum = null;

    reading = false;
    readPending = false;

    statusText.textContent = "Disconnected";
    statusText.style.color = "red";

    console.log(
        "Mesh device disconnected:",
        new Date().toLocaleTimeString()
    );

}

// ==================================================
// 3. Bluetooth Connection
// ==================================================

connectBtn.addEventListener("click", async () => {

    if (connecting || meshDevice?.gatt?.connected) {
        return;
    }

    connecting = true;
    connectBtn.disabled = true;

    try {

        if (!navigator.bluetooth) {
            throw new Error("Web Bluetooth is not supported.");
        }

        statusText.textContent =
            "Searching for mesh devices...";

        statusText.style.color = "orange";

        // Discover Bluetooth devices
        meshDevice = await navigator.bluetooth.requestDevice({

            acceptAllDevices: true,

            optionalServices: [
                MESH_SERVICE_UUID
            ]

        });

        statusText.textContent = "Connecting...";

        // Monitor disconnections
        meshDevice.removeEventListener(
            "gattserverdisconnected",
            handleDisconnect
        );

        meshDevice.addEventListener(
            "gattserverdisconnected",
            handleDisconnect
        );

        // Establish Bluetooth connection
        meshServer = await meshDevice.gatt.connect();

        console.log("Connected device:", meshDevice);

        // Access Meshtastic Bluetooth service
        meshService = await meshServer.getPrimaryService(
            MESH_SERVICE_UUID
        );

        console.log("Mesh service:", meshService);

        // Access communication characteristics
        toRadio = await meshService.getCharacteristic(
            TO_RADIO_UUID
        );

        fromRadio = await meshService.getCharacteristic(
            FROM_RADIO_UUID
        );

        fromNum = await meshService.getCharacteristic(
            FROM_NUM_UUID
        );

        console.log("ToRadio ready:", toRadio);
        console.log("FromRadio ready:", fromRadio);
        console.log("FromNum ready:", fromNum);

        // ==========================================
        // Enable Incoming Packet Notifications
        // ==========================================

        fromNum.addEventListener(
            "characteristicvaluechanged",
            readRadioPackets
        );

        await fromNum.startNotifications();

        console.log("Notifications enabled");

        // ==========================================
        // Request Meshtastic Radio Configuration
        // ==========================================

        statusText.textContent =
            "Requesting radio configuration...";

        // Protobuf ToRadio.want_config_id = 1
        const configRequest = new Uint8Array([
            0x18,
            0x01
        ]);

        await toRadio.writeValueWithResponse(
            configRequest
        );

        console.log("Radio configuration requested");

        // Read available radio packets
        await readRadioPackets();

        if (!meshDevice.gatt.connected) {
            throw new Error(
                "Radio disconnected during configuration."
            );
        }

        // Update connection status
        statusText.textContent =
            "Connected to " + (meshDevice.name || "Mesh Radio");

        statusText.style.color = "green";

        console.log(
            "Connection initialized:",
            new Date().toLocaleTimeString()
        );

    } catch (error) {

        if (meshDevice?.gatt?.connected) {
            meshDevice.gatt.disconnect();
        }

        meshServer = null;
        meshService = null;

        toRadio = null;
        fromRadio = null;
        fromNum = null;

        reading = false;
        readPending = false;

        statusText.textContent =
            "Connection failed: " + error.message;

        statusText.style.color = "red";

        console.error("Connection error:", error);

    } finally {

        connecting = false;
        connectBtn.disabled = false;

    }

});

// ==================================================
// 4. Add Channel
// ==================================================

document.getElementById("addChannelBtn")
    .addEventListener("click", () => {

        const channel = document
            .getElementById("channelName")
            .value.trim();

        if (channel === "") {

            alert("Please enter a channel name.");

            return;

        }

        selectedChannel = channel;

        document.getElementById("channelStatus")
            .textContent =
                "Selected channel: " + selectedChannel;

        console.log("Selected channel:", selectedChannel);

    });

// ==================================================
// 5. Format Message
// ==================================================

document.getElementById("sendBtn")
    .addEventListener("click", () => {

        const sender = document
            .getElementById("senderName")
            .value.trim();

        const message = document
            .getElementById("message")
            .value.trim();

        if (!selectedChannel || !sender || !message) {

            alert("Please complete all fields.");

            return;

        }

        const formattedMessage = {

            channel: selectedChannel,
            sender: sender,
            message: message

        };

        document.getElementById("output")
            .textContent =
                JSON.stringify(formattedMessage, null, 2);

        console.log("Formatted message:", formattedMessage);

        console.log(
            "Message formatted locally. Transmission not implemented."
        );

    });
