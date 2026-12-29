import { isObject } from './wire/shared.mjs';

// Some harnesses need a whole model step to find the Cindy gateway before they
// can call it. A notice only exists in the outgoing copy, so the request that
// brings the answer no longer shows it. This recognises exactly that step: one
// new lookup of the bound gateway with its one result, and nothing else.
const parse = text => { try { return JSON.parse(text); } catch { /* Plain text describes no tool. */ } };
const gatewayTools = ['ghost_call', 'call_tool'];
const schemaFields = ['inputSchema', 'input_schema', 'parameters', 'schema'];

// These lookups report an error as an ordinary result. Success is one entry
// for exactly this tool that comes with its schema.
function describes(reply, tool, assumedServer) {
  if (!reply || reply.ok === false || reply.error || reply.isError) return false;
  const list = Array.isArray(reply) ? reply : reply.tools ?? reply.results ?? [reply];
  if (!Array.isArray(list)) return false;
  const matches = list.filter(entry => {
    const name = entry?.name ?? entry?.tool_name, server = entry?.serverId ?? entry?.server ?? assumedServer;
    return name === 'cindy__' + tool || (name === tool && server === 'cindy');
  });
  return matches.length === 1 && schemaFields.some(field => isObject(matches[0][field]));
}

const claude = { name: 'ToolSearch', succeeded({ query }, result, { wireName }) {
  const content = result.raw?.content;
  if (result.raw?.is_error) return false;
  if (Array.isArray(content) && content.some(part => part?.type === 'tool_reference' && part.tool_name === wireName)) return true;
  // Some transports return the schema as text. Only an exact selection counts.
  return query === 'select:' + wireName && !/^\s*No matching deferred tools\b/.test(result.text);
} };
const others = new Map([
  ['cindy_mcp_call_tool', { name: 'cindy_mcp_list_tools', succeeded({ server, tool }, result, { format }) {
    let reply = parse(result.text);
    // Gemini wraps the text of a result in an object.
    const text = format === 'google' ? reply?.output ?? reply?.result : undefined;
    if (typeof text === 'string') reply = parse(text);
    return server === 'cindy' && gatewayTools.includes(tool) && describes(reply, tool, 'cindy');
  } }],
  ['use_tool', { name: 'search_tool', succeeded({ query }, result) {
    const tool = gatewayTools.find(name => query === 'cindy__' + name);
    return !!tool && describes(parse(result.text), tool);
  } }],
]);

// `since` is the first unit that the previous request did not have. Without a
// known previous request, the last assistant turn is all that can be new.
// Returns the name of the lookup tool.
export function gatewayLookup({ units, pairs }, { format, wireName, since }) {
  const lookup = others.get(wireName) ?? (wireName && format === 'anthropic' ? claude : undefined);
  const { turn } = units.findLast(entry => entry.role === 'assistant') ?? {};
  if (!lookup || turn === undefined) return;
  const from = since ?? units.findIndex(entry => entry.turn === turn), fresh = units.slice(from);
  const [call, ...calls] = fresh.filter(entry => entry.kind === 'call'), [result, ...results] = fresh.filter(entry => entry.kind === 'result');
  if (call?.name !== lookup.name || calls.length || !result || results.length) return;
  if (!pairs.some(pair => pair.calls.length === 1 && units[pair.calls[0]] === call && units[pair.results[0]] === result)) return;
  // The model may think or talk before the call. Claude Code adds a line of its
  // own behind a loaded tool. Any other text means that the work has moved on.
  if (!fresh.every(entry => entry === call || entry === result || entry.role === 'system' || entry.injected ||
      (entry.role === 'assistant' ? entry.seq < result.seq && ['text', 'reasoning'].includes(entry.kind)
        : lookup === claude && entry.item === result.item && entry.text.trim() === 'Tool loaded.'))) return;
  const args = parse(call.text);
  return isObject(args) && lookup.succeeded(args, result, { format, wireName }) ? lookup.name : undefined;
}
