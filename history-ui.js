(() => {
    const $ = id=>document.getElementById(id), store=window.BrandonHistory;
    const select=$("historySeries"), canvas=$("historyChart");
    let chosen=false;
    function render() {
        const entries=store.entries(), selected=select.value;
        select.replaceChildren();
        for (const [id,item] of entries) { const option=document.createElement("option"); option.value=id;option.textContent=item.label;select.appendChild(option); }
        if(entries.some(([id])=>id===selected)) select.value=selected;
        if(!chosen) { const preferred=["physical:pressure","api:barometric_pressure"].find(id=>entries.some(([key])=>key===id)); if(preferred)select.value=preferred; }
        const item=entries.find(([id])=>id===select.value)?.[1], points=item?.points || [];
        $("historyNote").textContent=(store.persistent()?"Saved in this browser":"Browser storage unavailable; session history only")+" · up to "+store.limit+" readings per series. Collection starts when observed here; API and physical sources stay separate.";
        const latest=points.at(-1);
        $("historyCurrent").textContent=latest?String(latest.value)+" · "+new Date(latest.time).toLocaleString():"Waiting for timestamped readings.";
        const ctx=canvas.getContext("2d"), width=Math.max(250,canvas.clientWidth), height=150, scale=window.devicePixelRatio||1;
        canvas.width=width*scale;canvas.height=height*scale;ctx.scale(scale,scale);ctx.clearRect(0,0,width,height);
        ctx.font="12px Arial";ctx.fillStyle="#52677e";
        const numeric=points.filter(p=>typeof p.value==="number" || typeof p.value==="boolean");
        if(!numeric.length) ctx.fillText(points.length?"Text readings are listed below.":"Waiting for readings…",12,70);
        else {
            const values=numeric.map(p=>Number(p.value)), low=Math.min(...values),high=Math.max(...values),range=high-low||1;
            const start=numeric[0].time,end=numeric.at(-1).time;
            ctx.fillText(high.toFixed(2),2,14);ctx.fillText(low.toFixed(2),2,119);
            ctx.strokeStyle="#2563eb";ctx.lineWidth=2;ctx.beginPath();
            numeric.forEach((p,i)=>{const x=58+(p.time-start)/(end-start||1)*(width-72),y=22+(high-Number(p.value))/range*92;i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();
            numeric.forEach(p=>{ctx.beginPath();ctx.arc(58+(p.time-start)/(end-start||1)*(width-72),22+(high-Number(p.value))/range*92,2.5,0,Math.PI*2);ctx.fillStyle="#2563eb";ctx.fill();});
            ctx.fillStyle="#52677e";ctx.fillText(new Date(start).toLocaleTimeString(),58,143);if(end!==start)ctx.fillText(new Date(end).toLocaleTimeString(),Math.max(150,width-95),143);
        }
        $("historyRows").replaceChildren();
        for(const p of points.slice(-20).reverse()){const tr=document.createElement("tr");for(const text of [new Date(p.time).toLocaleString(),String(p.value),p.source]){const td=document.createElement("td");td.textContent=text;tr.appendChild(td);}$("historyRows").appendChild(tr);}
        $("historyCount").textContent=points.length+" stored; showing latest 20 below.";
    }
    document.addEventListener("sensor-history",render);select.addEventListener("change",()=>{chosen=true;render();});
    new ResizeObserver(render).observe(canvas.parentElement);
    document.querySelectorAll("button[data-view]").forEach(button=>button.addEventListener("click",()=>requestAnimationFrame(render)));
    render();
})();
