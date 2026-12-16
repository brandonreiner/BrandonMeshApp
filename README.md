# Brandon Mesh App

Meshtastic Bluetooth messaging, class-compatible encrypted MQTT, physical environment telemetry, and a class dashboard. Static HTML/JavaScript; no build step.

## Phone setup

1. Deploy index.html, style.css, script.js, mesh-mqtt.js, environment.js, physical-sensors.js, and bridge.js together to GitHub Pages or another HTTPS host. Reload the app in Bluefy.
2. Connect the radio and select its existing SENG3240 channel. Existing Bluetooth text messaging remains available.
3. Under Class MQTT Connection, confirm the endpoint, msh/US root, SENG3240 channel, and meshdev username. The endpoint is taken from Christian's class reference project; availability and access still require live testing.
4. Enter the broker password and full Base64 channel PSK privately in the app. Do not commit them or add them to URLs. Only full 16-byte or 32-byte PSKs are supported. Password and key inputs clear when a connection starts unless you enable Remember credentials on this device. That option stores and restores them in this browser only; see the credential storage section below.
5. The MQTT sender ID loads from Bluetooth radio configuration. For MQTT-only use, enter your actual !xxxxxxxx radio ID; the Bluetooth device name suffix alone is insufficient. The application payload identity is separately set to brandon.
6. Connect Bluetooth to the configured LILYGO TBEAM S3 CORE (!89ac7721) and connect MQTT with the same radio ID. Automatic physical pressure publishing is initially enabled. Wait for a new environment sample. Manual entry remains inside the collapsed Manual / simulated pressure test section; it has no prefilled measurement.
7. Check class API after allowing time for gateway forwarding. It issues GET requests only, never uploads by HTTP. A matching node, value, and timestamp confirms observation in the API, not which gateway route delivered it.

## Transport and dashboard

## Physical environment integration

The physical dashboard decodes TELEMETRY_APP (67) using the official [telemetry protobuf](https://github.com/meshtastic/protobufs/blob/master/meshtastic/telemetry.proto): Telemetry.time is fixed32 field 1, environment_metrics is field 3; the optional float32 fields are temperature 1, relative_humidity 2 and barometric_pressure 3. Missing fields remain missing, including valid zero humidity/temperature. Nonfinite or implausible fields are not published. DeviceMetrics and other variants are ignored. Only BLE packets whose sender and connected radio identity both equal !89ac7721 enter the physical view; unicast responses are supported. NodeInfo caches, MQTT echoes and packets marked via_mqtt never become physical input.

Physical pressure is hPa. Radio temperature is retained in Celsius internally and converted to Fahrenheit for display. Relative humidity is percent. Automatic temperature and humidity uploads are disabled; Celsius/Fahrenheit requirements for the class API have not been confirmed by a class specification. User preference for Fahrenheit establishes local display only.

New pressure samples are published as compact class JSON with node_id brandon, variable barometric_pressure, and the ORIGINAL radio measurement timestamp. New telemetry must arrive after radio configuration and the current MQTT connection, be at most 120 seconds old, have a known timestamp no more than 5 seconds ahead, and contain valid pressure. No displayed or offline sample is replayed when MQTT connects or publishing is re-enabled. Repeated timestamps/older readings are not new samples, even with different packet IDs; identical values with newer timestamps can be new measurements. Each timestamp is claimed before encryption or publication, with a nonsecret localStorage high-water mark where available. Failed or unknown sends are not automatically retried by the app. Already submitted QoS 1 traffic may be retried by MQTT.js with its original measurement timestamp. Run one bridge tab per radio; no cross-device distributed deduplication is claimed.

The dedicated physical cards and log labels distinguish physical input from Manual / simulated test messages. Class API JSON does not contain provenance, so arbitrary API readings are not labeled physical. Sensor values may remain visible after disconnect but their original measurement time remains visible; they are not resubmitted. Local radio time must be valid and agree reasonably with the phone/computer clock.

The firmware's [environment module](https://github.com/meshtastic/firmware/blob/master/src/modules/Telemetry/EnvironmentTelemetry.cpp) separates phone-only telemetry from the mesh update interval and supports an environment request/reply. Its [header](https://github.com/meshtastic/firmware/blob/master/src/modules/Telemetry/EnvironmentTelemetry.h) currently specifies a 60-second phone interval. Thus the configured 1800-second mesh broadcast interval need not change. The optional Request local environment telemetry button sends an empty environment_metrics selector with want_response to the own radio ID, hop limit 0, over BLE, at most once a minute. It does not write module configuration or broadcast a mesh request. Installed-firmware handling of this self-request must be verified on the hardware; no response is promised. Passive phone telemetry is the fallback. The dashboard's one-second API polling does not cause one-second sensor or mesh requests.

## Existing messaging

MQTT subscribes to msh/US/2/e/SENG3240/# and publishes binary Meshtastic ServiceEnvelope packets under msh/US/2/e/SENG3240/!<gateway-radio-id>. Data(TEXT_MESSAGE_APP) is encrypted with AES-CTR using the Meshtastic packet-ID/sender nonce and channel hash. The old custom brandonmesh.text.v1/events transport is no longer used.

Ordinary text can be sent separately by Bluetooth or MQTT. Pressure uses node_id, timestamp, and data_packs with variable barometric_pressure and a numeric hPa value. Existing Bluetooth ordinary-text messages keep their sender prefix; sensor JSON does not have one. Bluetooth retains its existing 200-byte text limit; MQTT permits up to 233 payload bytes.

Bluetooth-to-MQTT forwarding is optional and off initially. Enable it only when acting as the phone bridge. It forwards matching-channel received broadcast text, retaining the original sender, packet ID, and complete decoded Data bytes. It skips packets marked via MQTT and suppresses duplicates. MQTT reception never automatically writes to the radio. Keep Bluefy in the foreground and the phone awake; background suspension can stop the bridge.

The dashboard shows up to 200 messages and the latest received pressure. It merges duplicate packet identities from Bluetooth and MQTT with bounded history. Local send success, MQTT broker acknowledgment, received broker messages, and class API observation are distinct states. QoS 1 publishes are not retained. New messages received while offline are not queued; already submitted publishes can finish after reconnect. An acknowledgment timeout means delivery is unknown, so avoid repeatedly resending a test without checking.

API checking supports common timestamped record-array and nested pressure shapes and shows the raw JSON if the schema differs. Browser access requires API CORS support. An absent reading does not prove barometric_pressure is unsupported. Neither the class receiver's current allowlist nor MQTT-to-API forwarding has been verified. No history endpoint or separate HTTP upload is needed for the initial live test.

No secrets are included. MQTT.js 5.10.4 loads from jsDelivr and requires internet access. MQTT never connects or publishes automatically on page load. Class API refresh is enabled initially and performs GET requests once per second while the page is visible, with at most one request in progress. Uncheck the refresh checkbox to pause. Slow requests reduce the effective refresh rate; backgrounding Bluefy also pauses refresh.

The class sensor cards show all twelve assigned variables, including verification key, both temperatures, ambient humidity, pressure, both soil moisture readings, door state, light, school presence, air quality, and grade. Null or absent values display No reading; zero and false remain valid readings. Each card shows source and measurement timestamp separately from the last API check time. Unchanged cards are preserved between polls. Pressure uses hPa; other numeric measurements retain the API value without assuming units. No Bluetooth or MQTT connection is required to view the API dashboard.

## Validation

Sensor history graphs retain up to 500 timestamped observations per series in browser local storage. Physical pressure, Fahrenheit temperature, and relative humidity are separate from class API series. Repeated API polls of the same source, value, and measurement timestamp do not add duplicate points. Numeric/boolean values are graphed; each physical and class sensor card includes a small graph beside its current value. Click or tap its graph to open a larger chart and a table of the latest 100 observations. Close the dialog with Close, Escape, or a click outside it. Text variables have a reading table instead of a numeric plot. History starts when this version observes a reading; it does not fetch older server history, publish stored readings, or synchronize between browsers/devices. Clearing browser site data removes saved history. When storage is unavailable, history lasts only for the session.

Run `node tests/mesh.test.cjs` with Node.js. Tests use synthetic keys and simulated Bluetooth, MQTT, and API responses. They cover an independent AES-CTR ciphertext comparison, pressure validation, class topics, raw Bluetooth JSON, preservation of ordinary text sending, and timestamp-sensitive API matching. Live Bluefy, broker, gateway, and API verification remain separate deployment checks.
# Compact workspace and delivery receipts

Desktop uses three panels for connections and sending, live readings, and delivery/activity. Phone and tablet layouts use Controls, Readings, and Activity tabs. Expanded settings and long message logs scroll inside their panels.

Each pressure submission is tracked separately for this browser session. The existing one-second API check verifies its identity, pressure value, and original measurement timestamp. Confirmation updates the delivery panel, message row, and physical sensor status, and remains verified if a later API response contains a different reading. Older verified submissions cannot mark a newer pending submission as verified.

Broker acknowledgment and receiving the app's own MQTT echo are displayed separately. Neither proves a mesh route. An independent mesh receipt would require the receiving gateway to return a correlated acknowledgment; this browser app does not fabricate or transmit acknowledgment packets. The API observation confirms that the matching reading reached the class API, without identifying the gateway path.

## Remember MQTT credentials
Credentials remain runtime input and are never embedded in the repository. Select Remember credentials on this device to save the password and channel PSK in this browser local storage. They are stored without encryption and accessible to this browser profile and scripts on this origin. Leave the option off on shared computers. Saved credentials are bound to the endpoint, username, topic root and channel. Forget saved credentials removes the saved copy and clears the inputs; it does not disconnect an existing MQTT session. Each device/browser requires its own initial entry. Clearing site data also removes saved credentials.
