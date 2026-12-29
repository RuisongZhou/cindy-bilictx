import { createEngine } from './engine.mjs';
import { openStore, fault } from './store.mjs';

// Folds, restores and searches a synthetic conversation in memory. It runs
// before a chat is switched to this engine and touches no user data.
export function selfTest(DatabaseSync) {
  const store = openStore({ DatabaseSync, file: ':memory:', lineage: 'probe' });
  const engine = createEngine({ store, settings: { preserveRecentMessages: 2, preserveRecentTokens: 200, minCompressRangeChars: 1000 } });
  try {
    const guide = { inspect: '', tool: 'probe', args: '{}', alternative: '' };
    const request = { model: 'synthetic', max_tokens: 1000, system: 'Synthetic check.', messages: Array.from({ length: 12 }, (_, index) =>
      ({ role: index % 2 ? 'assistant' : 'user', content: `Record ${index} PROBE_${index}: ${'Generated material for the engine check. '.repeat(30)}` })) };
    const before = JSON.stringify(request);
    const run = (id, body, pending) => {
      const reply = engine.prepare({ requestId: id, scope: 'probe', request: body, format: 'anthropic', guide, pending });
      if (!reply.request || engine.confirm({ requestId: id, token: reply.confirm }).state !== 'committed') throw fault('probe');
      return reply;
    };
    const first = run('a', request), { startRef, endRef } = first.ranges[0];
    const summary = 'Synthetic records were reviewed. Continue with the latest exchange.';
    const next = { ...request, messages: [...request.messages, { role: 'user', content: 'Continue.' }] };
    const folded = run('b', next, { ...first.view, binding: first.nativeSessionId, content: JSON.stringify([{ startId: startRef, endId: endRef, summary }]) });
    const sent = JSON.stringify(folded.request), read = (tool, args) => engine.retrieve({ scope: 'probe', binding: folded.nativeSessionId, tool, args });
    if (folded.blocks !== 1 || !sent.includes(summary) || sent.includes('PROBE_1:') || JSON.stringify(request) !== before ||
        !read('decompress', { blockId: 'b1' }).text.includes(request.messages[1].content) || !read('search_context', { query: 'PROBE_1', limit: 1 }).text.includes('b1')) throw fault('probe');
  } finally { engine.close(); }
}
