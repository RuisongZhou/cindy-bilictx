'use strict';

// Only verified new companion chats inherit a default. Unmarked chats keep Bili.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {atomic,digest,read}=require('./component-store.cjs');
const {Isolate}=require('./isolate.cjs');
const {localBlocker}=require('./compression-config.cjs');

const formats=['responses','anthropic','openai','google'];
const maxSelections=2000, maxFailures=3;
const fault=reason=>Object.assign(Error('LOCAL_ENGINE_FAULT'),{reason});

class EngineRouter {
  constructor({root,lineage,namespace,runner,settings,scopeKey,createRoot,timeout=5000}) {
    Object.assign(this,{root,lineage,namespace,runner,settings,scopeKey,createRoot,timeout});
    // Kept beside Bili's component state, never inside its checkpoints.
    this.base=path.join(root,'local');
    this.directory=path.join(this.base,'v1');
    this.file=path.join(this.base,'selection.json');
    this.offers=new Map();
    this.failures=new Map();
  }
  get selections() {
    if(!this.saved) {
      const stored=read(this.file);
      this.saved=stored?.schema===1 && stored.sessions && typeof stored.sessions==='object' && !Array.isArray(stored.sessions) ? stored.sessions : {};
    }
    return this.saved;
  }
  key(sessionId) {return digest(JSON.stringify([this.lineage,sessionId]));}
  owner(target) {return digest(JSON.stringify([target.kind,target.id]));}
  entry(sessionId,target) {
    const entry=this.selections[this.key(sessionId)];
    return entry?.owner===this.owner(target)?entry:undefined;
  }
  engineOf(sessionId,target) {return this.entry(sessionId,target)?.engine==='local'?'local':'bili';}
  scopes(sessionId,target) {return formats.map(format=>this.scopeKey(sessionId,target,format));}
  save(sessionId,target,change) {
    const sessions={...this.selections,[this.key(sessionId)]:{owner:this.owner(target),scopes:this.scopes(sessionId,target),
      engine:'bili',epoch:randomUUID(),at:Date.now(),...change}};
    const kept=Object.entries(sessions).sort(([,a],[,b])=>b.at-a.at).slice(0,maxSelections);
    this.createRoot();
    fs.mkdirSync(this.base,{recursive:true,mode:0o700});
    const next=Object.fromEntries(kept);
    atomic(this.file,{schema:1,sessions:next});
    this.saved=next;
    this.offers.delete(sessionId);
    this.failures.delete(sessionId);
  }

  async start(check=false) {
    const settings=this.settings();
    const blocker=localBlocker(settings);
    if(blocker)throw fault('option-'+blocker);
    this.createRoot();
    const engine=new Isolate(this.runner,{directory:this.directory,lineage:this.lineage,namespace:this.namespace(),settings,check},this.timeout);
    try {Object.assign(engine,{info:await engine.ready});} catch(error) {await engine.stop();throw fault(error.reason??'start');}
    return engine;
  }
  // Starting the local engine never depends on Bili, and the other way round.
  async open() {
    if(this.engine&&!this.engine.dead)return this.engine;
    return this.opening??=this.start().then(engine=>this.engine=engine).finally(()=>{this.opening=undefined;});
  }
  // Folds and restores a synthetic chat and checks the stored files in an
  // isolate of its own. Chats that already use the engine are not disturbed.
  async check() {
    const engine=await this.start(true);
    try {await engine.call('close');} finally {await engine.stop();}
    await this.open();
  }
  async close() {
    const engine=this.engine;
    this.engine=undefined;
    this.offers.clear();
    if(!engine)return;
    if(!engine.dead)try {await engine.call('close');} catch {}
    await engine.stop();
  }
  // Damaged files are set aside for inspection. A later choice starts afresh.
  async quarantine() {
    await this.close();
    if(fs.existsSync(this.directory))fs.renameSync(this.directory,path.join(this.base,'damaged-'+Date.now()+'-'+randomUUID().slice(0,8)));
  }

  // Automatic choices cannot evict a manual choice or quarantine an existing store.
  async chooseFirst(sessionId,target,engine) {
    if(target.kind!=='bot'||this.selections[this.key(sessionId)]||Object.keys(this.selections).length>=maxSelections)return false;
    // Do not replace an unreadable, newer or externally changed selection file.
    const disk=read(this.file);
    if(fs.existsSync(this.file) ? disk?.schema!==1 || JSON.stringify(disk.sessions)!==JSON.stringify(this.selections)
      : Object.keys(this.selections).length>0)return false;
    let fallback;
    if(engine==='local') {
      try {await this.check();}
      catch(error) {
        if(error.message==='Invalid compression-only configuration')throw error;
        engine='bili';
        fallback={reason:error.reason??'start',at:Date.now()};
      }
    }
    try {this.save(sessionId,target,{engine,fallback});}
    catch {return false;} // Cannot persist a new choice. Leave the chat on Bili.
    return true;
  }

  async select(sessionId,target,engine,handoff) {
    if(engine==='local') {
      try {await this.check();}
      catch(error) {
        if(error.reason!=='integrity')throw error;
        await this.quarantine();
        await this.check();
      }
    } else if(engine!=='bili')throw Error('Unknown engine');
    if(this.engine&&!this.engine.dead)await this.engine.call('release',{scopes:this.scopes(sessionId,target)});
    this.save(sessionId,target,{engine,handoff});
  }
  // The epoch changes with every switch and every start, so a view offered
  // before either of them can no longer be used.
  epoch(sessionId,target) {return digest(JSON.stringify([this.engine?.info.epoch,this.entry(sessionId,target)?.epoch]));}
  // The same choice before and after a restart. Every new choice, and every
  // return to Bili, changes it.
  selection(sessionId,target) {return digest(JSON.stringify([this.entry(sessionId,target)?.epoch]));}

  // One unreadable request only passes this time. A stopped engine, a storage
  // error or repeated failures give the conversation back to Bili.
  async guard(sessionId,target,run) {
    try {
      return await run(await this.open());
    } catch(error) {
      if(error.message==='Invalid compression-only configuration')throw error;
      const reason=error.message==='ENGINE_CALL_FAILED'?error.reason:error.reason??'stopped';
      if(reason==='stale')throw error;
      const count=(this.failures.get(sessionId)??0)+1;
      this.failures.set(sessionId,count);
      if(['internal','unsafe-view','busy'].includes(reason)&&count<maxFailures)throw error;
      if(['integrity','storage','stopped'].includes(reason))await this.close();
      this.save(sessionId,target,{engine:'bili',fallback:{reason,at:Date.now()}});
      throw error;
    }
  }

  prepare(id,sessionId,{target,request,format,googleSdk,handoff,externalized,submissions=[],notice,compaction,contextLimit,route,wireName,wireNamespace,wireCustom,wireToolSummary,deferredGateway}) {
    this.offers.delete(sessionId);
    return this.guard(sessionId,target,async engine=>{
      const epoch=this.epoch(sessionId,target);
      const label=typeof target.label==='string'?target.label.trim().slice(0,96):undefined;
      const current=submissions.filter(batch=>batch.view?.epoch===epoch).map(({view,binding,content})=>
        ({...view,epoch:engine.info.epoch,binding,content}));
      const result=await engine.call('prepare',{requestId:id,scope:this.scopeKey(sessionId,target,format),chat:{kind:target.kind,label},request,format,handoff,externalized,
        noticeTier:notice?.epoch===epoch?notice.tier:undefined,selection:this.selection(sessionId,target),
        codex:format==='responses'&&route?.[2]==='codex',
        sdk:!!googleSdk,gateway:wireName?{wireName,wireNamespace,wireCustom,wireToolSummary,deferredGateway}:undefined,submissions:current,compaction:!!compaction,trusted:contextLimit,route:JSON.stringify(route??null)});
      this.failures.delete(sessionId);
      if(result.view)result.view.epoch=epoch;
      return result;
    });
  }
  // Reads the form of a summary and nothing else. Never starts an engine or
  // counts a failure, because the next request checks the same again.
  async inspect(content) {
    return this.engine&&!this.engine.dead?this.engine.call('inspect',{content}):{};
  }
  // Notes that a notice was answered, for the view that offered it and only
  // while the engine and choice that made it are still in use.
  submitted(sessionId,target,{format,binding,epoch,revision}) {
    return this.guard(sessionId,target,engine=>{
      if(epoch!==this.epoch(sessionId,target))throw fault('stale');
      return engine.call('submitted',{scope:this.scopeKey(sessionId,target,format),binding,revision,selection:this.selection(sessionId,target)});
    });
  }
  confirm(sessionId,target,{id,token}) {
    return this.guard(sessionId,target,async engine=>{
      const result=await engine.call('confirm',{requestId:id,token,scopes:this.scopes(sessionId,target)});
      if(result.state==='committed') {
        const entry=this.entry(sessionId,target);
        if(result.handoff && entry?.handoff) {
          // The SQLite confirmation wins even if clearing this hint fails.
          // A retry finds the existing local blocks, never inserts them twice.
          try {this.save(sessionId,target,{...entry,handoff:undefined});} catch {}
        }
        this.offers.set(sessionId,{binding:result.binding,requestId:id,epoch:this.epoch(sessionId,target)});
        if(this.offers.size>128)this.offers.delete(this.offers.keys().next().value);
      }
      return result;
    });
  }
  async cancel(id) {return this.engine&&!this.engine.dead?this.engine.call('cancel',{requestId:id}):false;}
  retrieve(sessionId,target,{format,binding,tool,args}) {
    return this.guard(sessionId,target,engine=>engine.call('retrieve',{scope:this.scopeKey(sessionId,target,format),
      selection:this.selection(sessionId,target),binding,tool,args}));
  }
  async settle({sessionId,requestId,messageId,counts,price}) {
    const offer=this.offers.get(sessionId);
    if(!offer||offer.requestId!==requestId||typeof messageId!=='string'||!messageId||!counts||!this.engine||this.engine.dead)return;
    this.offers.delete(sessionId);
    return this.engine.call('settle',{binding:offer.binding,requestId,receipt:digest(messageId),counts,price});
  }

  // Statistics never create a database or change which engine is in use.
  async read(method,...args) {
    if(!fs.existsSync(path.join(this.directory,'state.sqlite')))return undefined;
    try {return await (await this.open()).call(method,...args);} catch {return undefined;}
  }
  async describe(sessionIds) {
    const entries=sessionIds.map(id=>this.selections[this.key(id)]);
    const used=entries.filter(Boolean);
    const summaries=used.length?await this.read('sessions',used.map(entry=>entry.scopes)):undefined;
    return Object.fromEntries(sessionIds.flatMap((id,index)=>{
      const entry=entries[index];
      return entry?[[id,{engine:entry.engine,fallback:entry.fallback,transferring:!!entry.handoff,handoffSkipped:entry.handoffSkipped,summary:summaries?.[used.indexOf(entry)]}]]:[];
    }));
  }
}
module.exports={EngineRouter,formats};
