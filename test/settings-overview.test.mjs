import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';

const script = fs.readFileSync(new URL('../plugin/settings.js', import.meta.url), 'utf8');

async function openSettings(locale, overview, usage, session, dashboard, replies = {}) {
  const nodes = new Map();
  const element = id => ({
    id, style: {}, dataset: {}, children: [], attrs: {}, value: '',
    get childNodes() {return this.children;},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, handler) { this[type] = handler; },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    getAttribute(key) { return this.attrs[key]; },
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; },
    querySelectorAll() { return []; },
  });
  const find = id => {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  const document = {
    documentElement: {}, createElement: element, querySelector: find, getElementById: find,
    querySelectorAll: selector => selector === '[role="tab"]' ? ['tab-overview','tab-sessions','tab-logs'].map(find) : [],
  };
  class BroadcastChannel {
    postMessage({type,reqId}) {
      const reply = replies[type] ?? (type === 'native-sessions'
        ? {ok:true,result:{total:1,unfilteredTotal:1,pageSize:20,sessions:[session]}}
        : type === 'native-session-detail' ? {ok:true,result:session}
        : type === 'measured-overview' ? {ok:!!usage,usage} : type === 'native-overview' ? {ok:!!overview, overview}
        : {ok:true, stats:{stages:{}}, sessions:[], protocols:[], events:[], ...dashboard});
      queueMicrotask(() => this.onmessage({data:{from:'brain',reqId,...reply}}));
    }
  }
  vm.runInNewContext(script, {
    document, BroadcastChannel, crypto, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: async () => ({json: async () => ({context:{locale}})}),
  });
  await tick();
  return find;
}

for (const locale of ['zh-CN','en']) {
  test(locale + ' overview renders saved folds even without billing receipts', async () => {
    const find = await openSettings(locale, {sessions:2,live:0,requests:20,foldsTotal:16,
      savedEstimated:209609,grossSavedTotal:209609,hasFoldData:false,hitPct:null});
    assert.equal(find('#global-error').hidden,true);
    const tiles = find('#global-metrics').children;
    assert.equal(tiles.length,5);
    assert.equal(tiles[2].children[1].textContent,'209.6K');
    assert.equal(tiles[3].children[1].textContent,'2');
    assert.equal(tiles[4].children[1].textContent,'20');
    assert.match(tiles[4].children[2].textContent,/16/);
  });
}
test('empty overview and missing response have different states', async () => {
  const empty = await openSettings('zh-CN',{sessions:0,live:0,requests:0,foldsTotal:0});
  assert.equal(empty('#global-error').hidden,true);
  assert.equal(empty('#global-metrics').children[4].children[1].textContent,'0');
  const missing = await openSettings('zh-CN',null);
  assert.equal(missing('#global-error').hidden,false);
});

test('measured totals remain distinct from the native sample and preserve zero values',async()=>{
  const find=await openSettings('zh-CN',{sessions:1,foldsTotal:0,requests:1,hitPct:75},
    {chats:1,turns:2,cacheHits:7500,cacheInput:20000,cacheTurns:2,outputTurns:2,output:0,pricedTurns:1,costUsd:0.2});
  const measured=find('#measured-metrics').children;
  assert.equal(measured[0].children[1].textContent,'37.5%');
  assert.match(measured[1].children[1].textContent,/0.20/);
  assert.equal(measured[4].children[1].textContent,'0');
  const large=await openSettings('en',{},{chats:1,turns:1,cacheTurns:1,outputTurns:1,pricedTurns:1,costUsd:171.0093});
  assert.equal(large('#measured-metrics').children[1].children[1].textContent,'≈ $171.01');
  const ledger=find('#global-metrics').children;
  const labels=[...measured,...ledger].map(tile=>tile.children[0].textContent);
  assert.equal(new Set(labels).size,labels.length);
  assert(!ledger.some(tile=>tile.children[1].textContent==='75%'));
  const html=fs.readFileSync(new URL('../plugin/settings.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/data-count="(?:inputTokens|outputTokens|cacheReadTokens|requests|tracked)"/);
  assert.equal(find('#measured-status').textContent,'1 个主对话 · 2 轮 · 费用覆盖 1 轮');
});

test('fold economics distinguish missing receipts, missing quotes and a negative balance',async()=>{
  const zero=await openSettings('zh-CN',{foldReceipts:0,pricedFoldReceipts:0});
  assert.match(zero('#global-metrics').children[0].children[2].textContent,/等待压缩后/);
  const data={foldReceipts:2,pricedFoldReceipts:1,measuredGross:610,hasFoldData:true,netSavedTotal:-50,repayTotal:600,summaryCostTotal:60};
  const partial=await openSettings('en',data);
  assert.equal(partial('#global-metrics').children[0].children[1].textContent,'—');
  assert.equal(partial('#global-metrics').children[1].children[1].textContent,'-50');
  const complete=await openSettings('zh-CN',{...data,pricedFoldReceipts:2,paybackUsdTotal:{saved:0.02,spent:0.03}});
  assert.match(complete('#global-metrics').children[0].children[1].textContent,/-\$0\.01/);
});

for (const locale of ['zh-CN','en']) {
  test(locale+' coverage only calls out incomplete data',async()=>{
    const usage={chats:1,turns:325,cacheTurns:325,outputTurns:325,pricedTurns:325};
    const full=await openSettings(locale,{},usage);
    const text=full('#measured-status').textContent;
    assert.equal(text.split('325').length,2);
    const partial=await openSettings(locale,{},{...usage,pricedTurns:302});
    assert.equal(partial('#measured-status').textContent.split('325').length,2);
    assert.match(partial('#measured-status').textContent,/302/);
  });
}

for (const locale of ['zh-CN','en']) {
  test(locale+' overview, session cards and request table share metric names',async()=>{
    const find=await openSettings(locale,{requests:1,foldsTotal:0},
      {chats:1,turns:1,cacheTurns:1,outputTurns:1,pricedTurns:1,cacheInput:20,cacheHits:10,output:3,costUsd:1},
      {id:'fixture',requests:1,blocks:0,inputTokens:20,cachedTokens:10,outputTokens:3,cacheHitPct:50,
        usageSamples:[{seq:1,input:20,cached:10,output:3}]});
    find('tab-sessions').click();
    await tick();
    const row=find('#native-session-list').children[0];
    row.open=true;
    await row.toggle();
    const [metrics,table]=row.children[1].children[1].children;
    const headers=table.children[1].children[0].children.slice(1).map(cell=>cell.textContent);
    const cards=find('#measured-metrics').children.map(tile=>tile.children[0].textContent);
    assert.deepEqual(headers,cards.slice(2));
    const names=metrics.children.map(el=>el.children[0].textContent);
    for (const label of [cards[0],...headers,find('#global-metrics').children[4].children[0].textContent])
      assert(names.includes(label),label);
  });
}

test('setup steps replace the zeros only until Bili has seen a chat',async()=>{
  const open=(stats,sessions=[])=>openSettings('zh-CN',{},undefined,undefined,{stats,sessions});
  const panes=find=>['#welcome','#results-card','#usage-card','#diagnostics'].map(id=>find(id).hidden);
  assert.deepEqual(panes(await open({received:0,stages:{}})),[false,true,true,true]);
  assert.deepEqual(panes(await open({received:3,stages:{}})),[true,false,false,false]);
  // Unreadable history is a problem to report, not a first use.
  assert.deepEqual(panes(await open({received:0,stages:{},historyAvailable:false})),[true,false,false,false]);
});

test('settings have three tabs and no GitHub version lookup permission',()=>{
  const html=fs.readFileSync(new URL('../plugin/settings.html',import.meta.url),'utf8');
  const manifest=JSON.parse(fs.readFileSync(new URL('../plugin/ghost.json',import.meta.url),'utf8'));
  assert.deepEqual([...html.matchAll(/role="tab" aria-controls="([^"]+)"/g)].map(match=>match[1]),['overview','sessions','logs']);
  assert.doesNotMatch(html+script,/tab-releases|check-upstream|release-notes|bundled-update/);
  assert.ok(!manifest.network);
  assert.match(html.slice(html.indexOf('id="overview"'),html.indexOf('id="sessions"')), /id="migration-action"/);
});

for(const [locale,mode,command,after] of [['zh-CN','export','export-local-state','exported'],['en','import-ready','import-local-state','imported']]) {
  test(locale+' overview keeps the migration action available',async()=>{
    const reply=migration=>({type:'maintenance-state',ok:true,maintenance:{migration,active:false}});
    const find=await openSettings(locale,{},null,null,{}, {'maintenance-status':reply(mode),[command]:reply(after)});
    assert.equal(find('#migration').hidden,false);
    const button=find('#migration-action');
    assert.equal(button.hidden,false);
    assert.match(button.textContent,/准备迁移快照|Import development data/);
    await button.click();
    assert.equal(button.hidden,true);
    assert.match(find('#migration-message').textContent,/快照已就绪.*总览|Imported/);
  });
}

const engineChat={id:'chat-1',label:'Synthetic companion',kind:'bot',model:'fixture',requests:3,at:1_798_000_000_000};
for (const [locale,names,switched,failed,fallback] of [
  ['zh-CN',['Bili','本地引擎'],/已改用本地引擎，发送下一条消息后生效/,/没能切换.*启动检查没有通过.*仍在使用原来的引擎/,/已恢复使用 Bili。.*无法读写数据/],
  ['en',['Bili','Local engine'],/now uses the local engine, starting with your next message/,/could not be switched.*startup check failed.*previous engine stays/i,/back on Bili.*cannot read or write/],
]) {
  test(locale+' settings switch one session at a time and explain a failure or a fallback',async()=>{
    const answer={ok:true,engine:'local'};
    const chats=[engineChat,...Array.from({length:9},(_,i)=>({...engineChat,id:'other-'+i,label:'Other '+i,kind:'task'}))];
    const engines={sessions:{'other-0':{engine:'bili',fallback:{reason:'storage'}},'other-1':{engine:'local',summary:{blocks:3,compressedTokens:52000}}},overview:null};
    const find=await openSettings(locale,{},undefined,undefined,{stats:{stages:{},received:3},sessions:chats,engines},{'select-engine':answer});
    const rows=()=>find('#engine-list').children, select=row=>row.children[1];
    assert.equal(find('#engine-choice').hidden,false);
    assert.equal(find('#local-card').hidden,true);
    assert.deepEqual([rows().length,find('#engine-more').hidden],[8,false]);
    assert.deepEqual(select(rows()[0]).children.map(option=>option.textContent),names);
    assert.match(select(rows()[0]).attrs['aria-label'],/Synthetic companion/);
    assert.deepEqual(rows().slice(0,3).map(row=>select(row).value),['bili','bili','local']);
    assert.match(rows()[1].children[2].textContent,fallback);
    assert.match(rows()[2].children[2].textContent,/52K/);
    select(rows()[0]).value='local';
    select(rows()[0]).change();
    assert.equal(select(rows()[0]).disabled,true);
    for (let i=0;i<10;i++) await tick();
    assert.match(find('#engine-notice').textContent,switched);
    assert.deepEqual([select(rows()[0]).value,select(rows()[0]).disabled],['local',false]);
    Object.assign(answer,{ok:false,engine:'bili',error:'probe'});
    select(rows()[1]).value='local';
    select(rows()[1]).change();
    for (let i=0;i<10;i++) await tick();
    assert.match(find('#engine-notice').textContent,failed);
    assert.equal(select(rows()[1]).value,'bili');
    find('#session-search').value='synthetic';
    find('#session-search').input();
    assert.equal(rows().length,1);
  });

  test(locale+' overview keeps local figures apart and claims savings only with a receipt',async()=>{
    const overview={sessions:2,folds:4,foldedTokens:52000,receipts:0,priced:0};
    const open=extra=>openSettings(locale,{requests:9},undefined,undefined,{stats:{stages:{},received:3},sessions:[engineChat],engines:{sessions:{},overview:{...overview,...extra}}});
    const values=find=>find('#local-metrics').children.map(tile=>tile.children[1].textContent);
    const waiting=await open({});
    assert.equal(waiting('#local-card').hidden,false);
    assert.deepEqual(values(waiting),['—','—','≈ 52K','4','2']);
    const titles=waiting('#local-metrics').children.map(tile=>tile.children[0].textContent);
    assert.equal(new Set(titles.filter(Boolean)).size,5);
    const partly=await open({receipts:2,priced:1,net:-300});
    assert.deepEqual(values(partly).slice(0,2),['-300','—']);
    const settled=await open({receipts:2,priced:2,net:4000,savedUsd:0.03,spentUsd:0.01});
    assert.deepEqual(values(settled).slice(0,2),['4K','≈ $0.02']);
    assert.notEqual(settled('#local-status').textContent,waiting('#local-status').textContent);
  });
}

test('both languages define the same settings texts',()=>{
  const source=script.slice(script.indexOf('const strings = ')+'const strings = '.length,script.indexOf('\nconst STATE_TONES'));
  const strings=vm.runInNewContext('('+source.trim().replace(/;$/,'')+')');
  const keys=(value,prefix='')=>value&&typeof value==='object'&&!Array.isArray(value)
    ?Object.entries(value).flatMap(([key,item])=>keys(item,prefix+'.'+key)):[prefix];
  assert.deepEqual(keys(strings.zh).sort(),keys(strings.en).sort());
  // A second key of the same name would silently replace the first.
  for(const language of source.split(/\n  (?:zh|en): \{\n/).slice(1)){
    const names=[...language.matchAll(/^    (\w+):/gm)].map(match=>match[1]);
    assert.deepEqual(names.filter((name,index)=>names.indexOf(name)!==index),[]);
  }
});

for (const locale of ['zh-CN','en']) test(locale+' new main chat default is editable before any chat and rolls back a failed save',async()=>{
  const response={ok:true,engine:'bili'};
  const find=await openSettings(locale,{},undefined,undefined,{engines:{sessions:{}},companionDefault:'local'},{'companion-default':response});
  const select=find('#companion-default');
  assert.equal(find('#engine-choice').hidden,false);
  assert.deepEqual([select.disabled,select.value],[false,'local']);
  assert.equal(select.children[0].textContent,locale==='en'?'Local engine':'本地引擎');
  select.value='bili';await select.change();
  assert.equal(find('#engine-notice').dataset.tone,'success');
  response.ok=false;
  select.value='local';await select.change();
  assert.equal(select.value,'bili');
  assert.equal(find('#engine-notice').dataset.tone,'error');
});

for (const locale of ['zh-CN','en']) test(locale+' settings explain handoff progress and changed records',async()=>{
  const engines={sessions:{other:{engine:'local',handoffSkipped:true}}};
  const sessions=[engineChat,{...engineChat,id:'other'}];
  const find=await openSettings(locale,{},undefined,undefined,{stats:{stages:{},received:3},sessions,engines},
    {'select-engine':{ok:true,engine:'local',transferring:true}});
  const rows=()=>find('#engine-list').children;
  assert.match(rows()[1].children[2].textContent,locale==='en'?/could not be verified/:/无法核实/);
  const select=rows()[0].children[1];select.value='local';select.change();
  for(let i=0;i<10;i++)await tick();
  const waiting=locale==='en'?/matching full request/:/匹配的完整请求/;
  assert.match(find('#engine-notice').textContent,waiting);
  assert.match(rows()[0].children[2].textContent,waiting);
});
