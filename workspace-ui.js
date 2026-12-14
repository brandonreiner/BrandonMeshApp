(() => {
    "use strict";
    const $ = id => document.getElementById(id);
    document.querySelectorAll("[data-view]").forEach(button => {
        if (button.tagName !== "BUTTON") return;
        button.addEventListener("click", () => {
            document.querySelector(".workspace").dataset.view = button.dataset.view;
            document.querySelectorAll("button[data-view]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
        });
    });
    document.querySelectorAll("[data-activity]").forEach(button => button.addEventListener("click", () => {
        const names = { messages: "activityMessages", log: "activityLog", api: "activityApi" };
        Object.entries(names).forEach(([name, id]) => { $(id).hidden = name !== button.dataset.activity; });
        document.querySelectorAll("[data-activity]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    }));
    function sync() {
        $("headerBluetooth").textContent = $("status").textContent;
        $("headerMqtt").textContent = $("mqttStatus").textContent;
        if ($("mqttStatus").textContent.startsWith("MQTT connected")) $("mqttSettings").open = false;
    }
    ["status", "mqttStatus"].forEach(id => new MutationObserver(sync).observe($(id), { childList: true, characterData: true, subtree: true }));
    $("mqttConnectBtn").addEventListener("click", () => {
        if (!$("mqttPassword").value || !$("mqttPsk").value || !$("mqttNodeId").value) $("mqttSettings").open = true;
    });
    sync();
})();
