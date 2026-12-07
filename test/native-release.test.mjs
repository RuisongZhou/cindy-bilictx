import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {createHost,startWorker,payloadEvent} from './harness.mjs';
import {compressionTuning,textConversation} from './fixtures.mjs';

test('formal package: native folding in main chats and individually selected tasks',async()=>{
  const directory=fs.mkdtempSync(path.join(tmpdir(),'billion-candy-test-'));
  fs.mkdirSync(path.join(directory,'config/billion-candy'),{recursive:true});
  fs.writeFileSync(path.join(directory,'config/billion-candy/compress.jsonc'),'// Compression only\n'+JSON.stringify(compressionTuning));
  const env={PATH:process.env.PATH,HOME:directory,XDG_CONFIG_HOME:path.join(directory,'config'),BILLION_CANDY_TEST_ROOT:path.join(directory,'data')};
  let worker=startWorker(env);
  const resolveSession=id=>id==='canonical'?{kind:'bot',id:'synthetic-bot'}:id==='unknown'?undefined:{kind:'task',id};
  const host=createHost({worker,kv:{legacyPreference:'preserved'},resolveSession,contextStatus:true});
  const selectedTasks=new Set(['selected-task']);
  // Mirror Cindy's dispatch boundary: an unselected task's body never reaches the plugin.
  const sendTask=async(id,request)=>selectedTasks.has(id)
    ? (await host.emit(payloadEvent(id,request,{deadlineMs:5000})))[0]
    : {action:'allow',request};
  const raw=textConversation(35);
  raw.tools=[{name:'cindy_mcp_call_tool',input_schema:{type:'object',properties:{server:{type:'string'},tool:{type:'string'},args:{type:'object'}}}},{name:'cindy_mcp_list_tools',input_schema:{type:'object'}}];
  const original=JSON.stringify(raw);
  const startTurn = (sessionId='canonical') => ({ type:'event', name:'did-turn-start', data:{sessionId} });
  const endTurn = (usage, sessionId='canonical', dropped=0) => ({
    type:'event', name:'did-turn-end', data:{sessionId,usage}, dropped,
  });
  try{
    assert.equal((await host.emit(payloadEvent('unknown',raw)))[0].action,'allow');assert.equal(host.nodeCalls.length,0);
    await host.emit(startTurn());
    const first=(await host.emit(payloadEvent('canonical',raw,{deadlineMs:5000})))[0];assert.equal(first.action,'transform');
    assert.equal(host.kv.legacyPreference,'preserved');assert.match(host.kv._nativeOwnerKey,/^[a-f0-9-]{36}$/);
    const refs=JSON.stringify(first.request).match(/m\d{5,}/g);assert(refs?.length);
    // Use the actual native offer from the real prepared body.
    const prepared=host.nodeReplies.find(r=>r.method==='bridge/prepare').reply.result;
    const range=prepared.ranges[0];
    assert(range,'Native range not offered');
    assert(prepared.context.windowTokens>0);
    assert(prepared.context.windowLimit>0);
    assert.equal(prepared.context.compressedTokens,0);
    const initialStatus=host.contributions.get('canonical');
    assert.equal(initialStatus.visible,true);
    assert.match(initialStatus.title,/上下文 ≈.* \/ .*累计压缩 0 tokens/);
    assert.match(initialStatus.title,/处理 \d+ ms/);
    const content=JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'FORMAL_NATIVE_SUMMARY: Artificial modules were reviewed and their generated checks completed. Preserve the latest exchange and continue.'}]);
    const before=host.nodeCalls.length;
    const pending=(await host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),args:{content,session_context:{session_id:'canonical'}}}))[0];
    assert.equal(pending.result.status,'pending');assert.equal(host.nodeCalls.length,before);
    assert.equal(host.contributions.get('canonical'),initialStatus);
    const next=structuredClone(raw);next.messages.push({role:'user',content:'Continue the synthetic task'});
    const folded=(await host.emit(payloadEvent('canonical',next,{deadlineMs:5000})))[0];assert.equal(folded.action,'transform');
    assert(JSON.stringify(folded.request).includes('FORMAL_NATIVE_SUMMARY'));assert(!JSON.stringify(folded.request).includes(raw.messages[1].content));
    assert.equal(JSON.stringify(raw),original);assert.equal(host.summaries.length,0);
    const foldedReply=host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result;
    const foldedContext=foldedReply.context;
    assert(foldedContext.compressedTokens>0);
    assert(foldedContext.windowTokens<prepared.context.windowTokens);
    const foldedStatus=host.contributions.get('canonical');
    assert.notEqual(foldedStatus.title,initialStatus.title);
    const elapsed = prepared.processingMs + foldedReply.processingMs;
    const elapsedLabel = elapsed < 1000 ? `${Math.round(elapsed)} ms` : `${(elapsed / 1000).toFixed(2)} s`;
    assert(foldedStatus.title.endsWith('处理 '+elapsedLabel));
    const usage={inputTokens:12000,outputTokens:450,cacheReadTokens:8000,cacheCreationTokens:200};
    await host.emit(endTurn(usage,'another-chat'));
    assert.equal(host.contributions.get('canonical'),foldedStatus);
    await host.emit(endTurn(usage));
    assert.match(host.contributions.get('canonical').title,/本轮 12K 入 \/ 450 出 \/ 8K 缓读 \/ 200 缓写$/);
    await host.emit(startTurn());
    assert.doesNotMatch(host.contributions.get('canonical').title,/本轮|处理/);
    await host.emit({type:'ui-consumers',consumers:[{id:'bili-context',sessionId:'canonical'},{id:'bili-context',sessionId:'another-chat'},{id:'bili-context',sessionId:'selected-task'}]});
    assert.equal(host.contributions.get('another-chat').visible,false);

    const taskView=await sendTask('selected-task',raw);
    assert.equal(taskView.action,'transform');
    assert(!JSON.stringify(taskView.request).includes('FORMAL_NATIVE_SUMMARY'));
    assert.equal(host.contributions.get('selected-task').visible,false);
    const taskRange=host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result.ranges[0];
    assert(taskRange,'Native range not offered in selected task');
    const taskContent=JSON.stringify([{startId:taskRange.startRef,endId:taskRange.endRef,
      summary:'TASK_NATIVE_SUMMARY: Synthetic project records were reviewed. Keep the latest exchange and continue.'}]);
    const compressTask=id=>host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),args:{content:taskContent,session_context:{session_id:id}}});
    assert.equal((await compressTask('unselected-task'))[0].result.status,'unavailable');
    assert.equal((await compressTask('selected-task'))[0].result.status,'pending');
    const taskFold=await sendTask('selected-task',next);
    assert.equal(taskFold.action,'transform');
    assert(JSON.stringify(taskFold.request).includes('TASK_NATIVE_SUMMARY'));
    assert(!JSON.stringify(taskFold.request).includes(raw.messages[1].content));
    assert.equal(JSON.stringify(raw),original);
    const beforeDisabled=host.nodeCalls.length;
    selectedTasks.delete('selected-task');
    assert.equal((await sendTask('selected-task',next)).request,next);
    assert.equal((await sendTask('unselected-task',next)).request,next);
    assert.equal(host.nodeCalls.length,beforeDisabled);
    // A new worker and browser instance must restore only this owner's lineage.
    await worker.stop();worker=startWorker(env);
    const restored=createHost({worker,kv:host.kv,resolveSession,contextStatus:true});
    const again=(await restored.emit(payloadEvent('canonical',next,{deadlineMs:5000})))[0];assert.equal(again.action,'transform');assert(JSON.stringify(again.request).includes('FORMAL_NATIVE_SUMMARY'));
    const restoredContext=restored.nodeReplies.find(r=>r.method==='bridge/prepare').reply.result.context;
    assert.equal(restoredContext.compressedTokens,foldedContext.compressedTokens);
    assert.equal(restored.contributions.get('canonical').visible,true);
    await restored.emit(endTurn(usage));
    assert.doesNotMatch(restored.contributions.get('canonical').title,/本轮/);
    await restored.emit(startTurn());
    assert(!JSON.stringify(again.request).includes('TASK_NATIVE_SUMMARY'));
    const reenabled=(await restored.emit(payloadEvent('selected-task',next,{deadlineMs:5000})))[0];
    assert.equal(reenabled.action,'transform');assert(JSON.stringify(reenabled.request).includes('TASK_NATIVE_SUMMARY'));
    const edited=structuredClone(next);edited.messages[0].content+=' HISTORICAL_REVISION';
    const rebuilt=(await restored.emit(payloadEvent('canonical',edited,{deadlineMs:5000})))[0];assert.equal(rebuilt.action,'transform');assert(!JSON.stringify(rebuilt.request).includes('FORMAL_NATIVE_SUMMARY'));
    assert.match(restored.contributions.get('canonical').title,/累计压缩 0 tokens/);
    await restored.emit(endTurn(usage,'canonical',1));
    assert.doesNotMatch(restored.contributions.get('canonical').title,/本轮|处理/);
    // Other protocols really enter the native decoder, but never masquerade as folding.
    const responses={model:'synthetic',input:[{role:'user',content:[{type:'input_text',text:'Synthetic Responses receipt'}]}]};
    const originalResponses=JSON.stringify(responses);
    await restored.emit(startTurn());
    assert.equal((await restored.emit(payloadEvent('canonical',responses,{deadlineMs:5000})))[0].action,'allow');
    assert.equal(JSON.stringify(responses),originalResponses);
    assert.match(restored.contributions.get('canonical').title,/^Bili · 解析 \d+ ms · 请求输入 ≈[1-9]\d* tokens$/);
    await restored.emit(endTurn({ inputTokens:500, outputTokens:20 }));
    assert.match(restored.contributions.get('canonical').title,/本轮 500 入 \/ 20 出$/);
    await restored.emit(startTurn());
    assert.equal(restored.contributions.get('canonical').visible,false);
    await restored.emit(endTurn(usage));
    assert.equal(restored.contributions.get('canonical').visible,false);
    const status=(await restored.fromSettings({type:'status',reqId:'status'}))[0].stats;
    assert.equal(status.format,'responses');assert.equal(status.state,'received');
  }finally{await worker.stop();fs.rmSync(directory,{recursive:true,force:true});}
});

test('the native worker never opens the standalone Bili config or its credentials', async t => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-config-'));
  const configHome = path.join(directory, 'config');
  const legacyConfig = path.join(configHome, 'billion-context', 'billion-context.json');
  const credentialFile = `${legacyConfig}.summary-credentials.json`;
  const compressionFile = path.join(configHome, 'billion-candy', 'compress.jsonc');
  fs.mkdirSync(path.dirname(legacyConfig), { recursive: true });
  fs.mkdirSync(path.dirname(compressionFile), { recursive: true });
  const withProvider = JSON.stringify({
    providers: { synthetic: { apiKey: 'synthetic-provider-credential' } },
    compress: { injectTool: false },
  });
  fs.writeFileSync(legacyConfig, withProvider);
  fs.writeFileSync(credentialFile, JSON.stringify({ synthetic: 'synthetic-summary-credential' }));

  // A real file-access tripwire for the bundled worker and a conflicting
  // environment override to exercise isolation of the engine isolate.
  const guard = path.join(directory, 'guard.cjs');
  const attempts = path.join(directory, 'credential-config-opens');
  fs.writeFileSync(guard, `
    const fs = require('node:fs');
    const forbidden = new Set(${JSON.stringify([legacyConfig, credentialFile])});
    for (const method of ['openSync', 'readFileSync']) {
      const original = fs[method];
      fs[method] = (file, ...args) => {
        if (forbidden.has(file)) {
          fs.appendFileSync(${JSON.stringify(attempts)}, method + '\\n');
          throw new Error('Attempt to access standalone Bili configuration');
        }
        return original(file, ...args);
      };
    }
  `);
  const dataRoot = path.join(directory, 'data');
  const ownerKey = randomUUID();
  const worker = startWorker({
    PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: configHome,
    BILLION_CANDY_TEST_ROOT: dataRoot, BILI_CONFIG_FILE: legacyConfig,
    OPENAI_API_KEY: 'synthetic-environment-credential', NODE_OPTIONS: `--require=${JSON.stringify(guard)}`,
  });
  t.after(async () => {
    await worker.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const open = () => worker.request('runtime/open', { ownerKey });

  for (const contents of [withProvider, '{"externalSummary":{"apiKey":"synthetic"}}', '{"preserveRecentMessages":{"apiKey":"synthetic"}}']) {
    fs.writeFileSync(compressionFile, contents);
    assert.equal((await open()).error?.code, -32603);
    assert.equal(fs.existsSync(path.join(dataRoot, ownerKey)), false);
  }
  fs.unlinkSync(compressionFile);

  fs.linkSync(legacyConfig, compressionFile);
  assert.equal((await open()).error?.code, -32603);
  fs.unlinkSync(compressionFile);
  if (process.platform !== 'win32') {
    fs.symlinkSync(legacyConfig, compressionFile);
    assert.equal((await open()).error?.code, -32603);
    fs.unlinkSync(compressionFile);
  }

  // Missing compression file uses defaults, even with both legacy files present.
  const opened = await open();
  assert.equal(opened.result?.ready, true, JSON.stringify(opened.error));
  assert.equal(fs.existsSync(attempts), false);
  const isolated = JSON.parse(fs.readFileSync(path.join(dataRoot, ownerKey, 'native-config.json'), 'utf8'));
  assert.deepEqual(isolated, {
    compress: {}, providers: {}, storage: { unified: 'legacy', sqliteAutoDownload: false },
  });
});
