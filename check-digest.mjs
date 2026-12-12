/**
 * Self-check for the cross-restart digest cache: digest.js on its own, then the Host
 * fold in impl.js against a stub context, then (with --corpus) the real ~/.dsh/sessions
 * tree, where the point of the cache is measurable.
 *
 *   node check-digest.mjs            unit + synthetic harness
 *   node check-digest.mjs --corpus   also the real corpus: cold scan vs cached replay
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { DIGEST_VERSION, digestPath, fingerprints, loadDigest, reusable, saveDigest } from './digest.js';

const failures = [];
function check(name, condition, detail) {
  if (condition === true) return;
  failures.push(name + (detail === void 0 ? '' : ' — ' + detail));
  console.log('FAIL ' + name + (detail === void 0 ? '' : ' — ' + detail));
}
function equal(name, left, right) {
  const show = (value) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return text.length > 200 ? text.slice(0, 200) + '…' : text;
  };
  check(name, left === right, show(left) + ' !== ' + show(right));
}
const temps = [];
function tempHome(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}
function logFile(home, id, project, bytes) {
  const dir = join(home, 'sessions', project, id);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'session.v4.jsonl.zstd');
  writeFileSync(file, Buffer.alloc(bytes, 'x'));
  return file;
}

/* ------------------------------------------------------------------ */
/* Part A: digest.js                                                   */
/* ------------------------------------------------------------------ */
console.log('Part A: digest module');
{
  const home = tempHome('dsh-digest-a-');
  const entries = new Map([
    ['session-a', { size: 10, mtimeMs: 20, live: false, rows: [[1700000000000, 'Qwen', 1, 2, 3, 0, 6]] }],
    ['session-b', { size: null, mtimeMs: null, live: true, rows: [] }],
  ]);
  saveDigest(home, entries);
  const loaded = loadDigest(home);
  equal('round trip keeps both entries', loaded.size, 2);
  equal('round trip keeps rows', JSON.stringify(loaded.get('session-a').rows), JSON.stringify(entries.get('session-a').rows));
  equal('round trip keeps the live flag', loaded.get('session-b').live, true);
  equal('round trip keeps a fingerprint-less entry', loaded.get('session-b').size, null);

  const file = digestPath(home);
  writeFileSync(file, JSON.stringify({ v: DIGEST_VERSION + 1, sessions: { x: { size: 1, mtimeMs: 1, rows: [] } } }));
  equal('version mismatch discards the file', loadDigest(home).size, 0);
  writeFileSync(file, '{ not json');
  equal('corrupt json discards the file', loadDigest(home).size, 0);
  rmSync(file);
  equal('absent file is an empty digest', loadDigest(home).size, 0);
  writeFileSync(file, JSON.stringify({
    v: DIGEST_VERSION,
    sessions: {
      good: { size: 5, mtimeMs: 6, rows: [[1, 'm', 1, 1, 0, 0, 2]] },
      'bad-row': { size: 5, mtimeMs: 6, rows: [[1, 'm', 1]] },
      'bad-numbers': { size: 5, mtimeMs: 6, rows: [[1, 'm', 'x', 1, 0, 0, 2]] },
      'bad-fingerprint': { size: 5, mtimeMs: null, rows: [] },
      'bad-rows': { size: 5, mtimeMs: 6, rows: 'nope' },
    },
  }));
  const partial = loadDigest(home);
  equal('a malformed entry is dropped, the rest survive', partial.size, 1);
  check('the surviving entry is the good one', partial.has('good'));

  const row = [[1, 'm', 1, 1, 0, 0, 2]];
  const entry = { size: 7, mtimeMs: 8, live: false, rows: row };
  equal('no entry is not reusable', reusable(void 0, false, { size: 7, mtimeMs: 8 }), false);
  equal('an entry folded while live is not reusable', reusable({ ...entry, live: true }, false, { size: 7, mtimeMs: 8 }), false);
  equal('a live session is not reusable', reusable(entry, true, { size: 7, mtimeMs: 8 }), false);
  equal('exact size + mtime is reusable', reusable(entry, false, { size: 7, mtimeMs: 8 }), true);
  equal('a grown log is not reusable', reusable(entry, false, { size: 9, mtimeMs: 8 }), false);
  equal('a rewritten log is not reusable', reusable(entry, false, { size: 7, mtimeMs: 9 }), false);
  equal('an unknown session in a working walk is not reusable', reusable(entry, false, void 0), false);
  equal('a failed walk replays nothing', reusable(entry, false, null), false);
  equal('a failed walk replays nothing even without a fingerprint', reusable({ ...entry, size: null, mtimeMs: null }, false, null), false);

  const fpHome = tempHome('dsh-digest-fp-');
  logFile(fpHome, 'session-x', '--proj--', 12);
  logFile(fpHome, 'session-y', '--proj--', 3);
  mkdirSync(join(fpHome, 'sessions', '--proj--', 'session-empty'), { recursive: true });
  const fps = fingerprints(fpHome);
  equal('fingerprints finds both logs', fps.size, 2);
  equal('fingerprints reports the log size', fps.get('session-x').size, 12);
  check('fingerprints reports an mtime', typeof fps.get('session-y').mtimeMs === 'number');
  equal('a session directory without a log is skipped', fps.has('session-empty'), false);
}

/* ------------------------------------------------------------------ */
/* Part B: the Host fold against a stub context                        */
/* ------------------------------------------------------------------ */
console.log('Part B: Host fold with a stub sessionQuery');
let queryCounter = 0;
const usage = (time, model, input, output, cache) => ({
  type: 'assistant/message',
  time,
  data: { usage: { inputTokens: input, outputTokens: output, cacheReadTokens: cache }, message: { source: { model } } },
});
function fakeSession(id, events, bytes) {
  return {
    id,
    createdAt: Date.now(),
    events,
    snapshot: () => ({ events, inheritedEventCount: 0 }),
    bytes,
  };
}
const now = Date.now();
const seeded = fakeSession('session-seeded', [
  usage(now, 'Qwen', 100, 10, 0),
  { type: 'session/end-seed', data: { inherited: true } },
  usage(now, 'Qwen', 200, 20, 0),
], 400);
const plain = fakeSession('session-plain', [
  usage(now, 'DeepSeek', 300, 30, 5),
  { type: 'assistant/message', time: now, data: {} },
  { type: 'compaction/summary', time: now, data: { model: 'GLM', usage: { inputTokens: 7, outputTokens: 3 } } },
], 300);
const quiet = fakeSession('session-quiet', [{ type: 'session/header' }], 120);

async function runHost({ home, sessions, live = new Set() }) {
  const routes = [];
  const handlers = new Map();
  const reads = [];
  const ctx = {
    sessionQuery: {
      listSessions: async () => sessions.map((session) => ({
        header: { id: session.id, createdAt: session.createdAt },
        live: live.has(session.id),
        persisted: true,
      })),
      readSession: async (id) => {
        reads.push(id);
        const session = sessions.find((candidate) => candidate.id === id);
        if (session === void 0) throw new Error('unknown session ' + id);
        return session.snapshot();
      },
    },
    connection: { fetch: { register: (route) => routes.push(route) } },
    logger: { warn: () => {} },
    on: (name, fn) => {
      const list = handlers.get(name) ?? [];
      list.push(fn);
      handlers.set(name, list);
    },
  };
  queryCounter += 1;
  const mod = await import('./impl.js?v=' + String(queryCounter));
  mod.apply(ctx);
  const route = routes.find((candidate) => candidate.path.endsWith('/summary'));
  if (route === void 0) throw new Error('summary route was not registered');
  const body = async () => {
    const response = await route.fetch();
    const parsed = await response.json();
    if (parsed.ok !== true) throw new Error(JSON.stringify(parsed.error));
    return parsed.value;
  };
  const settle = async () => {
    let polls = 1;
    let payload = await body();
    while (payload.scanning === true && polls < 5000) {
      polls += 1;
      payload = await body();
    }
    return { payload, polls };
  };
  const dispose = () => {
    for (const fn of handlers.get('dispose') ?? []) fn();
  };
  const emit = (session, event) => {
    for (const fn of handlers.get('session/event') ?? []) fn(session, event);
  };
  return { body, settle, dispose, reads, emit, };
}
function stable(payload) {
  const copy = JSON.parse(JSON.stringify(payload));
  for (const key of ['updatedAt', 'restored', 'queued', 'scanning', 'problem']) {
    delete copy[key];
    if (copy.cost !== void 0) delete copy.cost[key];
  }
  return copy;
}
{
  const home = tempHome('dsh-digest-b-');
  const sessions = [seeded, plain, quiet];
  for (const session of sessions) logFile(home, session.id, '--proj--', session.bytes);

  process.env.DSH_HOME = home;
  const cold = await runHost({ home, sessions });
  const coldSettled = await cold.settle();
  cold.dispose();
  equal('cold run decodes every session', cold.reads.length, 3);
  equal('cold run replays nothing', coldSettled.payload.restored, 0);
  // The log opens with one inherited event, so only the second Qwen call is this session's own.
  equal('the fork-inherited prefix is not counted', coldSettled.payload.allTime.input, 200 + 300 + 7);
  equal('a session without usage still counts as scanned', coldSettled.payload.sessions, 2);
  check('the cold run wrote a digest', loadDigest(home).size === 3, String(loadDigest(home).size));

  const warm = await runHost({ home, sessions });
  const warmSettled = await warm.settle();
  warm.dispose();
  equal('warm run decodes nothing', warm.reads.length, 0);
  equal('warm run replays every session', warmSettled.payload.restored, 3);
  equal('warm run reproduces the cold payload', JSON.stringify(stable(warmSettled.payload)), JSON.stringify(stable(coldSettled.payload)));
  check('warm run settles in one poll', warmSettled.polls === 1, String(warmSettled.polls));

  // A log that grew while the Host was down is decoded again, and only that one.
  const beforeDigest = loadDigest(home);
  const grown = fakeSession('session-plain', [...plain.events, usage(now, 'DeepSeek', 11, 1, 0)], plain.bytes + 220);
  const grownFile = logFile(home, grown.id, '--proj--', grown.bytes);
  const stamp = statSync(grownFile);
  check('the grown log has a new fingerprint', stamp.size !== beforeDigest.get('session-plain').size);
  const after = await runHost({ home, sessions: [seeded, grown, quiet] });
  const afterSettled = await after.settle();
  after.dispose();
  equal('only the grown log is decoded', JSON.stringify(after.reads), JSON.stringify(['session-plain']));
  equal('the other two are replayed', afterSettled.payload.restored, 2);
  equal('the grown usage is folded', afterSettled.payload.allTime.input, 200 + 300 + 7 + 11);

  // A live session is decoded even when its cached rows are current, and stays
  // untrusted for the next start.
  const liveRun = await runHost({ home, sessions: [seeded, grown, quiet], live: new Set(['session-seeded']) });
  const liveSettled = await liveRun.settle();
  liveRun.dispose();
  equal('a live session is decoded', JSON.stringify(liveRun.reads), JSON.stringify(['session-seeded']));
  equal('its neighbours are replayed', liveSettled.payload.restored, 2);
  equal('its entry is stored untrusted', loadDigest(home).get('session-seeded').live, true);
  const afterLive = await runHost({ home, sessions: [seeded, grown, quiet] });
  await afterLive.settle();
  afterLive.dispose();
  equal('an untrusted entry is decoded again', JSON.stringify(afterLive.reads), JSON.stringify(['session-seeded']));
  check('and its entry is trusted again once folded cold', loadDigest(home).get('session-seeded').live === false);

  // A live event folds on top of the restored rows and marks that session untrusted,
  // so the next start re-reads it instead of replaying the rows the feed outgrew.
  const liveFeed = await runHost({ home, sessions: [seeded, grown, quiet] });
  const feedSettled = await liveFeed.settle();
  const beforeFeed = feedSettled.payload.allTime.input;
  liveFeed.emit({ id: 'session-quiet' }, usage(now, 'Qwen', 41, 4, 0));
  const afterFeed = (await liveFeed.body()).allTime.input;
  equal('a live event folds on top of the restored rows', afterFeed - beforeFeed, 41);
  liveFeed.dispose();
  equal('the session with a live event is stored untrusted', loadDigest(home).get('session-quiet').live, true);

  // One deployment, one row: the gateway spelling folds into the canonical name the panel and
  // the ledger use, and the merged row keeps the tokens it brought.
  const mergeFeed = await runHost({ home, sessions: [seeded, grown, quiet] });
  await mergeFeed.settle();
  mergeFeed.emit({ id: 'session-quiet' }, usage(now, 'csu-qwen3.8-27b-q8', 500, 50, 0));
  const mergeBody = await mergeFeed.body();
  mergeFeed.dispose();
  const mergeRows = mergeBody.allTimeByModel.map((row) => row.model).sort();
  equal('the gateway alias folds into one row', JSON.stringify(mergeRows), JSON.stringify(['DeepSeek', 'GLM', 'Qwen', 'Qwen3.8-27B']));
  equal('the merged row keeps the tokens', mergeBody.allTimeByModel.find((row) => row.model === 'Qwen3.8-27B').input, 500);
  const afterFeedRun = await runHost({ home, sessions: [seeded, grown, quiet] });
  await afterFeedRun.settle();
  afterFeedRun.dispose();
  equal('it is decoded again next start', JSON.stringify(afterFeedRun.reads), JSON.stringify(['session-quiet']));
}

/* ------------------------------------------------------------------ */
/* Part C: the real corpus (--corpus)                                  */
/* ------------------------------------------------------------------ */
const ZSTD_MAGIC = 0xFD2FB528;
/** Structural frame ranges of a concatenated Zstandard log, no decompression. */
function scanFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4 || buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break;
    offset += 4;
    if (offset === buffer.length) break;
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 0x20) !== 0;
    const checksum = (descriptor & 0x04) !== 0;
    const dictionaryFlag = descriptor & 0x03;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    const remaining = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buffer.length - offset < remaining) break;
    offset += remaining;
    let complete = true;
    for (;;) {
      if (buffer.length - offset < 3) { complete = false; break; }
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 0x03;
      const blockSize = blockHeader >>> 3;
      const payload = blockType === 0x01 ? 1 : blockSize;
      if (buffer.length - offset < payload) { complete = false; break; }
      offset += payload;
      if (lastBlock) break;
    }
    if (complete === false) break;
    if (checksum) {
      if (buffer.length - offset < 4) break;
      offset += 4;
    }
    frames.push([start, offset]);
  }
  return frames;
}
function corpusSessions(root) {
  const sessionsRoot = join(root, 'sessions');
  const sessions = [];
  for (const project of readdirSync(sessionsRoot, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    for (const session of readdirSync(join(sessionsRoot, project.name), { withFileTypes: true })) {
      if (!session.isDirectory()) continue;
      const dir = join(sessionsRoot, project.name, session.name);
      const log = readdirSync(dir).find((name) => /^session(?:\.v[0-9]+)?\.jsonl(?:\.zstd)?$/.test(name));
      if (log === void 0) continue;
      const file = join(dir, log);
      const stamp = statSync(file);
      sessions.push({
        id: session.name,
        createdAt: stamp.mtimeMs,
        bytes: stamp.size,
        file,
        snapshot: () => {
          const buffer = readFileSync(file);
          let text = '';
          for (const [start, end] of scanFrames(buffer)) text += zstdDecompressSync(buffer.subarray(start, end)).toString('utf8');
          const events = [];
          for (const line of text.split('\n')) if (line !== '') events.push(JSON.parse(line));
          let cut = 0;
          for (let index = 0; index < events.length; index += 1) {
            if (events[index]?.type === 'session/end-seed' && events[index]?.data?.inherited === true) { cut = index + 1; break; }
          }
          return { events, inheritedEventCount: cut };
        },
      });
    }
  }
  return sessions;
}
if (process.argv.includes('--corpus')) {
  console.log('Part C: real corpus');
  const realRoot = process.env.DSH_REAL_HOME || join(homedir(), '.dsh');
  const home = tempHome('dsh-digest-c-');
  symlinkSync(join(realRoot, 'sessions'), join(home, 'sessions'), 'junction');
  process.env.DSH_HOME = home;
  const sessions = corpusSessions(home);
  const bytes = sessions.reduce((sum, session) => sum + session.bytes, 0);
  console.log('corpus: ' + String(sessions.length) + ' logs, ' + (bytes / 1048576).toFixed(1) + ' MiB');
  // Everything older than today is frozen on disk, so the cached replay has to reproduce
  // it exactly; today's buckets can still move because this very process is writing to
  // one of those logs while the check runs.
  const frozenHistory = (payload) => {
    const today = payload.days[payload.days.length - 1].key;
    return { days: payload.days.slice(0, -1), allTimeDays: payload.allTimeDays.filter((row) => row.key !== today) };
  };
  const before = new Map(sessions.map((session) => {
    const stamp = statSync(session.file);
    return [session.id, { size: stamp.size, mtimeMs: stamp.mtimeMs }];
  }));
  const coldStart = Date.now();
  const cold = await runHost({ home, sessions });
  const coldSettled = await cold.settle();
  const coldMs = Date.now() - coldStart;
  cold.dispose();
  const warmStart = Date.now();
  const warm = await runHost({ home, sessions });
  const warmSettled = await warm.settle();
  const warmMs = Date.now() - warmStart;
  warm.dispose();
  console.log(JSON.stringify({
    cold: { ms: coldMs, decodes: cold.reads.length, polls: coldSettled.polls, restored: coldSettled.payload.restored },
    warm: { ms: warmMs, decodes: warm.reads.length, polls: warmSettled.polls, restored: warmSettled.payload.restored },
    digestMiB: +(statSync(digestPath(home)).size / 1048576).toFixed(2),
    allTime: coldSettled.payload.allTime,
    sessionsFolded: coldSettled.payload.sessions,
  }, null, 1));
  // Sampled after the warm run: a log may be appended to at any moment during the check
  // (this very session is), and what matters is that nothing *else* was decoded.
  const changed = new Set(sessions.filter((session) => {
    const stamp = statSync(session.file);
    const was = before.get(session.id);
    return stamp.size !== was.size || stamp.mtimeMs !== was.mtimeMs;
  }).map((session) => session.id));
  const unexpected = warm.reads.filter((id) => !changed.has(id));
  equal('a warm run decodes nothing beyond logs written during the check', unexpected.length, 0);
  equal('warm run replays the rest', warmSettled.payload.restored, sessions.length - warm.reads.length);
  equal('warm run reproduces every frozen day', JSON.stringify(frozenHistory(warmSettled.payload)), JSON.stringify(frozenHistory(coldSettled.payload)));
  check('warm run is much faster than cold', warmMs * 5 < coldMs, String(warmMs) + 'ms vs ' + String(coldMs) + 'ms');
  console.log('logs written while the check ran: ' + String(changed.size));
}

for (const dir of temps) {
  try {
    // Part C points <home>/sessions at the real corpus with a junction: unlink the link
    // first so no recursive cleanup can ever walk into 591 MiB of the user's logs.
    rmSync(join(dir, 'sessions'), { force: true });
  } catch {
    // A real directory here (Parts A and B) is what the recursive removal below is for.
  }
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // A temp tree left behind is the test's problem, not the product's.
  }
}
console.log(failures.length === 0 ? 'check-digest: OK' : 'check-digest: ' + String(failures.length) + ' FAILURE(S)');
process.exit(failures.length === 0 ? 0 : 1);
