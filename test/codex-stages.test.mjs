import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createHost, payloadEvent, startWorker } from './harness.mjs';

// Codex CLI 0.177.1 code mode uses raw JS, not a function taking {input}.
const exec = {type:'custom',name:'exec',format:{type:'grammar',syntax:'lark',
  definition:'start: pragma_source | plain_source\npragma_source: PRAGMA_LINE NEWLINE SOURCE\nplain_source: SOURCE\nPRAGMA_LINE: / @exec:.*/'}};
const wait = {type:'function',name:'wait',parameters:{type:'object',properties:{cell_id:{type:'string'}},required:['cell_id']}};
const tools = [exec,wait];
const model = 'gpt-6.3-astra';
const request = n => ({model,stream:true,tools,input:Array.from({length:n},(_,i)=>({
  type:'message',role:i%2?'assistant':'user',content:[{type:i%2?'output_text':'input_text',
    text:'Synthetic record '+i+' '+('alpha beta gamma delta 1234 ').repeat(34)}],
}))});
const resolveSession = () => ({kind:'bot',id:'synthetic'});
const send = async (host,body,agentKind='codex') => {
  const event=payloadEvent('canonical',body,{deadlineMs:5000});
  event.data.route={agentKind,providerId:'fixture',model};
  return (await host.emit(event))[0];
};
const settings = async (host,type) => (await host.fromSettings({type,reqId:randomUUID()}))[0];
const status = async host => (await settings(host,'status')).stats;
const overview = async host => (await settings(host,'native-overview')).overview;

function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'candy-code-mode-'));
  let worker;
  t.after(async()=>{await worker?.stop();fs.rmSync(home,{recursive:true,force:true});});
  return async kv=>{
    await worker?.stop();
    worker=startWorker({HOME:home,XDG_CONFIG_HOME:home,PATH:process.env.PATH,BILLION_CANDY_TEST_ROOT:path.join(home,'data')});
    return createHost({worker,resolveSession,kv});
  };
}

test('default policy: growing Codex history reaches a nudge without invoking compress',async t=>{
  const open=fixture(t);
  const host=await open();
  const counts=[2,40,80,140,200,250,300,356];
  let nudges=0;
  for (const n of counts) {
    const body=request(n);
    const original=JSON.stringify(body);
    const v=await send(host,body);
    assert.equal(v.action,'transform');
    assert.equal(JSON.stringify(body),original);
    assert.deepEqual(v.request.tools,tools);
    assert.doesNotMatch(JSON.stringify(v.request.input),/mcp__bili__compress/);
    assert.match(JSON.stringify(v.request.input),/exec with text\(await tools\.mcp__cindy__ghost_call/);
    const s=await status(host);
    if(n===2)assert.equal(s.lastReason,'no-range');
    if(s.nudgeOutcome==='injected'){
      nudges++;
      assert(s.ranges.length>0);
      assert.equal(v.request.input.at(-1).role,'user');
      assert.match(JSON.stringify(v.request.input.at(-1)),/compress/i);
    }
  }
  const s=await status(host);
  assert.equal(s.messageCount,356);
  assert(nudges>0 && nudges<s.stages.rangesOffered);
  assert.equal(s.stages.nudges,nudges);
  assert.equal(s.stages.submitted,0);
  assert.equal(s.stages.applied,0);
  assert.equal(s.blocks,0);
  assert.equal(s.transforms,counts.length);
  const global=await overview(host);
  assert.equal(global.sessions,1);
  assert.equal(global.requests,counts.length);
  assert.equal(global.foldsTotal,0);
  assert.equal(global.hitPct,null);
  assert.equal((await overview(host)).requests,counts.length);
  const restored=await open(host.kv);
  assert.equal((await status(restored)).requests,0);
  assert.equal((await overview(restored)).requests,counts.length);
});

test('Codex code mode requires an unambiguous native tool pair and reports bypasses',async t=>{
  const host=await fixture(t)();
  const body=request(2);
  for (const candidates of [[exec],[exec,wait,wait],[exec,exec,wait],[{...exec,namespace:'other'},wait],
      [{...exec,format:{type:'text'}},wait],[exec,{...wait,parameters:{}}]]) {
    assert.equal((await send(host,{...body,tools:candidates})).action,'allow');
    assert.equal((await status(host)).lastReason,'no-gateway');
  }
  assert.equal((await send(host,body,'pi')).action,'allow');
  assert.equal((await send(host,{...body,input:[{type:'compaction_trigger'}]})).action,'allow');
  assert.equal((await status(host)).lastReason,'unsupported-body');
  const calls=host.nodeCalls.length;
  for(const extra of [{previous_response_id:'fixture'},{conversation:'conv'},{type:'response.create',generate:false}])
    assert.equal((await send(host,{...body,...extra})).action,'allow');
  assert.equal(host.nodeCalls.length,calls);
  const s=await status(host);
  assert.equal(s.stages.incremental,2);
  assert.equal(s.stages.prewarm,1);
  assert.equal(s.transforms,0);
  assert.equal((await overview(host)).requests,0);
});

test('historical raw JS calls survive without executing or rewriting other tools',async t=>{
  const host=await fixture(t)();
  const body=request(10);
  const target={ghost_id:'billion-candy',namespace:'local',tool:'compress',args:{content:'[]'}};
  const calls=[`text(await tools.mcp__cindy__ghost_call(${JSON.stringify(target)}));`,'text("synthetic")'];
  calls.forEach((input,i)=>body.input.push({type:'custom_tool_call',name:'exec',call_id:'c'+i,input,status:'completed'},
    {type:'custom_tool_call_output',call_id:'c'+i,output:'synthetic'}));
  const v=await send(host,body);
  assert.equal(v.action,'transform');
  assert.deepEqual(v.request.input.filter(i=>i.type==='custom_tool_call').map(i=>[i.name,i.input]),calls.map(input=>['exec',input]));
  assert.equal((await status(host)).stages.submitted,0);
});
