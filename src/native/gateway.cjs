'use strict';

// Cindy's tool gateway as each harness declares it. Both engines describe the
// same call forms and never address a tool that Cindy did not register.
const ghostTarget = (args, namespace) => ({ghost_id:'billion-candy',namespace,tool:'compress',args});
// Cindy can keep ghost_call behind its server's own call_tool. Both carry the
// same arguments, so a conversation may contain either form.
const wrapGhost = (tool, target) => tool === 'call_tool' ? { name: 'ghost_call', args: target } : target;
// Pi, Grok, Antigravity and Codex name the Cindy tool inside their arguments.
function gatewayTool(wireName) {
  if (/(?:^|_)ghost_call$/.test(wireName)) return 'ghost_call';
  if (/^(?:mcp__?cindy(?:_ghosts)?__?)?call_tool$/.test(wireName)) return 'call_tool';
}

// How the current model reaches this plugin's compress tool.
function gatewayGuide({namespace,format,wireName,wireNamespace,wireCustom,wireToolSummary,deferredGateway,content}) {
  const pi=wireName==='cindy_mcp_call_tool',gateway=gatewayTool(wireName);
  const google=format==='google',responses=format==='responses';
  const example=ghostTarget({content},namespace);
  const toolTarget='{ghost_id:"billion-candy",namespace:'+JSON.stringify(example.namespace)+',tool:"compress",args:{content:...}}';
  const grok=responses&&wireName==='use_tool';
  const codex=responses&&wireName==='exec';
  const agy=google&&wireName==='call_mcp_tool';
  const execCall=tool=>'text(await tools.mcp__cindy__'+tool+'('+JSON.stringify(wrapGhost(tool,example))+'));';
  const execExample=execCall('ghost_call');
  const rawArgs=codex?(wireCustom?execExample:JSON.stringify({input:execExample})):grok?'{tool_name:"cindy__ghost_call",tool_input:'+toolTarget+'}':
    agy?'{ServerName:"cindy",ToolName:"ghost_call",Arguments:'+toolTarget+'}':
    pi?'{server:"cindy",tool:"ghost_call",args:'+toolTarget+'}':gateway==='call_tool'?'{name:"ghost_call",args:'+toolTarget+'}':gateway?toolTarget:'{args:{content:...}}';
  const args=google&&wireToolSummary?rawArgs.slice(0,-1)+',toolSummary:"Compact conversation"}':rawArgs;
  const inspect=codex&&wireCustom?'Check that tools.mcp__cindy__ghost_call is available in exec before submitting a summary. If unavailable, continue normally. Pass raw JavaScript to exec. ':
    deferredGateway?'First load the Cindy MCP gateway with ToolSearch using {query:"select:'+wireName+'"}. If it is unavailable, continue normally. ':
    grok?'First find the Cindy MCP gateway with search_tool using {query:"cindy__ghost_call"}. If it is unavailable, continue normally. ':
    pi?'First inspect cindy/ghost_call using cindy_mcp_list_tools with {server:"cindy",tool:"ghost_call"}. ':'';
  // These engines name the Cindy tool in their arguments, so the declared
  // tools alone cannot show which of the two forms this host offers.
  const alternative=codex?' If tools.mcp__cindy__ghost_call is missing but tools.mcp__cindy__call_tool is available, use '+execCall('call_tool')+' in exec instead.':
    pi||grok||agy?' If the Cindy server lists call_tool but not ghost_call, name call_tool instead and pass {name:"ghost_call",args:<the ghost_call arguments>}.':'';
  return {inspect,tool:(wireNamespace?wireNamespace+'.':'')+wireName,args,alternative};
}
module.exports={ghostTarget,wrapGhost,gatewayTool,gatewayGuide};
