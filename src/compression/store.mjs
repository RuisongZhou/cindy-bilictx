import fs from 'node:fs';
import path from 'node:path';
import { digest } from './tokens.mjs';
import { fromRanges } from './project.mjs';

export const stateSchema = 1;
// Subagents and edits add histories to a chat. Only ones that are both old and
// long unused are cleared, so a paused main conversation keeps its folds.
const keptGenerations = 4, unusedFor = 7 * 24 * 3600 * 1000;
export const fault = (code, cause) => Object.assign(Error(code, { cause }), { code });

const schema = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE sessions (
  binding TEXT PRIMARY KEY, scope TEXT NOT NULL, generation TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'live',
  revision INTEGER NOT NULL, units INTEGER NOT NULL, digest TEXT NOT NULL, nextBlock INTEGER NOT NULL,
  confirmed TEXT NOT NULL, format TEXT NOT NULL, policy TEXT NOT NULL, route TEXT NOT NULL,
  cadence TEXT NOT NULL, offer TEXT NOT NULL, last TEXT NOT NULL, usage TEXT, economics TEXT, context TEXT NOT NULL,
  requests INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT, model TEXT, created INTEGER NOT NULL, seen INTEGER NOT NULL
) STRICT;
CREATE INDEX sessionsByScope ON sessions (scope, seen);
CREATE INDEX sessionsByConfirmation ON sessions (confirmed);
CREATE TABLE messages (
  binding TEXT NOT NULL, seq INTEGER NOT NULL, item INTEGER NOT NULL, part TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
  name TEXT, callId TEXT, print TEXT NOT NULL, tokens INTEGER NOT NULL, PRIMARY KEY (binding, seq)
) STRICT, WITHOUT ROWID;
CREATE TABLE originals (
  binding TEXT NOT NULL, seq INTEGER NOT NULL, text TEXT NOT NULL, raw TEXT, digest TEXT NOT NULL, PRIMARY KEY (binding, seq)
) STRICT;
CREATE TABLE blocks (
  binding TEXT NOT NULL, id INTEGER NOT NULL, tier INTEGER NOT NULL, topic TEXT NOT NULL, summary TEXT NOT NULL,
  direct TEXT NOT NULL, covered TEXT NOT NULL, children TEXT NOT NULL, active INTEGER NOT NULL, messages INTEGER NOT NULL,
  originalTokens INTEGER NOT NULL, summaryTokens INTEGER NOT NULL, carrierTokens INTEGER NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (binding, id)
) STRICT;
CREATE TABLE commits (
  binding TEXT NOT NULL, key TEXT NOT NULL, confirmation TEXT NOT NULL UNIQUE, base INTEGER NOT NULL, revision INTEGER NOT NULL,
  status TEXT NOT NULL, created INTEGER NOT NULL, saved INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (binding, key)
) STRICT;
CREATE TABLE receipts (
  binding TEXT NOT NULL, receipt TEXT NOT NULL, input INTEGER NOT NULL, cached INTEGER NOT NULL, created INTEGER NOT NULL,
  output INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (binding, receipt)
) STRICT;
PRAGMA user_version = ${stateSchema};`;

const jsonFields = ['cadence', 'offer', 'last', 'usage', 'economics', 'context'];
const sessionFields = ['binding', 'scope', 'generation', 'revision', 'units', 'digest', 'nextBlock', 'confirmed', 'format', 'policy', 'route',
  'cadence', 'offer', 'last', 'usage', 'economics', 'context', 'requests', 'kind', 'label', 'model', 'created', 'seen'];
const blockFields = ['id', 'tier', 'topic', 'summary', 'direct', 'covered', 'children', 'active', 'messages', 'originalTokens', 'summaryTokens', 'carrierTokens', 'at'];
const parseBlock = row => ({ ...row, direct: JSON.parse(row.direct), covered: JSON.parse(row.covered), children: JSON.parse(row.children), active: row.active === 1 });
const placeholders = fields => fields.map(field => ':' + field).join(', ');

// One private database per account. It holds what is needed to repeat a fold,
// restore its original text and time the next reminder, and nothing about how
// requests travel. `onStep` lets tests interrupt a transaction.
export function openStore({ DatabaseSync, file, lineage, check = false, onStep = () => {} }) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  let db;
  const statements = new Map();
  const sql = text => {
    if (!statements.has(text)) statements.set(text, db.prepare(text));
    return statements.get(text);
  };
  // SQLite reports damage and a full disk on whichever statement meets it.
  const guard = run => {
    try { return run(); } catch (error) {
      if (!String(error?.code).startsWith('ERR_SQLITE') && !(error instanceof SyntaxError)) throw error;
      const result = error?.errcode & 0xff;
      throw fault([11, 26].includes(result) || error instanceof SyntaxError ? 'integrity' : [5, 6].includes(result) ? 'busy' : 'storage', error);
    }
  };
  const transaction = run => guard(() => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* SQLite has already rolled back. */ }
      throw error;
    }
  });

  guard(() => {
    db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout = 150; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version === 0) {
      transaction(() => {
        db.exec(schema);
        const add = db.prepare('INSERT INTO meta VALUES (?, ?)');
        add.run('engine', 'local');
        add.run('lineage', lineage);
      });
      if (file !== ':memory:') fs.chmodSync(file, 0o600);
    } else if (version !== stateSchema) throw fault('integrity');
    const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map(row => [row.key, row.value]));
    // Another account's data is never adopted, whatever path it was found at.
    if (meta.engine !== 'local' || meta.lineage !== lineage) throw fault('integrity');
    if (check && db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok') throw fault('integrity');
  });

  const cache = new Map();
  const remember = (binding, value) => {
    cache.delete(binding);
    cache.set(binding, value);
    if (cache.size > 16) cache.delete(cache.keys().next().value);
  };
  const readBlocks = binding => sql(`SELECT ${blockFields.join(', ')} FROM blocks WHERE binding = ? ORDER BY id`).all(binding).map(parseBlock);
  const row = binding => sql("SELECT * FROM sessions WHERE binding = ? AND state = 'live'").get(binding);
  function markDamaged(binding) {
    cache.delete(binding);
    try { sql("UPDATE sessions SET state = 'damaged' WHERE binding = ?").run(binding); } catch { /* The fault below is reported either way. */ }
  }

  // Everything a request needs, checked once per process for completeness.
  function hydrate(record) {
    const session = { ...record };
    for (const field of jsonFields) session[field] = record[field] === null ? undefined : JSON.parse(record[field]);
    let details = cache.get(record.binding);
    if (details?.revision !== record.revision) {
      const blocks = readBlocks(record.binding);
      const known = sql('SELECT print, tokens FROM messages WHERE binding = ? ORDER BY seq').all(record.binding).map(entry => ({ ...entry }));
      const damaged = () => {
        markDamaged(record.binding);
        throw fault('integrity');
      };
      const offset = session.offer.codex?.offset ?? 0;
      if (known.length !== record.units || blocks.length + 1 !== record.nextBlock ||
          !Number.isSafeInteger(offset) || offset < 0 || blocks.some((block, i) => block.id !== offset + i + 1)) damaged();
      // Bound the intervals before expansion. Live blocks must partition the
      // originals exactly, including after a tier merge. Check content before
      // reusing a fold, not only when the user tries to restore it.
      const covered = new Set();
      for (const block of blocks) {
        if (!block.summary || !Array.isArray(block.covered) || !block.covered.length) damaged();
        let previous = 0, length = 0;
        for (const range of block.covered) {
          if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger) ||
              range[0] <= previous || range[0] > range[1] || range[1] > known.length) damaged();
          previous = range[1];
          length += range[1] - range[0] + 1;
        }
        if (length !== block.messages) damaged();
        if (block.active) for (const seq of fromRanges(block.covered)) {
          if (covered.has(seq)) damaged();
          covered.add(seq);
        }
      }
      const originals = sql('SELECT seq, text, raw, digest FROM originals WHERE binding = ?').all(record.binding);
      if (originals.length !== covered.size || originals.some(entry => !covered.has(entry.seq) ||
          digest(entry.text + (entry.raw ?? '')) !== entry.digest)) damaged();
      details = { revision: record.revision, blocks, known };
    }
    remember(record.binding, details);
    return { ...session, blocks: details.blocks, known: details.known };
  }

  return {
    // The longest stored history that is a complete prefix of this request.
    find(scope, digests, accepts) {
      return guard(() => {
        const match = sql("SELECT * FROM sessions WHERE scope = ? AND state = 'live' ORDER BY units DESC, seen DESC").all(scope)
          .find(record => digests[record.units] === record.digest && (!accepts || accepts(JSON.parse(record.offer))));
        return match && hydrate(match);
      });
    },
    // Only the latest confirmed generation can authorize retrieval.
    current(scope) {
      return guard(() => {
        const latest = sql('SELECT * FROM sessions WHERE scope = ? ORDER BY seen DESC, rowid DESC LIMIT 1').get(scope);
        return latest?.state === 'live' ? hydrate(latest) : undefined;
      });
    },
    // On a Codex checkpoint inspect only metadata, never try old folds against
    // the new history. Never skip over a damaged or cleared latest generation.
    codexHistory(scope) {
      return guard(() => sql(`SELECT binding, state, revision, route, policy, nextBlock, offer FROM sessions
        WHERE scope = ? ORDER BY seen DESC, rowid DESC`).all(scope).map(row => ({ ...row,
        offer: row.state === 'live' ? JSON.parse(row.offer) : {} })));
    },
    archive(current, link) {
      return guard(() => {
        const source = row(link.binding);
        if (!source || source.scope !== current.scope || source.binding === current.binding || source.revision !== link.revision ||
            source.route !== current.route || source.policy !== current.policy || source.format !== 'responses') return;
        const meta = JSON.parse(source.offer).codex;
        if (!meta || meta.selection !== current.offer.codex.selection || meta.cache !== current.offer.codex.cache) return;
        return { ...hydrate(source), archived: true, usersOnly: link.usersOnly };
      });
    },
    submission: (binding, key) => guard(() => sql('SELECT status, created FROM commits WHERE binding = ? AND key = ?').get(binding, key)),
    confirmation(key) {
      return guard(() => {
        const session = sql("SELECT scope, binding, revision FROM sessions WHERE confirmed = ? AND state = 'live'").get(key);
        const commit = sql("SELECT scope, binding, c.revision, c.status, c.created FROM commits c JOIN sessions USING(binding) WHERE confirmation = ? AND state = 'live'").get(key);
        return commit ?? (session && { ...session, status: undefined, created: 0 });
      });
    },

    // Publishes one confirmed request: original text, blocks and the new prefix
    // become visible together or not at all.
    publish(draft) {
      transaction(() => {
        const { binding, session, created, consumed, originals, messages, submission } = draft;
        if ((row(binding)?.revision ?? 0) !== draft.base) throw fault('stale');
        // Only unarchived tail fingerprints can leave the confirmed view.
        // Never remove a message with a stored original or trim on prepare.
        if (draft.rewind) {
          if (created.length || messages.length || sql('SELECT 1 FROM originals WHERE binding = ? AND seq > ?').get(binding,session.units)) throw fault('stale');
          sql('DELETE FROM messages WHERE binding = ? AND seq > ?').run(binding,session.units);
        }
        const addMessage = sql('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        for (const entry of messages) addMessage.run(binding, entry.seq, entry.item, String(entry.part), entry.role, entry.kind, entry.name ?? null, entry.callId ?? null, entry.print, entry.tokens);
        const addOriginal = sql('INSERT INTO originals VALUES (?, ?, ?, ?, ?)');
        for (const { seq, text, raw } of originals) addOriginal.run(binding, seq, text, raw ?? null, digest(text + (raw ?? '')));
        onStep('originals');
        const retire = sql('UPDATE blocks SET active = 0 WHERE binding = ? AND id = ? AND active = 1');
        for (const id of consumed) if (retire.run(binding, id).changes !== 1) throw fault('integrity');
        const addBlock = sql(`INSERT INTO blocks (binding, ${blockFields.join(', ')}) VALUES (:binding, ${placeholders(blockFields)})`);
        for (const block of created) addBlock.run({ binding, ...block, direct: JSON.stringify(block.direct), covered: JSON.stringify(block.covered),
          children: JSON.stringify(block.children), active: 1 });
        onStep('blocks');
        if (submission) sql('INSERT INTO commits VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(binding, submission.key, session.confirmed, draft.base, session.revision, submission.status, created.length, submission.saved, session.seen);
        onStep('revision');
        const values = { ...session };
        for (const field of jsonFields) values[field] = session[field] === undefined ? null : JSON.stringify(session[field]);
        for (const field of ['label', 'model']) values[field] ??= null;
        sql(`INSERT OR REPLACE INTO sessions (${sessionFields.join(', ')}) VALUES (${placeholders(sessionFields)})`)
          .run(Object.fromEntries(sessionFields.map(field => [field, values[field]])));
        if (!draft.base) for (const old of sql("SELECT binding, seen FROM sessions WHERE scope = ? AND state = 'live' ORDER BY seen DESC, rowid DESC LIMIT -1 OFFSET ?").all(session.scope, keptGenerations)) {
          if (old.seen > session.seen - unusedFor) continue;
          for (const table of ['messages', 'originals', 'blocks', 'commits', 'receipts']) sql(`DELETE FROM ${table} WHERE binding = ?`).run(old.binding);
          sql("UPDATE sessions SET state = 'cleared' WHERE binding = ?").run(old.binding);
          cache.delete(old.binding);
        }
      });
      remember(draft.binding, { revision: draft.session.revision, blocks: draft.blocks, known: draft.known });
    },

    // Notes that the notice in use was answered. The revision stays, because
    // nothing about the history or its folds has changed.
    markSubmitted({ scope, binding, revision, selection }) {
      transaction(() => {
        const record = row(binding), offer = record && JSON.parse(record.offer);
        if (record?.scope !== scope || record.revision !== revision || !offer.recovery || offer.recovery.selection !== selection) throw fault('stale');
        if (offer.recovery.submitted) return;
        offer.recovery.submitted = true;
        sql('UPDATE sessions SET offer = ? WHERE binding = ?').run(JSON.stringify(offer), binding);
      });
    },

    // Records one measured request once. `change` derives the new totals.
    settle(binding, receipt, counts, change) {
      return transaction(() => {
        const record = row(binding);
        const session = record && hydrate(record);
        const update = session && change(session);
        if (!update) return false;
        const { input, cached, created, output, at } = counts;
        if (!sql('INSERT OR IGNORE INTO receipts VALUES (?, ?, ?, ?, ?, ?, ?)').run(binding, receipt, input, cached, created, output, at).changes) return false;
        sql('UPDATE sessions SET usage = ?, economics = ? WHERE binding = ?').run(JSON.stringify(update.usage), JSON.stringify(update.economics), binding);
        return true;
      });
    },

    // Original messages in their order, each verified against its own digest.
    originals(binding, seqs) {
      return guard(() => {
        const read = sql(`SELECT o.text, o.raw, o.digest, m.seq, m.role, m.kind, m.name FROM originals o
          JOIN messages m ON m.binding = o.binding AND m.seq = o.seq WHERE o.binding = ? AND o.seq = ?`);
        return seqs.map(seq => {
          const entry = read.get(binding, seq);
          if (!entry || digest(entry.text + (entry.raw ?? '')) !== entry.digest) {
            markDamaged(binding);
            throw fault('integrity');
          }
          return entry;
        });
      });
    },

    list({ scopes, limit = 200 } = {}) {
      return guard(() => {
        const rows = scopes ? scopes.flatMap(scope => sql("SELECT * FROM sessions WHERE scope = ? AND state = 'live'").all(scope))
          : sql('SELECT * FROM sessions ORDER BY seen DESC LIMIT ?').all(limit);
        return rows.map(record => {
          const session = { ...record };
          for (const field of jsonFields) session[field] = record[field] === null ? undefined : JSON.parse(record[field]);
          return session;
        });
      });
    },
    totals: () => guard(() => ({
      sessions: sql('SELECT count(*) AS n FROM sessions').get().n, requests: sql('SELECT coalesce(sum(requests), 0) AS n FROM sessions').get().n,
      ...sql('SELECT count(*) AS folds, coalesce(sum(active), 0) AS active FROM blocks').get(),
      foldedTokens: sql('SELECT coalesce(sum(originalTokens), 0) AS n FROM blocks WHERE active = 1').get().n,
      economics: sql('SELECT economics FROM sessions WHERE economics IS NOT NULL').all().map(record => JSON.parse(record.economics)),
    })),
    close() { statements.clear(); cache.clear(); db.close(); },
  };
}
