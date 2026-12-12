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
