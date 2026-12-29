// Synthetic text only; enough history for the real native kernel to offer a fold.
export const compressionTuning = {
  nudgeGrowthTokens: 1000, preserveRecentMessages: 2, preserveRecentTokens: 200,
  minCompressRangeChars: 1000, maxSummaryLength: 3000, messageTimestamps: false,
};

export const piMcpTools = [
  { name: 'cindy_mcp_list_tools', parameters: { type: 'object', properties: { server: { type: 'string' }, tool: { type: 'string' } } } },
  { name: 'cindy_mcp_call_tool', parameters: { type: 'object', properties: {
    server: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' },
  } } },
];

export function invokeGhost(content, pi, historyNamespace) {
  const args = { ghost_id: 'billion-candy', tool: 'compress', args: { content } };
  if (historyNamespace !== false) args.namespace = historyNamespace === undefined ? 'local' : historyNamespace;
  return pi ? { server: 'cindy', tool: 'ghost_call', args } : args;
}

export function textConversation(turns = 35) {
  const words = length => Array.from({ length }, (_, index) => 'synthetic' + index).join(' ');
  return { model: 'synthetic-model', max_tokens: 100, system: 'Synthetic test assistant.',
    messages: Array.from({ length: turns }, (_, index) => [
      { role: 'user', content: 'Question ' + index + ': ' + words(300) },
      { role: 'assistant', content: 'Answer ' + index + ': ' + words(600) },
    ]).flat() };
}
