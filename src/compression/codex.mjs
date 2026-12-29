import { digest } from './tokens.mjs';
import { isInjected } from './wire/shared.mjs';

// Codex can reorder its environment and tool catalog around a checkpoint.
// Its retained user messages, unlike those wrappers, must still be in order.
const retained = item => item?.role === 'user' && (!item.type || item.type === 'message') &&
  !(typeof item.content === 'string' ? isInjected(item.content) : Array.isArray(item.content) &&
    item.content.length && item.content.every(part => typeof part?.text === 'string' && isInjected(part.text)));

export function checkpoint(items) {
  return items.findLastIndex(item => item?.type === 'compaction' && !item.role &&
    typeof item.encrypted_content === 'string' && item.encrypted_content.trim());
}

// A cache key is only a veto, never evidence of shared history on its own.
export const cacheIdentity = request => request.prompt_cache_key ? digest(JSON.stringify(request.prompt_cache_key)) : undefined;

function identity(users) {
  const ids = users.map(item => item.id);
  const identified = ids.every(id => typeof id === 'string' && /^msg_[a-zA-Z0-9_-]{8,}$/.test(id)) && new Set(ids).size === ids.length;
  return { count: users.length, text: digest(JSON.stringify(users.map(item => item.content))),
    ids: identified ? digest(JSON.stringify(ids)) : undefined };
}

// A history may be linked for readback only. Never adopt its messages, offer,
// cadence or folds for rendering. The links live in the confirmed offer so a
// cancelled prepare doesn't unlock a single old block.
export function codexHistory({ store, scope, session, items, boundary, cache, route, selection, policy }) {
  const users = items.filter(retained);
  const meta = { ...identity(users), selection, cache,
    checkpoint: boundary >= 0 ? digest(items[boundary].encrypted_content) : undefined };
  const matches = row => row?.route === route && row.policy === policy.version &&
    row.offer.codex?.selection === selection && row.offer.codex.cache === meta.cache;
  if (session) {
    // Preserve the number space even if a route or engine change revokes access.
    meta.offset = session.offer.codex?.offset;
    if (matches(session)) meta.archives = session.offer.codex.archives;
    return meta;
  }
  if (boundary < 0) return meta;

  const [parent, ...others] = store.codexHistory(scope);
  if (!matches(parent)) return meta;
  const old = parent.offer.codex;
  const kept = items.slice(0, boundary).filter(retained);
  if (!old.count || kept.length < old.count || old.checkpoint === meta.checkpoint) return meta;
  const prefix = identity(kept.slice(0, old.count));
  if (prefix.text !== old.text || (old.ids && prefix.ids && old.ids !== prefix.ids)) return meta;
  // Two siblings can share a task, user prompts and even inherited item IDs.
  // Do not choose between them by recency. A replay of a known checkpoint
  // with an edited prefix is not a new server transition either.
  if (others.some(row => {
    const prior = row.offer.codex;
    return prior && (prior.checkpoint === meta.checkpoint || (prior.text === old.text &&
      (!prior.ids || !old.ids || prior.ids === old.ids) && !old.archives?.some(a => a.binding === row.binding)));
  })) return meta;

  const usersOnly = !old.ids || !prefix.ids || old.count < 2 || old.count !== kept.length;
  const links = parent.nextBlock > 1 ? [{ binding: parent.binding, revision: parent.revision }] : [];
  links.push(...old.archives ?? []);
  meta.archives = links.slice(0, 3).map(link => usersOnly ? { ...link, usersOnly: true } : link);
  // nextBlock is a one-based local ordinal in the v1 database. Keep it so
  // older readers can still verify the block count on opening the database.
  meta.offset = (old.offset ?? 0) + parent.nextBlock - 1;
  return meta;
}
