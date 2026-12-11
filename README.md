# Brandon Mesh App

Meshtastic Bluetooth messaging, class-compatible encrypted MQTT, and a manual barometric-pressure dashboard. Static HTML/JavaScript; no build step.

## Phone setup

1. Deploy index.html, style.css, script.js, mesh-mqtt.js, and bridge.js together to GitHub Pages or another HTTPS host. Reload the app in Bluefy.
2. Connect the radio and select its existing SENG3240 channel. Existing Bluetooth text messaging remains available.
3. Under Class MQTT Connection, confirm the endpoint, msh/US root, SENG3240 channel, and meshdev username. The endpoint is taken from Christian's class reference project; availability and access still require live testing.
4. Enter the broker password and full Base64 channel PSK privately in the app. Do not commit them or add them to URLs. Only full 16-byte or 32-byte PSKs are supported. Password and key inputs clear when a connection starts; credentials stay in memory for the active session and are never written to browser storage.
5. The MQTT sender ID loads from Bluetooth radio configuration. For MQTT-only use, enter your actual !xxxxxxxx radio ID; the Bluetooth device name suffix alone is insufficient. The application payload identity is separately set to brandon.
6. Connect MQTT, then use Send pressure via MQTT with the manual 1013.25 hPa test value. UTC timestamps are generated on send. The separate Bluetooth pressure button sends raw JSON without a sender prefix. This form does not read a physical sensor.
7. Check class API after allowing time for gateway forwarding. It issues GET requests only, never uploads by HTTP. A matching node, value, and timestamp confirms observation in the API, not which gateway route delivered it.

## Transport and dashboard

MQTT subscribes to msh/US/2/e/SENG3240/# and publishes binary Meshtastic ServiceEnvelope packets under msh/US/2/e/SENG3240/!<gateway-radio-id>. Data(TEXT_MESSAGE_APP) is encrypted with AES-CTR using the Meshtastic packet-ID/sender nonce and channel hash. The old custom brandonmesh.text.v1/events transport is no longer used.

Ordinary text can be sent separately by Bluetooth or MQTT. Pressure uses node_id, timestamp, and data_packs with variable barometric_pressure and a numeric hPa value. Existing Bluetooth ordinary-text messages keep their sender prefix; sensor JSON does not have one. Bluetooth retains its existing 200-byte text limit; MQTT permits up to 233 payload bytes.

Bluetooth-to-MQTT forwarding is optional and off initially. Enable it only when acting as the phone bridge. It forwards matching-channel received broadcast text, retaining the original sender, packet ID, and complete decoded Data bytes. It skips packets marked via MQTT and suppresses duplicates. MQTT reception never automatically writes to the radio. Keep Bluefy in the foreground and the phone awake; background suspension can stop the bridge.

The dashboard shows up to 200 messages and the latest received pressure. It merges duplicate packet identities from Bluetooth and MQTT with bounded history. Local send success, MQTT broker acknowledgment, received broker messages, and class API observation are distinct states. QoS 1 publishes are not retained. New messages received while offline are not queued; already submitted publishes can finish after reconnect. An acknowledgment timeout means delivery is unknown, so avoid repeatedly resending a test without checking.

API checking supports common timestamped record-array and nested pressure shapes and shows the raw JSON if the schema differs. Browser access requires API CORS support. An absent reading does not prove barometric_pressure is unsupported. Neither the class receiver's current allowlist nor MQTT-to-API forwarding has been verified. No history endpoint or separate HTTP upload is needed for the initial live test.

No secrets are included. MQTT.js 5.10.4 loads from jsDelivr and requires internet access. MQTT never connects or publishes automatically on page load. Class API refresh is enabled initially and performs GET requests once per second while the page is visible, with at most one request in progress. Uncheck the refresh checkbox to pause. Slow requests reduce the effective refresh rate; backgrounding Bluefy also pauses refresh.

The class sensor cards show all twelve assigned variables, including verification key, both temperatures, ambient humidity, pressure, both soil moisture readings, door state, light, school presence, air quality, and grade. Null or absent values display No reading; zero and false remain valid readings. Each card shows source and measurement timestamp separately from the last API check time. Unchanged cards are preserved between polls. Pressure uses hPa; other numeric measurements retain the API value without assuming units. No Bluetooth or MQTT connection is required to view the API dashboard.

## Validation

Run `node tests/mesh.test.cjs` with Node.js. Tests use synthetic keys and simulated Bluetooth, MQTT, and API responses. They cover an independent AES-CTR ciphertext comparison, pressure validation, class topics, raw Bluetooth JSON, preservation of ordinary text sending, and timestamp-sensitive API matching. Live Bluefy, broker, gateway, and API verification remain separate deployment checks.
