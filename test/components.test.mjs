import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash,randomUUID} from 'node:crypto';
import {buildComponent} from '../scripts/component.mjs';
import {createHost,startWorker,payloadEvent,root} from './harness.mjs';
import {compressionTuning,textConversation} from './fixtures.mjs';

const require=createRequire(import.meta.url);
const {ComponentManager}=require('../src/native/component-manager.cjs');
const {atomic,read,digest}=require('../src/native/component-store.cjs');
const runner=path.join(root,'plugin/node/engine-runner.cjs');
const expected=directory=>digest(fs.readFileSync(path.join(directory,'component.json')));
const config={compress:compressionTuning,storage:{unified:'legacy',sqliteAutoDownload:false},providers:{}};

// Two REAL upstream releases. No patched version exports, marker-only engines,
// fake compress receipts, network or external credentials in the positive path.
async function fixture() {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'bili-components-'));
  try {
    const repository=path.join(root,'upstream/billion-context');
    async function component(tag,out) {
      const upstream=path.join(directory,'source-'+tag);fs.mkdirSync(upstream);
      const commit=execFileSync('git',['-C',repository,'rev-parse',tag+'^{commit}'],{encoding:'utf8'}).trim();
      const archive=execFileSync('git',['-C',repository,'archive',tag],{maxBuffer:64*1024*1024});
      execFileSync('tar',['-xf','-','-C',upstream],{input:archive});
      await buildComponent({upstream,out,commit,tag});
    }
    const bundled=path.join(directory,'runtime/components/bundled');
    const current=path.join(directory,'new-component');
    await component('v0.1.216',bundled);
    await component('v0.1.218',current);
    for(const name of ['worker.cjs','engine-runner.cjs'])fs.copyFileSync(path.join(root,'plugin/node',name),path.join(directory,'runtime',name));
    fs.mkdirSync(path.join(directory,'config/billion-candy'),{recursive:true});
    fs.writeFileSync(path.join(directory,'config/billion-candy/compress.jsonc'),JSON.stringify(compressionTuning));
    return {directory,bundled,current,entry:path.join(directory,'runtime/worker.cjs'),env:{PATH:process.env.PATH,HOME:directory,XDG_CONFIG_HOME:path.join(directory,'config'),BILLION_CANDY_TEST_ROOT:path.join(directory,'owners')}};
  } catch(error) {fs.rmSync(directory,{recursive:true,force:true});throw error;}
}
function request() {
  const raw=textConversation(35);
  raw.tools=[{name:'cindy_mcp_call_tool',input_schema:{type:'object',properties:{server:{type:'string'},tool:{type:'string'},args:{type:'object'}}}},{name:'cindy_mcp_list_tools',input_schema:{type:'object'}}];
  return raw;
}

test('independent components: real 0.1.216 -> 0.1.218 folding, fresh authorization, restart and rollback state',async()=>{
  const f=await fixture(),current=f.current;let worker=startWorker(f.env,{entry:f.entry,timeoutMs:15000});
  const resolveSession=id=>id==='canonical'?{kind:'bot',id:'synthetic-bot'}:undefined;
  let host=createHost({worker,resolveSession});
  const raw=request(),original=JSON.stringify(raw);
  const emit=async body=>(await host.emit(payloadEvent('canonical',body,{deadlineMs:10000})))[0];
  try {
    const first=await emit(raw);assert.equal(first.action,'transform');
    assert.equal((await worker.request('component/status',{})).result.version,'0.1.216');
    const range=host.nodeReplies.find(r=>r.method==='bridge/prepare').reply.result.ranges[0];assert(range);
    const content=JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'REAL_COMPONENT_HISTORY: Generated modules passed their synthetic checks. Continue with the latest messages.'}]);
    const call={type:'tool-call',tool:'compress',callId:randomUUID(),args:{content,session_context:{session_id:'canonical'}}};
    assert.equal((await host.emit(call))[0].result.status,'pending');
    const next=structuredClone(raw);next.messages.push({role:'user',content:'Continue synthetic component validation.'});
    const firstFold=await emit(next);
    assert(JSON.stringify(firstFold.request).includes('REAL_COMPONENT_HISTORY'),JSON.stringify(host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1)?.reply.result?.outcome));
    // Leave a browser-side pending call; a component generation change must discard it.
    await host.emit({...call,callId:randomUUID()});
    const ownerRoot=path.join(f.env.BILLION_CANDY_TEST_ROOT,host.kv._nativeOwnerKey);
    const anchors=fs.readdirSync(path.join(ownerRoot,'anchors')).map(name=>[name,fs.readFileSync(path.join(ownerRoot,'anchors',name),'utf8')]);
    const activated=(await worker.request('component/activate',{directory:current,manifestSha256:expected(current)})).result;
    assert.equal(activated.state,'activated');assert.equal(activated.version,'0.1.218');assert.equal(activated.previousVersion,'0.1.216');
    const transformed=await emit(next);assert.equal(transformed.action,'transform');
    assert(JSON.stringify(transformed.request).includes('REAL_COMPONENT_HISTORY'));
    const last=host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result;
    assert.equal(last.outcome,null,'old-version browser pending call must not be executed');
    for(const [name,bytes]of anchors)assert.equal(fs.readFileSync(path.join(ownerRoot,'anchors',name),'utf8'),bytes);
    const calls=host.nodeCalls.length;
    assert.equal((await host.emit(payloadEvent('unknown',raw)))[0].action,'allow');assert.equal(host.nodeCalls.length,calls);
    await worker.stop();worker=startWorker(f.env,{entry:f.entry});host=createHost({worker,kv:host.kv,resolveSession});
    assert(JSON.stringify((await emit(next)).request).includes('REAL_COMPONENT_HISTORY'));
    assert.equal((await worker.request('component/status',{})).result.version,'0.1.218');
    assert.equal((await worker.request('component/rollback',{})).result.state,'rolled-back');
    assert(JSON.stringify((await emit(next)).request).includes('REAL_COMPONENT_HISTORY'));
    assert.equal((await worker.request('component/activate',{directory:current,manifestSha256:expected(current)})).result.state,'activated');
    const selection=read(path.join(ownerRoot,'components/selection.json'));
    await worker.stop();
    // Corrupt an actually activated component on disk. The next process must
    // restore the old real engine AND its untouched checkpoint, not just a label.
    fs.appendFileSync(path.join(ownerRoot,'components/packages',selection.current.id,'engine.cjs'),'\ncorrupt');
    worker=startWorker(f.env,{entry:f.entry});host=createHost({worker,kv:host.kv,resolveSession});
    assert(JSON.stringify((await emit(next)).request).includes('REAL_COMPONENT_HISTORY'));
    const status=(await worker.request('component/status',{})).result;
    assert.equal(status.version,'0.1.216');assert.equal(status.lastRollback,'COMPONENT_LOAD_FAILED');
    assert.equal((await worker.request('component/activate',{directory:current,manifestSha256:expected(current)})).result.state,'activated');
    assert(JSON.stringify((await emit(next)).request).includes('REAL_COMPONENT_HISTORY'));
    assert.equal(JSON.stringify(raw),original);assert.equal(host.summaries.length,0);
  } finally {await worker.stop();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test('component failures: reject invalid identities before loading; real thread crash and interrupted commit recover',async()=>{
  const f=await fixture(),current=f.current;let manager;
  const ownerRoot=path.join(f.directory,'private');
  const open=async()=>{manager=new ComponentManager({root:ownerRoot,bundled:f.bundled,runner,config,timeout:10000});await manager.open();};
  const candidate=path.join(f.directory,'candidate');
  const copy=()=>{fs.rmSync(candidate,{recursive:true,force:true});fs.cpSync(current,candidate,{recursive:true});};
  const alter=change=>{const file=path.join(candidate,'component.json'),manifest=JSON.parse(fs.readFileSync(file));change(manifest);fs.writeFileSync(file,JSON.stringify(manifest));};
  try {
    await open();
    const legacy=structuredClone(manager.selection.current);
    const checks=[
      ['MANIFEST_INTEGRITY',()=>{},'0'.repeat(64)],
      ['COMPONENT_INTEGRITY',()=>fs.appendFileSync(path.join(candidate,'engine.cjs'),'bad')],
      ['COMPONENT_INCOMPATIBLE',()=>alter(value=>value.apiVersion=999)],
      ['VERSION_INVALID',()=>alter(value=>{value.version='0.1.219-rc1';value.source.tag='v0.1.219-rc1';})],
      ['VERSION_INVALID',()=>alter(value=>value.source.tag='v0.1.219')],
      ['COMPONENT_FILE_INVALID',()=>{fs.unlinkSync(path.join(candidate,'engine.cjs'));fs.symlinkSync(path.join(current,'engine.cjs'),path.join(candidate,'engine.cjs'));}],
    ];
    for(const [code,change,hash]of checks){copy();change();const result=await manager.activate({directory:candidate,manifestSha256:hash??expected(candidate)});assert.equal(result.state,'rejected');assert.equal(result.error,code);assert.equal(result.version,'0.1.216');}
    assert.equal((await manager.activate({directory:f.bundled,manifestSha256:expected(f.bundled)})).state,'current');
    // A manifest cannot claim a newer version for old executable code. Even a
    // recomputed file hash must fail the isolated engine identity probe.
    copy();alter(value=>{value.version='0.1.219';value.source.tag='v0.1.219';});
    const pkg=path.join(candidate,'package.json');fs.writeFileSync(pkg,JSON.stringify({name:'billion-context',version:'0.1.219'}));
    alter(value=>{const bytes=fs.readFileSync(pkg);value.files['package.json']={bytes:bytes.length,sha256:digest(bytes)};});
    assert.equal((await manager.activate({directory:candidate,manifestSha256:expected(candidate)})).state,'rejected');
    assert.equal(manager.status().version,'0.1.216');
    // Fault injection only: retain the real engine but make its second start
    // fail after the synthetic probe. Activation must undo its durable journal.
    copy();
    const executable=path.join(candidate,'engine.cjs');
    const code=fs.readFileSync(executable,'utf8');
    const injected=code.replace('async function createNativeEngine() {',"async function createNativeEngine() { if(!process.env.HOME.includes('probes'))throw Error('injected startup failure');");
    assert.notEqual(injected,code);fs.writeFileSync(executable,injected);
    alter(value=>{const bytes=fs.readFileSync(executable);value.files['engine.cjs']={bytes:bytes.length,sha256:digest(bytes)};});
    const epoch=manager.status().runtimeId;
    const rejected=await manager.activate({directory:candidate,manifestSha256:expected(candidate)});
    assert.equal(rejected.state,'rejected');assert.equal(rejected.lastRollback,'ACTIVATION_FAILED');assert.equal(rejected.version,'0.1.216');
    assert.notEqual(manager.status().runtimeId,epoch,'restarted old engine must invalidate the browser view');
    assert.equal(read(path.join(ownerRoot,'components/selection.json')).pending,undefined);
    assert.equal(fs.readdirSync(path.join(ownerRoot,'components/states')).length,0);
    assert.equal((await manager.activate({directory:current,manifestSha256:expected(current)})).state,'activated');
    assert.equal((await manager.activate({directory:f.bundled,manifestSha256:expected(f.bundled)})).error,'VERSION_NOT_NEWER');
    assert.equal((await manager.call('receive',{request:request()})).format,'anthropic');
    await manager.actor.worker.terminate();
    await assert.rejects(manager.call('receive',{request:request()}));
    assert.equal(manager.status().version,'0.1.216');assert.equal(manager.status().lastRollback,'ENGINE_RUNTIME_FAILED');
    assert.equal((await manager.call('receive',{request:request()})).format,'anthropic');
    assert.equal((await manager.activate({directory:current,manifestSha256:expected(current)})).state,'activated');
    const pending=structuredClone(manager.selection.current);
    await manager.close();
    atomic(path.join(ownerRoot,'components/selection.json'),{schemaVersion:1,current:legacy,pending});
    await open();assert.equal(manager.status().version,'0.1.216');assert.equal(manager.status().lastRollback,'INTERRUPTED_SWITCH');
    await manager.close();
    fs.writeFileSync(path.join(ownerRoot,'components/selection.json'),'{broken');
    await open();assert.equal(manager.status().version,'0.1.216');assert.equal(manager.status().lastRollback,'SELECTION_CORRUPT');
    assert.equal((await manager.call('receive',{request:request()})).received,true);
    await manager.close();
    atomic(path.join(ownerRoot,'components/selection.json'),{schemaVersion:999,current:legacy});
    await open();assert.equal(manager.status().lastRollback,'SELECTION_CORRUPT');
    assert.equal(read(path.join(ownerRoot,'components/selection.json')).schemaVersion,1);
    await manager.close();
    manager=new ComponentManager({root:ownerRoot,bundled:current,runner,config});await manager.open();
    assert.equal(manager.status().version,'0.1.216','a newer plugin bundle must preserve the local selection');
    assert.equal((await manager.call('receive',{request:request()})).received,true);
    const another=new ComponentManager({root:path.join(f.directory,'another-owner'),bundled:f.bundled,runner,config});
    try {await another.open();assert.equal(another.status().version,'0.1.216');assert.equal(another.status().previousVersion,null);}
    finally {await another.close();}
  } finally {await manager?.close();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test('plugin updates preserve local Bili and fresh installs use the included engine',async()=>{
  const f=await fixture();
  const ownerKey=randomUUID();
  const env=f.env;
  let worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
  let releaseTag='v0.1.219';
  const hostFor=()=>createHost({worker,kv:{_nativeOwnerKey:ownerKey},latestRelease:()=>({tag_name:releaseTag})});
  try {
    const original=await worker.request('runtime/open',{ownerKey});
    assert.equal(original.result.component.version,'0.1.216');
    await worker.stop();
    // Change only the adapter bytes for the same pinned source and state schema.
    const manifestPath=path.join(f.bundled,'component.json');
    const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
    const enginePath=path.join(f.bundled,'engine.cjs');
    fs.appendFileSync(enginePath,'\n// Rebuilt Cindy adapter\n');
    const engineBytes=fs.readFileSync(enginePath);
    manifest.files['engine.cjs']={bytes:engineBytes.length,sha256:createHash('sha256').update(engineBytes).digest('hex')};
    fs.writeFileSync(manifestPath,JSON.stringify(manifest));
    worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
    const first=await worker.request('runtime/open',{ownerKey});
    assert.equal(first.result.component.version,original.result.component.version);
    assert.notEqual(first.result.component.componentId,original.result.component.componentId);
    assert.equal(first.result.component.generation,original.result.component.generation);
    // The superseded adapter is now an inactive cached package.
    await worker.request('component/remove',{id:original.result.component.componentId});
    await worker.stop();
    fs.rmSync(f.bundled,{recursive:true});
    fs.cpSync(f.current,f.bundled,{recursive:true});
    worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
    const host=hostFor();
    const updated=(await host.fromSettings({type:'maintenance-status',reqId:'new-build'})).at(-1);
    assert.equal(updated.maintenance.component.version,'0.1.216');
    assert.equal(updated.maintenance.component.componentId,first.result.component.componentId);
    assert.equal(updated.maintenance.component.generation,first.result.component.generation);
    assert(!host.nodeCalls.some(value=>value.method.startsWith('bridge/')));
    const future=(await host.fromSettings({type:'check-upstream',reqId:'check-future'})).at(-1);
    assert(future.updateAvailable);
    assert.equal(future.installable,false);
    const unavailable=(await host.fromSettings({type:'update-component',reqId:'update-future',id:releaseTag})).at(-1);
    assert.equal(unavailable.ok,false);
    assert.equal(unavailable.maintenance.component.version,'0.1.216');

    releaseTag='v0.1.218';
    const check=(await host.fromSettings({type:'check-upstream',reqId:'check-bundled'})).at(-1);
    assert(check.installable);
    assert.equal((await worker.request('component/status',{})).result.version,'0.1.216');
    const applied=(await host.fromSettings({type:'update-component',reqId:'update-bundled',id:check.tag})).at(-1);
    assert(applied.ok);
    assert.equal(applied.maintenance.phase,'updated');
    const installed=applied.maintenance.component;
    assert.equal(installed.version,'0.1.218');
    const current=(await host.fromSettings({type:'check-upstream',reqId:'check-current'})).at(-1);
    assert.equal(current.updateAvailable,false);
    assert.equal(current.installable,false);
    const listed=(await host.fromSettings({type:'maintenance-status',reqId:'list-versions'})).at(-1);
    assert.deepEqual(listed.maintenance.versions.map(({version,active,restorable})=>({version,active,restorable})),[
      {version:'0.1.218',active:true,restorable:false},
      {version:'0.1.216',active:false,restorable:true},
    ]);
    assert((await worker.request('component/remove',{id:installed.componentId})).error,'active component must be protected by the worker');
    assert((await worker.request('component/remove',{id:'../states'})).error);
    const reverted=(await host.fromSettings({type:'rollback-component',reqId:'rollback',id:first.result.component.componentId})).at(-1);
    assert.equal(reverted.maintenance.component.version,'0.1.216');
    assert(reverted.maintenance.versions.find(item=>item.id===installed.componentId).restorable);
    const removed=(await host.fromSettings({type:'remove-component',reqId:'delete',id:installed.componentId})).at(-1);
    assert.equal(removed.maintenance.phase,'removed');
    assert.equal(removed.maintenance.component.previousVersion,null);
    assert.equal(removed.maintenance.versions.length,1);
    assert(fs.existsSync(path.join(env.BILLION_CANDY_TEST_ROOT,ownerKey,'components/states',installed.generation)));
    await worker.stop();
    worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
    const restarted=await worker.request('runtime/open',{ownerKey});
    assert.equal(restarted.result.component.version,'0.1.216');
    assert.equal(restarted.result.component.lastRollback,'MANUAL_ROLLBACK');
    assert.deepEqual((await worker.request('component/versions',{})).result.map(item=>item.version),['0.1.216']);
    await worker.stop();
    worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
    const fresh=await worker.request('runtime/open',{ownerKey:randomUUID()});
    assert.equal(fresh.result.component.version,'0.1.218');
  } finally {await worker.stop();fs.rmSync(f.directory,{recursive:true,force:true});}
});
