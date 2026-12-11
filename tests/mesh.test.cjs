// All credentials, keys, API responses and broker responses are synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const {webcrypto, createCipheriv} = require('node:crypto');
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
function setup() {
    const elements=new Map(), document=new Element(), sent=[], requests=[], subscriptions=[], timers=[];
    const $=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
    Object.assign(document,{getElementById:$,createElement:()=>new Element(),body:new Element()});
    for(const [id,value] of Object.entries({brokerUrl:'wss://example.invalid/mqtt',mqttTopic:'msh/US',mqttChannel:'SENG3240',
        mqttNodeId:'!12347a68',mqttUsername:'test-user',mqttPassword:'test-only',mqttPsk:Buffer.alloc(32,7).toString('base64'),
        sensorNodeId:'brandon',pressureValue:'1013.25',apiUrl:'https://example.invalid/sensor-api'}))$(id).value=value;
    let client, api=[];
    const context=vm.createContext({document,crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,Uint32Array,DataView,ArrayBuffer,
        URL,AbortController,setTimeout,clearTimeout,setInterval:(fn,ms)=>{timers.push({fn,ms});return timers.length;},location:{protocol:'https:'},navigator:{},
        console:{log(){},table(){},error(){}},atob:globalThis.atob,CustomEvent:class{constructor(type,o){this.type=type;this.detail=o.detail;}},
        alert:message=>{throw Error(message);},fetch:async(url,options)=>{requests.push(options);return{ok:true,text:async()=>JSON.stringify(api)};},
        mqtt:{connect(){const handlers={};client={connected:false,on:(name,fn)=>{handlers[name]=fn;},
            emit:(name,...args)=>handlers[name]?.(...args),subscribe:(topic,options,cb)=>{subscriptions.push(topic);cb(null,[{qos:1}]);},
            publish:(topic,bytes,options,cb)=>{sent.push({topic,bytes,options});cb(null);},end:()=>{client.connected=false;client.emit('close');}};return client;}}});
    context.window=context;
    const run=code=>vm.runInContext(code,context);
    for(const file of ['script.js','mesh-mqtt.js','bridge.js'])run(fs.readFileSync(path.join(__dirname,'..',file),'utf8'));
    return{$,run,context,sent,requests,subscriptions,timers,setApi:value=>{api=value;},async connect(){await $('mqttConnectBtn').fire('click');assert.ok(client);client.connected=true;client.emit('connect');return client;}};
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
    h.setApi({...classResponse,meta:{barometric_pressure:{node_id:'brandon',timestamp:'2020-01-01T00:00:00Z'}}});
    await h.$('apiRefreshBtn').fire('click');assert.match(h.$('apiStatus').textContent,/not been matched/);
    h.setApi({...classResponse,values:{barometric_pressure:null}});
    await h.$('apiRefreshBtn').fire('click');assert.match(h.$('apiStatus').textContent,/not been matched/);
    h.setApi({...classResponse,meta:{barometric_pressure:{node_id:'other',timestamp:payload.timestamp}}});
    await h.$('apiRefreshBtn').fire('click');assert.match(h.$('apiStatus').textContent,/not been matched/);
    assert.ok(h.requests.every(request=>request.method==='GET'));
    client.emit('connect');assert.equal(h.subscriptions.length,2);
    await h.$('mqttDisconnectBtn').fire('click');assert.equal(h.$('mqttConnectBtn').disabled,false);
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
