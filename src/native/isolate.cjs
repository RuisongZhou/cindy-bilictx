'use strict';

const {Worker} = require('node:worker_threads');

// One JS isolate per engine with a minimal environment. The caller sees a
// promise per call; a late or dead worker rejects instead of hanging a hook.
class Isolate {
  constructor(file, workerData, timeout=5000) {
    this.waiting=new Map(); this.next=0; this.timeout=timeout;
    const env={};
    for(const key of ['PATH','SystemRoot','WINDIR']) if(process.env[key]) env[key]=process.env[key];
    this.worker=new Worker(file,{workerData,env,execArgv:[],stdout:true,stderr:true});
    this.worker.stdout.resume(); this.worker.stderr.resume();
    this.ready=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('ENGINE_START_TIMEOUT')),timeout);
      this.onReady=value=>{clearTimeout(timer); value?.ready?resolve(value):reject(Object.assign(Error('ENGINE_START_FAILED'),{reason:value?.reason}));};
    });
    this.worker.on('message', message=>{
      if(message.ready||message.failed) {this.onReady(message);return;}
      const pending=this.waiting.get(message.id); if(!pending)return;
      this.waiting.delete(message.id); clearTimeout(pending.timer);
      message.error?pending.reject(Object.assign(Error('ENGINE_CALL_FAILED'),{reason:message.reason})):pending.resolve(message.result);
    });
    const dead=()=>{
      this.dead=true; this.onReady({failed:true});
      for(const pending of this.waiting.values()){clearTimeout(pending.timer);pending.reject(Error('ENGINE_EXITED'));}
      this.waiting.clear();
    };
    this.worker.on('error',dead);this.worker.on('exit',dead);
  }
  call(method,...args) {
    if(this.dead) return Promise.reject(Error('ENGINE_EXITED'));
    return new Promise((resolve,reject)=>{
      const id=++this.next, timer=setTimeout(()=>{this.waiting.delete(id);reject(Error('ENGINE_CALL_TIMEOUT'));},this.timeout);
      this.waiting.set(id,{resolve,reject,timer});
      this.worker.postMessage({id,method,args});
    });
  }
  async stop() {await this.worker.terminate();}
}
module.exports={Isolate};
