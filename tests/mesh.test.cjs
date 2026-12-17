// All credentials, keys, API responses and broker responses are synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const {webcrypto, createCipheriv} = require('node:crypto');
// Keep Electron's embedded Node alive while native Web Crypto promises settle.
const keepAlive = setInterval(() => {}, 1000);
test.after(() => clearInterval(keepAlive));
class Element {
    constructor() { Object.assign(this,{value:'',textContent:'',children:[],style:{},listeners:{}}); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    dispatchEvent(event) { for (const fn of this.listeners[event.type] || []) fn(event); }
    async fire(type) { await Promise.all((this.listeners[type] || []).map(fn=>fn({type}))); }
    appendChild(child) { this.children.push(child); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children=children; }
    setAttribute() {}
}
function setup(options = {}) {
    let now = options.now ?? Date.now();
    const storage = options.storage || new Map();
    class Clock extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    const elements=new Map(), document=new Element(), sent=[], requests=[], subscriptions=[], timers=[];
    const $=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
    Object.assign(document,{getElementById:$,createElement:()=>new Element(),body:new Element()});
    for(const [id,value] of Object.entries({brokerUrl:'wss://example.invalid/mqtt',mqttTopic:'msh/US',mqttChannel:'SENG3240',
        mqttNodeId:'!12347a68',mqttUsername:'test-user',mqttPassword:'test-only',mqttPsk:Buffer.alloc(32,7).toString('base64'),
        sensorNodeId:'brandon',pressureValue:'1013.25',apiUrl:'https://example.invalid/sensor-api'}))$(id).value=value;
    let client, api=[];
    const context=vm.createContext({document,Date:Clock,crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,Uint32Array,DataView,ArrayBuffer,
        localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)},
        URL,AbortController,setTimeout,clearTimeout,setInterval:(fn,ms)=>{timers.push({fn,ms});return timers.length;},location:{protocol:'https:'},navigator:{},
        console:{log(){},table(){},error(){}},atob:globalThis.atob,CustomEvent:class{constructor(type,o){this.type=type;this.detail=o.detail;}},
        alert:message=>{throw Error(message);},fetch:async(url,options)=>{requests.push(options);return{ok:true,text:async()=>JSON.stringify(api)};},
        mqtt:{connect(){const handlers={};client={connected:false,on:(name,fn)=>{handlers[name]=fn;},
            emit:(name,...args)=>handlers[name]?.(...args),subscribe:(topic,options,cb)=>{subscriptions.push(topic);cb(null,[{qos:1}]);},
            publish:(topic,bytes,options,cb)=>{sent.push({topic,bytes,options});cb(null);},end:()=>{client.connected=false;client.emit('close');}};return client;}}});
    context.window=context;
    const run=code=>vm.runInContext(code,context);
    for(const file of ['script.js','mesh-mqtt.js','environment.js','history.js','physical-sensors.js','delivery.js','bridge.js'])run(fs.readFileSync(path.join(__dirname,'..',file),'utf8'));
    return{$,run,context,sent,requests,subscriptions,timers,storage,now:()=>now,advance:ms=>{now+=ms;},setApi:value=>{api=value;},async connect(){await $('mqttConnectBtn').fire('click');assert.ok(client);client.connected=true;client.emit('connect');return client;}};
}
test('pressure JSON and AES-CTR agree with independent Node crypto',async()=>{
    const h=setup(),p=h.context.BrandonMeshProtocol;
    const payload=p.buildPressure('Brandon','1013.25',new Date('2026-12-10T00:00:00Z'));
    assert.equal(payload.node_id,'brandon');assert.equal(payload.data_packs[0].value,1013.25);
    for(const value of ['',-1,'NaN',2001])assert.throws(()=>p.buildPressure('brandon',value));
    const keyInfo=await p.prepareKey(Buffer.alloc(32,7).toString('base64'),'SENG3240');
    const bytes=await p.encode({text:'test',from:'!12347a68',packetId:123,channel:'SENG3240',keyInfo});
    h.context.bytes=bytes;
    const cipherBytes=h.run('getField(decodeFields(getField(decodeFields(bytes),1)),5)');
    const iv=Buffer.alloc(16);iv.writeUInt32LE(123,0);iv.writeUInt32LE(0x12347a68,8);
    const cipher=createCipheriv('aes-256-ctr',Buffer.alloc(32,7),iv);
    assert.deepEqual(Buffer.from(cipherBytes),Buffer.concat([cipher.update(Buffer.from([8,1,18,4,116,101,115,116])),cipher.final()]));
    assert.equal((await p.decode(bytes,'SENG3240',keyInfo)).message,'test');
    await assert.rejects(()=>p.decode(bytes,'WrongChannel',keyInfo));
    await assert.rejects(()=>p.prepareKey('AQ==','SENG3240'));
    await assert.rejects(()=>p.decode(new Uint8Array([255]),'SENG3240',keyInfo));
});

test('credentials require opt-in, survive reload, stay bound to broker and can be forgotten',async()=>{
    const code=fs.readFileSync(path.join(__dirname,'..','credentials.js'),'utf8');
    const h=setup();h.run(code);h.context.BrandonCredentials.save();
    assert.equal(h.storage.has('brandon-mqtt-credentials-v1'),false);
    h.$('rememberCredentials').checked=true;await h.$('rememberCredentials').fire('change');
    assert.equal(h.storage.has('brandon-mqtt-credentials-v1'),true);
    const next=setup({storage:h.storage});next.$('mqttPassword').value='';next.$('mqttPsk').value='';next.run(code);
    assert.equal(next.$('mqttPassword').value,'test-only');assert.equal(next.$('rememberCredentials').checked,true);
    next.$('brokerUrl').value='wss://other.invalid/mqtt';next.$('mqttPassword').value='';next.context.BrandonCredentials.restore();
    assert.equal(next.$('mqttPassword').value,'');
    await next.$('forgetCredentials').fire('click');assert.equal(h.storage.has('brandon-mqtt-credentials-v1'),false);
    assert.equal(next.$('mqttPsk').value,'');
});

test('history persists timestamped samples, deduplicates polls and separates physical/API sources',()=>{
    const h=setup(),store=h.context.BrandonHistory,time='2026-12-14T18:00:00Z';
    assert.equal(store.add('api:pressure','API',990,time,'brandon'),true);
    assert.equal(store.add('api:pressure','API',990,time,'brandon'),false);
    assert.equal(store.add('api:pressure','API',null,time,'brandon'),false);
    assert.equal(store.add('api:pressure','API',991,'invalid','brandon'),false);
    store.add('physical:pressure','Physical',990,time,'!89ac7721');
    store.add('api:door','Door',false,time,'jose');
    const reloaded=setup({storage:h.storage}).context.BrandonHistory;
    assert.equal(reloaded.entries().length,3);
    assert.equal(reloaded.entries()[0][1].points.length,1);
    for(let i=1;i<=510;i++)store.add('api:pressure','API',990,new Date(Date.parse(time)+i*1000).toISOString(),'brandon');
    assert.equal(store.entries()[0][1].points.length,500);
    assert.equal(h.sent.length,0);
});
test('MQTT pressure uses class topics and API verification requires matching timestamps',async()=>{
    const h=setup(),client=await h.connect();
    assert.equal(h.subscriptions[0],'msh/US/2/e/SENG3240/#');
    assert.equal(h.$('mqttPassword').value,'');assert.equal(h.$('mqttPsk').value,'');
    await h.$('pressureMqttBtn').fire('click');
    assert.equal(h.sent.length,1);assert.equal(h.sent[0].topic,'msh/US/2/e/SENG3240/!12347a68');
    assert.equal(h.sent[0].options.qos,1);assert.equal(h.sent[0].options.retain,false);
    const p=h.context.BrandonMeshProtocol,keyInfo=await p.prepareKey(Buffer.alloc(32,7).toString('base64'),'SENG3240');
    const decoded=await p.decode(h.sent[0].bytes,'SENG3240',keyInfo),payload=JSON.parse(decoded.message);
    assert.equal(payload.node_id,'brandon');assert.equal(payload.data_packs[0].variable,'barometric_pressure');
    assert.match(h.$('pressureStatus').textContent,/not yet verified/);
    h.setApi([{...payload,timestamp:'2020-01-01T00:00:00Z'}]);await h.$('apiRefreshBtn').fire('click');
    assert.match(h.$('apiStatus').textContent,/not been matched/);
    h.setApi([payload]);await h.$('apiRefreshBtn').fire('click');assert.match(h.$('apiStatus').textContent,/Matching identity/);
    const classResponse = {values:{barometric_pressure:1013.25},meta:{barometric_pressure:{
        node_id:'brandon',timestamp:new Date(Date.parse(payload.timestamp)+51).toISOString()}}};
    h.setApi(classResponse);await h.$('apiRefreshBtn').fire('click');
    assert.match(h.$('apiStatus').textContent,/Matching identity/);
    assert.equal(h.$('latestPressure').textContent,'1013.25 hPa');
    assert.equal(h.$('deliverySummary').textContent,'Class API delivery verified');
    client.emit('message',h.sent[0].topic,h.sent[0].bytes);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.match(h.$('dashboardMessages').children[0].children[1].textContent,/Verified in class API/);
    h.setApi({...classResponse,meta:{barometric_pressure:{node_id:'brandon',timestamp:'2020-01-01T00:00:00Z'}}});
    await h.$('apiRefreshBtn').fire('click');assert.match(h.$('apiStatus').textContent,/Matching identity/);
    h.setApi({...classResponse,values:{barometric_pressure:null}});
    await h.$('apiRefreshBtn').fire('click');assert.match(h.$('apiStatus').textContent,/Matching identity/);
    h.setApi({...classResponse,meta:{barometric_pressure:{node_id:'other',timestamp:payload.timestamp}}});
    await h.$('apiRefreshBtn').fire('click');assert.match(h.$('apiStatus').textContent,/Matching identity/);
    assert.ok(h.requests.every(request=>request.method==='GET'));
    client.emit('connect');assert.equal(h.subscriptions.length,2);
    await h.$('mqttDisconnectBtn').fire('click');assert.equal(h.$('mqttConnectBtn').disabled,false);
});

test('delivery receipts reject mismatches and keep older verification separate from latest pending submission',()=>{
    const h=setup(),tracker=h.context.BrandonDelivery.create(()=>{});
    const reading={node:'brandon',value:990.5,timestamp:'2026-12-14T18:00:00Z'};
    tracker.track('first',reading);
    for(const mismatch of [{node:'other'},{value:991},{timestamp:'2026-12-14T17:59:00Z'}]) {
        assert.equal(tracker.verify([{...reading,...mismatch}]),0);
        assert.equal(tracker.latest().apiVerified,false);
    }
    tracker.track('second',{...reading,timestamp:'2026-12-14T18:01:00Z'});
    assert.equal(tracker.verify([reading]),1);
    assert.equal(tracker.get('first').apiVerified,true);
    assert.equal(tracker.latest().apiVerified,false);
    tracker.echo('first');tracker.broker('first',false);tracker.verify([]);
    assert.equal(tracker.get('first').apiVerified,true);
    assert.match(tracker.get('first').mesh,/No independent/);
});
test('Bluetooth pressure remains raw JSON and existing text retains its sender prefix',async()=>{
    const h=setup();h.context.writes=[];
    h.run(`meshDevice={gatt:{connected:true}};toRadio={writeValueWithResponse:async packet=>writes.push(packet)};
        configComplete=true;selectedChannel='SENG3240';selectedChannelIndex=1;
        processRadioPacket(new Uint8Array(encodeBytesField(3,encodeVarintField(1,0x12347a68))));`);
    assert.equal(h.$('mqttNodeId').value,'!12347a68');await h.$('pressureBleBtn').fire('click');
    const decode=index=>h.run(`new TextDecoder().decode(getField(decodeFields(getField(decodeFields(getField(decodeFields(writes[${index}]),1)),4)),2))`);
    assert.equal(JSON.parse(decode(0)).data_packs[0].value,1013.25);
    h.$('senderName').value='Brandon R';h.$('message').value='Existing text';await h.$('sendBtn').fire('click');
    assert.equal(decode(1),'Brandon R: Existing text');
    await h.$('bluetoothOnlyBtn').fire('click');
    assert.equal(decode(2),'Brandon R: Existing text');
    assert.equal(h.sent.length,0);
    h.run("selectedChannel='Other';");await assert.rejects(()=>h.context.BrandonMeshRadio.sendRawText('{}'),/SENG3240/);
});

test('class dashboard shows all variables including false, zero, strings and missing values',async()=>{
    const h=setup();
    h.setApi({values:{barometric_pressure:1013.25,door_open:0,is_at_school:false,grade:'C',light_level:0,
        verification_key:'<img src=x>',air_quality:null},meta:{barometric_pressure:{node_id:'brandon',timestamp:'2026-12-11T04:05:09Z'}}});
    await h.$('apiRefreshBtn').fire('click');
    const cards=h.$('classSensors').children;
    assert.equal(cards.length,12);
    const card=label=>cards.find(item=>item.children[0].textContent.startsWith(label+' ·'));
    assert.equal(card('Barometric pressure').children[1].textContent,'1013.25 hPa');
    assert.match(card('Barometric pressure').children[2].textContent,/brandon/);
    assert.equal(card('Door').children[1].textContent,'Closed');
    assert.equal(card('At school').children[1].textContent,'No');
    assert.equal(card('Light level').children[1].textContent,'0');
    assert.equal(card('Air quality').children[1].textContent,'No reading');
    assert.equal(card('Grade').children[1].textContent,'C');
    assert.equal(card('Verification key').children[1].textContent,'<img src=x>');
    await h.$('apiRefreshBtn').fire('click');assert.equal(h.$('classSensors').children[0],cards[0]);
});

test('one-second refresh pauses when hidden or disabled and never overlaps requests',async()=>{
    const h=setup(),timer=h.timers.find(item=>item.ms===1000);
    assert.ok(timer);
    await timer.fn();assert.equal(h.requests.length,0);
    h.$('apiAutoRefresh').checked=true;await timer.fn();assert.equal(h.requests.length,1);
    h.context.document.hidden=true;await timer.fn();assert.equal(h.requests.length,1);
    h.context.document.hidden=false;
    let release, calls=0;
    h.context.fetch=async()=>{calls++;return await new Promise(resolve=>{release=()=>resolve({ok:true,text:async()=>'{}'});});};
    const pending=timer.fn();await timer.fn();assert.equal(calls,1);
    release();await pending;
    h.$('apiAutoRefresh').checked=false;await timer.fn();assert.equal(calls,1);
});

// Independent wire fixtures: little-endian fixed32 and IEEE754 float32.
function v(value) { const result=[];do {let byte=value&127;value>>>=7;result.push(value?byte|128:byte);}while(value);return result; }
function b(field, bytes) { return [...v(field*8+2),...v(bytes.length),...bytes]; }
function f32(field,value) { const bytes=Buffer.alloc(4);bytes.writeUInt32LE(value>>>0);return [...v(field*8+5),...bytes]; }
function fl(field,value) { const bytes=Buffer.alloc(4);bytes.writeFloatLE(value);return [...v(field*8+5),...bytes]; }
function environmentFixture({time=0,temperature,humidity,pressure}={}) {
    const fields=[];
    if(temperature!==undefined)fields.push(...fl(1,temperature));
    if(humidity!==undefined)fields.push(...fl(2,humidity));
    if(pressure!==undefined)fields.push(...fl(3,pressure));
    return new Uint8Array([...f32(1,time),...b(3,fields)]);
}
function attachPhysicalRadio(h) {
    h.run(`meshDevice={gatt:{connected:true}};toRadio={writeValueWithResponse:async packet=>{}};
        configComplete=true;radioReadyAt=${h.now()};radioNodeId='!89ac7721';`);
    h.$('mqttNodeId').value='!89ac7721';h.$('autoPhysicalPressure').checked=true;
}
function deliverEnvironment(h,{time=Math.floor(h.now()/1000),from=0x89ac7721,packetId=77,viaMqtt=false,temperature=18.5,humidity=37.25,pressure=990.75}={}) {
    const payload=environmentFixture({time,temperature,humidity,pressure});
    h.context.incoming=new Uint8Array(b(2,[...f32(1,from),...f32(2,0x89ac7721),...f32(6,packetId),
        ...v(14*8),...v(viaMqtt?1:0),...b(4,[8,67,...b(2,payload)])]));
    h.run('processRadioPacket(incoming)');
}
async function flushPhysical() { await new Promise(resolve=>setTimeout(resolve,40)); }

test('EnvironmentMetrics float32 decoding preserves absent fields and rejects malformed/non-environment payloads',()=>{
    const h=setup(),env=h.context.BrandonEnvironment;
    const sample=env.decode(environmentFixture({time:1800000000,temperature:-5.5,humidity:0,pressure:1002.125}));
    assert.equal(sample.temperatureC,-5.5);assert.equal(sample.relativeHumidity,0);assert.equal(sample.pressureHpa,1002.125);
    assert.equal(sample.timestamp,new Date(1800000000000).toISOString());
    const partial=env.decode(environmentFixture({pressure:1000}));
    assert.equal(partial.temperatureC,null);assert.equal(partial.relativeHumidity,null);assert.equal(partial.timestamp,null);
    assert.equal(env.decode(new Uint8Array(b(2,[]))),null);
    const invalid=env.decode(environmentFixture({temperature:Infinity,humidity:101,pressure:NaN}));
    assert.equal(invalid.temperatureC,null);assert.equal(invalid.relativeHumidity,null);assert.equal(invalid.pressureHpa,null);
    assert.throws(()=>env.decode(new Uint8Array([26,5,13,0])));
});

test('fresh physical BLE sample automatically publishes only pressure with original timestamp and Fahrenheit display',async()=>{
    const h=setup();attachPhysicalRadio(h);await h.connect();h.advance(2000);
    deliverEnvironment(h);await flushPhysical();
    assert.equal(h.sent.length,1);assert.equal(h.$('physicalPressure').textContent,'990.75 hPa');
    assert.equal(h.$('physicalTemperature').textContent,'65.30 °F');assert.equal(h.$('physicalHumidity').textContent,'37.25 % RH');
    const p=h.context.BrandonMeshProtocol,keyInfo=await p.prepareKey(Buffer.alloc(32,7).toString('base64'),'SENG3240');
    const decoded=await p.decode(h.sent[0].bytes,'SENG3240',keyInfo),data=JSON.parse(decoded.message);
    assert.equal(data.node_id,'brandon');assert.equal(data.timestamp,new Date(Math.floor(h.now()/1000)*1000).toISOString());
    assert.equal(data.data_packs.length,1);assert.equal(data.data_packs[0].variable,'barometric_pressure');
    assert.equal(data.data_packs[0].value,990.75);
    deliverEnvironment(h);deliverEnvironment(h,{packetId:78});await flushPhysical();assert.equal(h.sent.length,1);
    h.advance(1000);deliverEnvironment(h,{packetId:79});await flushPhysical();assert.equal(h.sent.length,2);
    assert.match(h.$('physicalStatus').textContent,/acknowledged/);
});

test('physical gate excludes wrong radios, stale/startup, missing-time, future, MQTT and offline data without replay',async()=>{
    const h=setup();attachPhysicalRadio(h);const client=await h.connect();h.advance(2000);
    deliverEnvironment(h,{from:0xabcdef12});await flushPhysical();assert.equal(h.sent.length,0);
    deliverEnvironment(h,{time:Math.floor(h.now()/1000)-600});await flushPhysical();assert.equal(h.sent.length,0);
    deliverEnvironment(h,{time:0});await flushPhysical();assert.equal(h.sent.length,0);
    deliverEnvironment(h,{time:Math.floor(h.now()/1000)+100});await flushPhysical();assert.equal(h.sent.length,0);
    deliverEnvironment(h,{viaMqtt:true});await flushPhysical();assert.equal(h.sent.length,0);
    client.connected=false;client.emit('close');deliverEnvironment(h);await flushPhysical();assert.equal(h.sent.length,0);
    client.connected=true;client.emit('connect');deliverEnvironment(h);await flushPhysical();assert.equal(h.sent.length,0);
    h.advance(1000);deliverEnvironment(h,{time:Math.floor(h.now()/1000)-1});await flushPhysical();assert.equal(h.sent.length,0);
    h.$('autoPhysicalPressure').checked=false;deliverEnvironment(h);await flushPhysical();assert.equal(h.sent.length,0);
    h.$('autoPhysicalPressure').checked=true;deliverEnvironment(h);await flushPhysical();assert.equal(h.sent.length,0);
    h.advance(1000);deliverEnvironment(h);await flushPhysical();assert.equal(h.sent.length,1);
    client.emit('message',h.sent[0].topic,h.sent[0].bytes);await flushPhysical();assert.equal(h.sent.length,1);
});

test('physical timestamp watermark survives reload and uncertain sends are not automatically retried',async()=>{
    const storage=new Map(),h=setup({storage});attachPhysicalRadio(h);const client=await h.connect();h.advance(2000);
    client.publish=()=>{throw new Error('synthetic publish failure');};
    deliverEnvironment(h);await flushPhysical();assert.match(h.$('physicalStatus').textContent,/unknown/);
    deliverEnvironment(h);await flushPhysical();assert.equal(h.sent.length,0);
    const replay=setup({storage,now:h.now()-2000});attachPhysicalRadio(replay);await replay.connect();replay.advance(2000);
    deliverEnvironment(replay);await flushPhysical();assert.equal(replay.sent.length,0);
});

test('local telemetry request targets only own node with environment selector and hop limit zero',async()=>{
    const h=setup();attachPhysicalRadio(h);h.context.localWrites=[];
    h.run('toRadio={writeValueWithResponse:async packet=>localWrites.push(packet)};');
    await h.context.BrandonMeshRadio.requestEnvironment();
    const info=h.run(`(()=>{const packet=decodeFields(getField(decodeFields(localWrites[0]),1));
        const data=decodeFields(getField(packet,4));return {to:getField(packet,2),hop:Number(getField(packet,9)),
        port:Number(getField(data,1)),wantResponse:Number(getField(data,3)),selector:Array.from(getField(data,2))};})()`);
    assert.equal(info.to,0x89ac7721);assert.equal(info.hop,0);assert.equal(info.port,67);assert.equal(info.wantResponse,1);
    assert.equal(JSON.stringify(info.selector),'[26,0]');
    await assert.rejects(()=>h.context.BrandonMeshRadio.requestEnvironment(),/60 seconds/);
});
