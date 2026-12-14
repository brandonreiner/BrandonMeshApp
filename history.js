// Timestamped observations only. This store never publishes sensor data.
window.BrandonHistory = (() => {
    const key = "brandon-sensor-history-v1", limit = 500;
    let series = {};
    try { const saved = JSON.parse(localStorage.getItem(key)); if (saved && typeof saved === "object" && !Array.isArray(saved)) series = saved; } catch {}
    for (const id of Object.keys(series)) {
        const item = series[id];
        if (!item || !Array.isArray(item.points) || typeof item.label !== "string") { delete series[id]; continue; }
        item.points = item.points.filter(p => p && Number.isFinite(p.time) && ["number", "string", "boolean"].includes(typeof p.value) && (typeof p.value !== "number" || Number.isFinite(p.value))).sort((a,b)=>a.time-b.time).slice(-limit);
    }
    let persistent = true;
    function add(id, label, value, timestamp, source) {
        const time = Date.parse(timestamp);
        if (!Number.isFinite(time) || !["number", "string", "boolean"].includes(typeof value) || (typeof value === "number" && !Number.isFinite(value))) return false;
        if (!Object.hasOwn(series, id)) {
            if (Object.keys(series).length >= 32) return false;
            Object.defineProperty(series, id, {value:{label,points:[]}, enumerable:true, configurable:true});
        }
        const item = series[id];
        if (item.points.some(p=>p.time===time && p.source===source && p.value===value)) return false;
        item.points.push({time,value,source}); item.points.sort((a,b)=>a.time-b.time); item.points = item.points.slice(-limit);
        try { localStorage.setItem(key, JSON.stringify(series)); persistent = true; } catch { persistent = false; }
        document.dispatchEvent(new CustomEvent("sensor-history", {detail:id}));
        return true;
    }
    return Object.freeze({add, entries:()=>Object.entries(series), persistent:()=>persistent, limit});
})();
