// Explicit, device-local opt-in. No credentials are embedded in this application.
window.BrandonCredentials = (() => {
    const $=id=>document.getElementById(id), key="brandon-mqtt-credentials-v1";
    const binding=()=>JSON.stringify([$("brokerUrl").value.trim(),$("mqttUsername").value,$("mqttTopic").value.trim(),$("mqttChannel").value.trim()]);
    function forget() {
        try { localStorage.removeItem(key); $("credentialStatus").textContent="Saved credentials removed from this browser."; }
        catch { $("credentialStatus").textContent="Browser storage is unavailable; saved credentials could not be removed."; }
        $("rememberCredentials").checked=false;
    }
    function save() {
        if(!$("rememberCredentials").checked)return;
        try {
            localStorage.setItem(key,JSON.stringify({binding:binding(),password:$("mqttPassword").value,psk:$("mqttPsk").value}));
            $("credentialStatus").textContent="Credentials saved on this device. They are not encrypted in browser storage.";
        } catch { $("credentialStatus").textContent="Could not save credentials. Browser storage may be blocked or full."; }
    }
    function restore() {
        try {
            const saved=JSON.parse(localStorage.getItem(key));
            if(!saved || typeof saved.password!=="string" || typeof saved.psk!=="string")return;
            if(saved.binding!==binding()) { $("credentialStatus").textContent="Saved credentials belong to different broker settings.";return; }
            $("mqttPassword").value=saved.password;$("mqttPsk").value=saved.psk;$("rememberCredentials").checked=true;
            $("credentialStatus").textContent="Using credentials saved in this browser. Connect MQTT when ready.";
        } catch { /* Private browsing/storage may be unavailable. */ }
    }
    $("rememberCredentials").addEventListener("change",()=>{
        if(!$("rememberCredentials").checked)forget();
        else if($("mqttPsk").value)save();
        else $("credentialStatus").textContent="Enter credentials and connect MQTT to save them on this device.";
    });
    $("forgetCredentials").addEventListener("click",()=>{forget();$("mqttPassword").value="";$("mqttPsk").value="";});
    ["brokerUrl","mqttUsername","mqttTopic","mqttChannel"].forEach(id=>$(id).addEventListener("change",()=>{
        if(!$("rememberCredentials").checked)return;
        $("mqttPassword").value="";$("mqttPsk").value="";$("rememberCredentials").checked=false;
        restore();
    }));
    restore();
    return Object.freeze({save,restore});
})();
