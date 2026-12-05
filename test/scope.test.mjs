import test from 'node:test';
import assert from 'node:assert/strict';
import { createHost, payloadEvent } from './harness.mjs';

// Security boundaries, not one test per field or an imitation of kernel logic.
test('unrelated/unknown sessions, unsupported routes and unavailable workers preserve requests', async () => {
  const host = createHost({ resolveSession: id => id === 'unknown' ? undefined : id === 'ordinary' ? { kind: 'task' } : { kind: 'bot', id: 'synthetic-bot' } });
  const request = { model: 'synthetic', max_tokens: 100, system: 'Synthetic', messages: [{ role: 'user', content: 'Synthetic input' }] };
  const original = JSON.stringify(request);
  for (const id of ['ordinary', 'unknown']) assert.equal((await host.emit(payloadEvent(id, request)))[0].action, 'allow');
  const acp = payloadEvent('canonical', request); acp.data.route.agentKind = 'acp';
  assert.equal((await host.emit(acp))[0].action, 'allow');
  assert.equal(host.nodeCalls.length, 0);
  assert.equal((await host.emit(payloadEvent('canonical', request)))[0].action, 'allow');
  assert.equal(JSON.stringify(request), original);
  assert.equal(host.summaries.length, 0);
  const before = JSON.stringify(host.kv);
  assert.equal((await host.fromSettings({ type: 'check-upstream', reqId: 'version' }))[0].tag, 'v9.9.9');
  assert.equal(JSON.stringify(host.kv), before);
});
