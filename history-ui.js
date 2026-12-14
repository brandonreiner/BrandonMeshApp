(() => {
 const $=id=>document.getElementById(id), store=window.BrandonHistory, dialog=$('historyDialog');
 let selected=null, focusReturn=null;
 const format=v=>typeof v==='number'?String(Number(v.toFixed(2))):String(v);
 function draw(canvas,points,large=false){
  const width=Math.max(120,canvas.clientWidth),height=large?260:62,scale=devicePixelRatio||1;
  canvas.width=width*scale;canvas.height=height*scale;
  const c=canvas.getContext('2d');c.scale(scale,scale);c.clearRect(0,0,width,height);c.font='11px Arial';c.fillStyle='#52677e';
  const data=points.filter(p=>typeof p.value==='number'||typeof p.value==='boolean');
  if(!data.length){c.fillText(points.length?'Text history - click to view':'Waiting for readings',8,height/2);return;}
  const values=data.map(p=>Number(p.value)),min=Math.min(...values),max=Math.max(...values),pad=(max-min)*.1||.5,low=min-pad,high=max+pad,start=data[0].time,end=data.at(-1).time,left=large?58:8,top=large?20:7,bottom=large?height-32:height-7;
  const x=p=>left+(p.time-start)/(end-start||1)*(width-left-10),y=p=>bottom-(Number(p.value)-low)/(high-low)*(bottom-top);
  if(large){c.fillText(format(high),2,top+4);c.fillText(format(low),2,bottom);c.strokeStyle='#dce4ed';c.beginPath();c.moveTo(left,top);c.lineTo(left,bottom);c.lineTo(width-8,bottom);c.stroke();}
  c.strokeStyle='#2563eb';c.lineWidth=2;c.beginPath();data.forEach((p,i)=>i?c.lineTo(x(p),y(p)):c.moveTo(x(p),y(p)));c.stroke();c.fillStyle='#2563eb';
  for(const p of data){c.beginPath();c.arc(x(p),y(p),large?3:2,0,Math.PI*2);c.fill();}
  if(large){c.fillStyle='#52677e';c.fillText(new Date(start).toLocaleTimeString(),left,height-8);if(end!==start)c.fillText(new Date(end).toLocaleTimeString(),Math.max(left+95,width-100),height-8);}
 }
 function detail(){
  if(!dialog.open||!selected)return;
  const item=store.entries().find(([id])=>id===selected)?.[1],points=item?.points||[],latest=points.at(-1);
  $('historyTitle').textContent=item?.label||focusReturn?.dataset.label||'Sensor history';
  $('historyCurrent').textContent=latest?format(latest.value)+' - '+new Date(latest.time).toLocaleString():'No timestamped readings stored yet.';
  draw($('historyChart'),points,true);$('historyCount').textContent=points.length+' stored readings. Latest 100 listed below.';$('historyRows').replaceChildren();
  for(const p of points.slice(-100).reverse()){const tr=document.createElement('tr');for(const text of [new Date(p.time).toLocaleString(),format(p.value),p.source]){const td=document.createElement('td');td.textContent=text;tr.appendChild(td);}$('historyRows').appendChild(tr);}
  $('historyNote').textContent=(store.persistent()?'Saved in this browser':'Session history only; storage unavailable')+' - Up to 500 observations per series. Physical and API sources remain separate.';
 }
 function mount(card,id,label){
  if(card.querySelector('.mini-history'))return;
  const button=document.createElement('button');button.className='mini-history';button.dataset.label=label;button.dataset.series=id;button.setAttribute('aria-label','Enlarge '+label+' graph and stored readings');
  const canvas=document.createElement('canvas');canvas.setAttribute('aria-hidden','true');button.appendChild(canvas);const caption=document.createElement('span');caption.className='mini-caption';button.appendChild(caption);
  button.addEventListener('click',()=>{selected=id;focusReturn=button;dialog.showModal();detail();});card.appendChild(button);
 }
 function render(){
  for(const [element,id,label] of [['physicalPressure','physical:pressure','Physical pressure (hPa)'],['physicalTemperature','physical:temperature','Physical temperature (°F)'],['physicalHumidity','physical:humidity','Physical humidity (% RH)']])mount($(element).parentElement,id,label);
  document.querySelectorAll('#classSensors [data-history-id]').forEach(card=>mount(card,card.dataset.historyId,card.querySelector('h4').textContent));
  const entries=new Map(store.entries());document.querySelectorAll('.mini-history').forEach(button=>{const points=entries.get(button.dataset.series)?.points||[];draw(button.querySelector('canvas'),points);button.querySelector('span').textContent=points.length?'View '+points.length+' readings - latest '+format(points.at(-1).value):'Enlarge - no stored readings';});detail();
 }
 $('historyClose').addEventListener('click',()=>dialog.close());dialog.addEventListener('close',()=>{if(focusReturn?.isConnected)focusReturn.focus();});
 dialog.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();dialog.close();}});
 dialog.addEventListener('click',e=>{if(e.target===dialog){const b=dialog.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dialog.close();}});
 document.addEventListener('sensor-history',render);new MutationObserver(render).observe($('classSensors'),{childList:true});new ResizeObserver(render).observe(document.querySelector('.readings-pane'));
 document.querySelectorAll('button[data-view]').forEach(b=>b.addEventListener('click',()=>requestAnimationFrame(render)));render();
})();
