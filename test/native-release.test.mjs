import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {createHost,startWorker,payloadEvent,root} from './harness.mjs';
import {textConversation} from './fixtures.mjs';

test('formal package: real native fold, original history, atomic restoration and revised-history fence',async()=>{
  const directory=fs.mkdtempSync(path.join(tmpdir(),'billion-candy-test-'));
  fs.mkdirSync(path.join(directory,'config/billion-context'),{recursive:true});
  fs.writeFileSync(path.join(directory,'config/billion-context/billion-context.json'),'// Native Bili supports JSONC\n'+JSON.stringify({compress:{nudgeGrowthTokens:1000,preserveRecentMessages:2,preserveRecentTokens:200,minCompressRangeChars:1000,maxSummaryLength:3000,messageTimestamps:false}}));
  const env={PATH:process.env.PATH,HOME:directory,XDG_CONFIG_HOME:path.join(directory,'config'),BILLION_CANDY_TEST_ROOT:path.join(directory,'data')};
  let worker=startWorker(env);
  const host=createHost({worker,kv:{legacyPreference:'preserved'},resolveSession:id=>id==='canonical'?{kind:'bot',id:'synthetic-bot'}:{kind:'task',id}});
  const raw=textConversation(35);
  raw.tools=[{name:'cindy_mcp_call_tool',input_schema:{type:'object',properties:{server:{type:'string'},tool:{type:'string'},args:{type:'object'}}}},{name:'cindy_mcp_list_tools',input_schema:{type:'object'}}];
  const original=JSON.stringify(raw);
  try{
    assert.equal((await host.emit(payloadEvent('ordinary',raw)))[0].action,'allow');assert.equal(host.nodeCalls.length,0);
    const first=(await host.emit(payloadEvent('canonical',raw,{deadlineMs:5000})))[0];assert.equal(first.action,'transform');
    assert.equal(host.kv.legacyPreference,'preserved');assert.match(host.kv._nativeOwnerKey,/^[a-f0-9-]{36}$/);
    const refs=JSON.stringify(first.request).match(/m\d{5,}/g);assert(refs?.length);
    // Use the actual native offer from the real prepared body.
    const range=host.nodeReplies.find(r=>r.method==='bridge/prepare').reply.result.ranges[0];
    assert(range,'Native range not offered');
    const content=JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'FORMAL_NATIVE_SUMMARY: Artificial modules were reviewed and their generated checks completed. Preserve the latest exchange and continue.'}]);
    const before=host.nodeCalls.length;
    const pending=(await host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),args:{content,session_context:{session_id:'canonical'}}}))[0];
    assert.equal(pending.result.status,'pending');assert.equal(host.nodeCalls.length,before);
    const next=structuredClone(raw);next.messages.push({role:'user',content:'Continue the synthetic task'});
    const folded=(await host.emit(payloadEvent('canonical',next,{deadlineMs:5000})))[0];assert.equal(folded.action,'transform');
    assert(JSON.stringify(folded.request).includes('FORMAL_NATIVE_SUMMARY'));assert(!JSON.stringify(folded.request).includes(raw.messages[1].content));
    assert.equal(JSON.stringify(raw),original);assert.equal(host.summaries.length,0);
    // A new worker and browser instance must restore only this owner's lineage.
    await worker.stop();worker=startWorker(env);
    const restored=createHost({worker,kv:host.kv,resolveSession:id=>({kind:'bot',id:'synthetic-bot'})});
    const again=(await restored.emit(payloadEvent('canonical',next,{deadlineMs:5000})))[0];assert.equal(again.action,'transform');assert(JSON.stringify(again.request).includes('FORMAL_NATIVE_SUMMARY'));
    const edited=structuredClone(next);edited.messages[0].content+=' HISTORICAL_REVISION';
    const rebuilt=(await restored.emit(payloadEvent('canonical',edited,{deadlineMs:5000})))[0];assert.equal(rebuilt.action,'transform');assert(!JSON.stringify(rebuilt.request).includes('FORMAL_NATIVE_SUMMARY'));
    // Other protocols really enter the native decoder, but never masquerade as folding.
    const responses={model:'synthetic',input:[{role:'user',content:[{type:'input_text',text:'Synthetic Responses receipt'}]}]};
    assert.equal((await restored.emit(payloadEvent('canonical',responses,{deadlineMs:5000})))[0].action,'allow');
    const status=(await restored.fromSettings({type:'status',reqId:'status'}))[0].stats;
    assert.equal(status.format,'responses');assert.equal(status.state,'received');
  }finally{await worker.stop();fs.rmSync(directory,{recursive:true,force:true});}
});
