import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';

// Run the page's own refresh and tab handlers with a synthetic MCP host.
test('an open usage popover clears measurements when its app call loses access', async () => {
  const html = fs.readFileSync(new URL('../plugin/ui/usage.html',import.meta.url),'utf8');
  const script = html.split('<script type="module">')[1].split('</script>')[0].replace(/import .*?;/,'');
  const nodes = new Map();
  const document = {documentElement:{style:{}},getElementById(id) {
    if (!nodes.has(id)) nodes.set(id,{style:{},dataset:{},setAttribute(){},addEventListener(event,fn){this[event]=fn;}});
    return nodes.get(id);
  }};
  let instance, denied = false;
  class App {
    constructor(){instance=this;}
    async connect(){}
    getHostContext(){return {locale:'en',theme:'dark'};}
    async callServerTool({name}){
      assert.equal(name,'read_turn_usage');
      if (denied) return {isError:true};
      return {structuredContent:{turn:{total:160},history:{turns:1,total:160}}};
    }
  }
  try {
    await vm.runInNewContext('(async()=>{'+script+'})()',{App,document,setTimeout,clearTimeout,AbortController});
    await tick();
    assert.equal(nodes.get('total').textContent,'160 tok');
    denied=true;
    nodes.get('history-tab').click();
    await tick();
    assert.equal(nodes.get('total').textContent,'—');
    assert.match(nodes.get('usage-note').textContent,/unavailable/);
  } finally { await instance?.onteardown(); }
});

for (const [locale,theme,inputLabel,savedLabel,unavailable] of [
  ['zh-CN','light','输入估算','上次请求估算',/无法自动压缩/],
  ['en','dark','Input estimate','Last request estimate',/automatic compression is unavailable/],
]) {
  test('context popover updates source, window and compression status, '+locale+' '+theme, async()=>{
    const html=fs.readFileSync(new URL('../plugin/ui/usage.html',import.meta.url),'utf8');
    const script=html.split('<script type="module">')[1].split('</script>')[0].replace(/import .*?;/,'');
    const nodes=new Map();
    const document={documentElement:{style:{}},getElementById(id) {
      if (!nodes.has(id)) nodes.set(id,{style:{},dataset:{},setAttribute(){},addEventListener(){},replaceChildren(){}});
      return nodes.get(id);
    }};
    let instance, refresh;
    let details = {context:{used:42000,limit:200000,percent:21,source:'request-input'}};
    class App {
      constructor(){instance=this;}
      async connect(){}
      getHostContext(){return {locale,theme,cindy:{input:{view:'context'}}};}
      async callServerTool({arguments:args}){
        assert.equal(args.view,'context');
        return {structuredContent:details};
      }
    }
    try {
      await vm.runInNewContext('(async()=>{'+script+'})()',{
        App, document, AbortController, setTimeout: fn => { refresh = fn; }, clearTimeout() {},
      });
      await tick();
      assert.equal(document.documentElement.style.colorScheme,theme);
      assert.equal(nodes.get('source-pill').textContent,inputLabel);
      assert.equal(nodes.get('percent').textContent,'≈21%');
      assert.equal(nodes.get('capacity-fraction').textContent,'≈42K / 200K tok');
      assert.equal(nodes.get('remaining-value').textContent,'158K');
      assert.match(nodes.get('capacity').title,/42,000 \/ 200,000/);
      assert.equal(nodes.get('recent').hidden,true);
      details = {context:{used:98232,source:'last-request'},compression:{state:'unavailable',reason:'no-payload'}};
      await refresh();
      assert.equal(nodes.get('source-pill').textContent,savedLabel);
      // A count without a known limit never becomes a share or a ring.
      assert.equal(nodes.get('percent').textContent,'≈98.2K tok');
      assert.match(nodes.get('capacity').title,/98,232/);
      assert.equal(nodes.get('ring').hidden,true);
      assert.equal(nodes.get('remaining').hidden,true);
      assert.match(nodes.get('context-note').textContent,unavailable);
      details.context={source:'cindy',used:350000};
      await refresh();
      assert.equal(nodes.get('source-pill').textContent,locale==='en'?'From Cindy':'Cindy 统计');
      assert.equal(nodes.get('percent').textContent,'350K tok');
      assert.equal(nodes.get('ring').hidden,true);
      assert.equal(nodes.get('remaining').hidden,true);
      assert.match(nodes.get('context-note').textContent,unavailable);
      details.context={...details.context,limit:500000,percent:70};
      await refresh();
      assert.equal(nodes.get('percent').textContent,'70%');
      assert.equal(nodes.get('capacity-fraction').textContent,'350K / 500K tok');
      assert.equal(nodes.get('ring').hidden,false);
      assert.equal(nodes.get('remaining').hidden,false);
      details.compression={state:'unavailable',reason:'remote-model',computer:'Studio Mac'};
      await refresh();
      assert.match(nodes.get('context-note').textContent,/Studio Mac/);
      assert.doesNotMatch(nodes.get('context-note').textContent,/压缩上下文|Compact context/);
      details.compaction={state:'idle'};
      await refresh();
      assert.match(nodes.get('context-note').textContent,/压缩上下文|Compact context/);
      details.compression={state:'unavailable',reason:'remote-model'};
      await refresh();
      assert.match(nodes.get('context-note').textContent,/另一台电脑|another computer/);
      // Each reason reads differently, and one that clears itself needs no action.
      const notes=new Set();
      for(const reason of ['no-payload','oversized','incremental','disabled','no-gateway','unsupported-body','deadline','failed','unknown']){
        details={compression:{state:'unavailable',reason},compaction:{state:'idle'}};
        await refresh();
        const note=nodes.get('context-note').textContent;
        notes.add(note);
        assert.equal(/压缩上下文|Compact context/.test(note),!['deadline','failed'].includes(reason),reason);
        assert.equal(/下次发消息会自动重试|try again with your next message/.test(note),['deadline','failed'].includes(reason),reason);
      }
      assert.equal(notes.size,9);
      details.compression.reason='retained';
      await refresh();
      assert.match(nodes.get('context-note').textContent,/内容太大|too large/);
      details={compression:{state:'available'}};
      await refresh();
      assert.equal(nodes.get('context-note').dataset.state,'success');
      // The same notes name the local engine in a chat that uses it.
      const other=locale==='zh-CN'?/本地引擎/:/local engine/i;
      for(const compression of [{state:'available'},...['oversized','failed','unconfirmed','no-gateway'].map(reason=>({state:'unavailable',reason}))]){
        details={engine:'local',context:{used:40,limit:100,percent:40,source:'local',compressed:9000},compression,compaction:{state:'idle'}};
        await refresh();
        for(const id of ['context-note','recent-label','source-pill'])assert.doesNotMatch(nodes.get(id).textContent,/Bili/);
        assert.match(nodes.get('source-pill').textContent,other);
        assert.match(nodes.get('recent-label').textContent,other);
      }
      details={compression:{state:'waiting'}};
      await refresh();
      assert.equal(nodes.get('source-pill').hidden,true);
      assert.equal(nodes.get('capacity').hidden,true);
      assert.equal(nodes.get('percent').textContent,'—');
      // Suggest compacting only when the window is nearly full and it is possible.
      details={context:{used:186000,limit:200000,percent:93,source:'bili'},compression:{state:'available'},compaction:{state:'idle'}};
      await refresh();
      assert.equal(nodes.get('compact-button').className,'is-primary');
      assert.match(nodes.get('compact-status').textContent,/快满|almost full/);
      details.compaction={state:'idle',busy:true};
      await refresh();
      assert.equal(nodes.get('compact-button').className,'');
      assert.doesNotMatch(nodes.get('compact-status').textContent,/快满|almost full/);
      details={compression:{state:'unavailable',reason:'compacted'},compaction:{state:'completed',before:25000,after:16100}};
      await refresh();
      assert.match(nodes.get('compact-status').textContent,/25K → 16.1K tok.*(下一条消息|next message)/);
      assert.equal(nodes.get('context-note').hidden,true);
    } finally { await instance?.onteardown(); }
  });
}
