
// Brandon Mesh App
// Connected Devices II

let selectedChannel = "";
let meshDevice = null;
let meshServer = null;
let meshService = null;

const MESH_SERVICE_UUID =
    "6ba1b218-15a8-461f-9fa8-5dcae273eafd";

const statusText = document.getElementById("status");

// 1. Bluetooth Connection
document.getElementById("connectBtn").addEventListener("click", async () => {

    try {
        if (!navigator.bluetooth) {
            throw new Error("Web Bluetooth is not supported.");
        }

        if (meshDevice?.gatt?.connected) {
            return;
        }

        statusText.textContent = "Searching for mesh devices...";
        statusText.style.color = "orange";

        meshDevice = await navigator.bluetooth.requestDevice({
            filters: [
                { services: [MESH_SERVICE_UUID] }
            ]
        });

        statusText.textContent = "Connecting...";

        meshDevice.addEventListener("gattserverdisconnected", () => {

            meshServer = null;
            meshService = null;

            statusText.textContent = "Disconnected";
            statusText.style.color = "red";

        });

        meshServer = await meshDevice.gatt.connect();

        meshService = await meshServer.getPrimaryService(
            MESH_SERVICE_UUID
        );

        statusText.textContent =
            "Connected to " + meshDevice.name;

        statusText.style.color = "green";

        console.log("Connected device:", meshDevice);
        console.log("Mesh service:", meshService);

    } catch (error) {

        if (meshDevice?.gatt?.connected) {
            meshDevice.gatt.disconnect();
        }

        statusText.textContent =
            "Connection failed: " + error.message;

        statusText.style.color = "red";

        console.error(error);
    }

});

// 2. Add Channel
document.getElementById("addChannelBtn").addEventListener("click", () => {

    const channel = document.getElementById("channelName").value.trim();

    if (channel === "") {
        alert("Please enter a channel name.");
        return;
    }

    selectedChannel = channel;

    document.getElementById("channelStatus").textContent =
        "Selected channel: " + selectedChannel;

});

// 3. Format Message
document.getElementById("sendBtn").addEventListener("click", () => {

    const sender = document.getElementById("senderName").value.trim();
    const message = document.getElementById("message").value.trim();

    if (!selectedChannel || !sender || !message) {
        alert("Please complete all fields.");
        return;
    }

    const formattedMessage = {
        channel: selectedChannel,
        sender: sender,
        message: message
    };

    document.getElementById("output").textContent =
        JSON.stringify(formattedMessage, null, 2);

});
