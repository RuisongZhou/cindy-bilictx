// Isolate for the plugin's own engine. It opens one private database and never
// loads Bili, reaches the network or sees a credential.
import { parentPort, workerData } from 'node:worker_threads';
import path from 'node:path';
import { createEngine, algorithmVersion } from '../compression/engine.mjs';
import { openStore, fault, stateSchema } from '../compression/store.mjs';
import { selfTest } from '../compression/probe.mjs';
import { patchOf } from '../compression/patch.mjs';
import { gatewayGuide } from './gateway.cjs';

const known = new Set(['integrity', 'storage', 'storage-unavailable', 'busy', 'stale', 'unsafe-view', 'probe']);
const codeOf = error => known.has(error?.code) ? error.code
  : typeof error?.syscall === 'string' ? 'storage' : 'internal';

function start() {
  const { directory, lineage, settings, namespace, check } = workerData;
  // Part of Node 22.13 and later. Older or reduced runtimes keep using Bili.
  const sqlite = process.getBuiltinModule?.('node:sqlite');
  if (!sqlite?.DatabaseSync) throw fault('storage-unavailable');
  if (check) selfTest(sqlite.DatabaseSync);
  const store = openStore({ DatabaseSync: sqlite.DatabaseSync, file: path.join(directory, 'state.sqlite'), lineage, check });
  const engine = createEngine({ store, settings });
  const methods = {
    ...engine,
    prepare({ gateway, ...input }) {
      const { request, ...reply } = engine.prepare({ ...input,
        guide: gateway && { wireName: gateway.wireName,
          ...gatewayGuide({ ...gateway, namespace, format: input.format, content: '<JSON array of ranges as a string>' }) } });
      return request ? { ...reply, patch: patchOf(input.request, request) } : reply;
    },
  };
  delete methods.epoch;
  parentPort.on('message', ({ id, method, args }) => {
    try {
      if (!Object.hasOwn(methods, method)) throw fault('stale');
      parentPort.postMessage({ id, result: methods[method](...args) });
    } catch (error) { parentPort.postMessage({ id, error: true, reason: codeOf(error) }); }
  });
  parentPort.postMessage({ ready: true, epoch: engine.epoch, algorithm: algorithmVersion, stateSchema });
}
try { start(); } catch (error) {
  parentPort.postMessage({ failed: true, reason: codeOf(error) });
  process.exitCode = 1;
}
