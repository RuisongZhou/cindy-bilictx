// Unmodified upstream prepare/tool APIs; no provider forwarding or summary model calls.
import { countSystemAndToolsTokens, createEngineContext } from '../../upstream/billion-context/src/server.ts';
import { loadOptions } from '../../upstream/billion-context/src/config.ts';
import { estimateCoreMessages } from '../../upstream/billion-context/src/preflight.ts';
import { countLoadedToolTokens } from '../../upstream/billion-context/src/server/budget.ts';
import { resolveCompress, resolveCompressPrompts, resolveCompressSurfaceDetailed, resolveRequestConfig } from '../../upstream/billion-context/src/compress-settings.ts';
import { prepareAnthropic } from '../../upstream/billion-context/src/server/prepare-anthropic.ts';
import { handlePluginManifest, handlePluginTool, preparePluginWireMetadata, recordPluginSession, rememberPluginMessages } from '../../upstream/billion-context/src/plugin.ts';
import { flushAllSessions, getSessionAsync, markDirty, storeEffectiveConfig, withSessionLock } from '../../upstream/billion-context/src/session.ts';
import { detectWireFormat, anthropicToCore, openaiToCore, responsesToCore, googleToCore, extractSystem } from 'acp-kernel/wire';

// The build injects the identity of the exact source used for this component.
// The loader checks it against the hashed manifest before creating the engine.
export const componentInfo = __BILI_COMPONENT_INFO__;

function capture() {
  return { statusCode: 200, setHeader() {}, writeHead(status) { this.statusCode = status; },
    end(text) { this.value = JSON.parse(String(text)); } };
}

export async function createNativeEngine() {
  const engine = await createEngineContext(loadOptions());
  const active = new Set();
  const globalSettings = resolveCompress(engine.opts.routes, undefined, undefined, engine.opts.compress);
  const globalConfig = resolveRequestConfig(engine.config, engine.opts.routes, undefined, undefined, undefined, engine.opts.compress, engine.opts.namedProviders);
  return {
    receive({ request, estimateInput }) {
      const format=detectWireFormat(request);
      const decode={anthropic:anthropicToCore,openai:openaiToCore,responses:responsesToCore,google:googleToCore}[format];
      if(!decode)throw new Error('Unsupported native Bili wire format');
      const decoded=decode(structuredClone(request));
      const inputTokens = estimateInput && format === 'responses'
        ? estimateCoreMessages(decoded.msgs)
          + countSystemAndToolsTokens(decoded.systemParts.join('\n'), request.tools ?? [])
          + countLoadedToolTokens(request)
        : undefined;
      return {received:true,format,messageCount:decoded.msgs.length,nativeParser:'acp-kernel/wire',applied:false,inputTokens};
    },
    async prepare({ sessionId, request, transport }) {
      const parsed = structuredClone(request);
      const model = parsed.model;
      const settings = resolveCompress(engine.opts.routes, undefined, model, engine.opts.compress);
      const config = resolveRequestConfig(engine.config, engine.opts.routes, undefined, model, undefined, engine.opts.compress, engine.opts.namedProviders);
      const surface = resolveCompressSurfaceDetailed(settings);
      const session = await getSessionAsync(sessionId, { protocol: 'anthropic', label: 'Cindy authorized companion' });
      session.metadata.pluginAgent = 'cindy';
      recordPluginSession(sessionId, sessionId);
      const metadata = preparePluginWireMetadata(Buffer.from(JSON.stringify(request)), request);
      const view = await withSessionLock(session, async () => {
        storeEffectiveConfig(session, config);
        const result = await prepareAnthropic(parsed, { headers: { 'x-bili-plugin': 'cindy' } }, engine.opts, engine.core, config,
          resolveCompressPrompts(settings), surface.surface, engine.log, session, true, 'https://upstream.invalid', settings.reasoning, settings.visibilityMarkers ?? true);
        rememberPluginMessages(session.id, result.processedMessages, result.originalMessages, result.nudge, metadata);
        markDirty(session);
        const outgoing = JSON.parse(result.body);
        let context;
        const estimate = session.stats.lastLocalTextEstimate;
        if (transport && result.parsedBody && Number.isFinite(estimate)) {
          // Keep Bili's post-fold estimate, including its image reserve. The
          // adapter swaps the injected tool definition and appends a system note.
          const system = extractSystem(outgoing.system);
          const before = countSystemAndToolsTokens(system, outgoing.tools);
          const after = countSystemAndToolsTokens(system + '\n\n' + transport.note, transport.tools);
          context = {
            windowTokens: Math.max(0, estimate - before + after),
            windowLimit: config.modelContextLimit,
            compressedTokens: session.state.stats.tokensCompressed,
          };
        }
        return { request: outgoing, ranges: result.nudge?.compressibleRanges ?? [],
          blocks: session.state.blocks.filter(block => block.active).length, context };
      });
      active.add(sessionId);
      return view;
    },
    async rpc(method, params = {}, trustedSessionId) {
      if (method === 'tools/list') {
        const res = capture();
        handlePluginManifest(res, globalConfig, resolveCompressSurfaceDetailed(globalSettings).surface.tools);
        return { tools: res.value.tools.anthropic.map(({ name, description, input_schema }) => ({ name, description, inputSchema: input_schema })) };
      }
      if (method !== 'tools/call') throw new Error('Unknown MCP method');
      if (!active.has(trustedSessionId)) throw new Error('No authorized prepared session');
      const res = capture();
      await handlePluginTool(JSON.stringify({ conversationId: trustedSessionId, nativeCaller: true, tool: params.name, args: params.arguments ?? {} }), res,
        { core: engine.core, config: globalConfig, log: engine.log, inlineLane: true });
      return { content: [{ type: 'text', text: JSON.stringify(res.value) }], isError: res.statusCode >= 400 || res.value.ok === false };
    },
    flush: flushAllSessions,
  };
}
