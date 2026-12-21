/**
 * Cross-restart digest cache for the Host half's usage fold.
 *
 * Folding the corpus means zstd-decoding every session log: ~590 MiB / 315k frames /
 * 713k JSON lines on the machine this was written for, about 45s per Host start, and
 * every start paid it again. The fold itself is cheap, so this module stores the only
 * expensive part — the distilled per-event usage rows of each log — keyed by the log's
 * size and mtime. A later Host start replays the rows into the same ledgers and skips
 * the decode entirely.
 *
 * The cache is an optimization, never the ledger: any unreadable, absent, stale or
 * mismatched entry falls back to decoding that log. It is written atomically (temp +
 * rename), so a crash mid-write leaves the previous digest in place, and two Hosts
 * sharing one DSH_HOME only ever race to write equally valid copies.
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Digest layout version; a mismatch discards the whole file and rescans.
 *  v2 adds the per-session auxiliary-call counts ({ search, title }). */
export const DIGEST_VERSION = 2;

/** Refuse to parse a digest larger than this (a corrupt or foreign file, not our rows). */
const MAX_DIGEST_BYTES = 64 * 1024 * 1024;
/** Per-session row cap: a runaway log must not be able to bloat one entry. */
const MAX_ROWS_PER_SESSION = 50_000;
/** Canonical session log basename, any format generation, packed or raw. */
const LOG_FILENAME = /^session(?:\.v[0-9]+)?\.jsonl(?:\.zstd)?$/;
/** Row layout: [time, model, input, output, cacheRead, cacheWrite, total]. */
const ROW_FIELDS = 7;

/** Absolute path of the digest file for one DSH home. */
export function digestPath(root) {
  return join(root, 'dsh-token-cost', 'sessions-digest.json');
}

/** One stored usage row of one log, or null when the value is not a well-formed row. */
function rowOf(value) {
  if (!Array.isArray(value) || value.length !== ROW_FIELDS) return null;
  if (typeof value[0] !== 'number' || !Number.isFinite(value[0])) return null;
  if (typeof value[1] !== 'string') return null;
  for (let index = 2; index < ROW_FIELDS; index += 1) {
    if (typeof value[index] !== 'number' || !Number.isFinite(value[index])) return null;
  }
  return value;
}

/** One validated cache entry, or null when the stored shape is unusable. */
function auxOf(value) {
  // Absent (or null) is a valid "no auxiliary calls" state; anything else must be a
  // pair of non-negative integers or the whole entry is dropped and its log rescanned.
  if (value === undefined || value === null) return { search: 0, title: 0 };
  if (typeof value !== 'object') return null;
  const search = Number.isInteger(value.search) && value.search >= 0 ? value.search : null;
  const title = Number.isInteger(value.title) && value.title >= 0 ? value.title : null;
  if (search === null || title === null) return null;
  return { search, title };
}

function entryOf(value) {
  if (value === null || typeof value !== 'object') return null;
  const rows = Array.isArray(value.rows) ? value.rows.map(rowOf) : null;
  if (rows === null || rows.some((row) => row === null)) return null;
  if (rows.length > MAX_ROWS_PER_SESSION) return null;
  const size = typeof value.size === 'number' && Number.isFinite(value.size) ? value.size : null;
  const mtimeMs = typeof value.mtimeMs === 'number' && Number.isFinite(value.mtimeMs) ? value.mtimeMs : null;
  if ((size === null) !== (mtimeMs === null)) return null;
  const aux = auxOf(value.aux);
  if (aux === null) return null;
  return { size, mtimeMs, live: value.live === true, rows, aux };
}

/**
 * Read the digest written by an earlier Host process.
 * @param root - DSH home holding the digest.
 * @returns sessionId -> entry; empty when the file is absent, foreign or unreadable.
 */
export function loadDigest(root) {
  const file = digestPath(root);
  let text;
  try {
    if (statSync(file).size > MAX_DIGEST_BYTES) return new Map();
    text = readFileSync(file, 'utf8');
  } catch {
    return new Map();
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new Map();
  }
  const entries = new Map();
  if (parsed === null || typeof parsed !== 'object' || parsed.v !== DIGEST_VERSION) return entries;
  const sessions = parsed.sessions;
  if (sessions === null || typeof sessions !== 'object') return entries;
  for (const [id, value] of Object.entries(sessions)) {
    const entry = entryOf(value);
    if (entry !== null) entries.set(id, entry);
  }
  return entries;
}

/**
 * Replace the digest with the current entries. Atomic: readers see either the old or
 * the new file, never a partial one.
 * @param root - DSH home holding the digest.
 * @param entries - sessionId -> entry, as loaded or collected by the fold.
 * @returns the number of bytes written.
 */
export function saveDigest(root, entries) {
  const file = digestPath(root);
  const sessions = {};
  for (const [id, entry] of entries) {
    sessions[id] = { size: entry.size, mtimeMs: entry.mtimeMs, live: entry.live === true, rows: entry.rows, aux: entry.aux };
  }
  const text = JSON.stringify({ v: DIGEST_VERSION, savedAt: Date.now(), sessions });
  mkdirSync(dirname(file), { recursive: true });
  const temp = file + '.tmp-' + String(process.pid);
  try {
    writeFileSync(temp, text);
    renameSync(temp, file);
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // The temp file is best-effort cleanup; the write failure is the real news.
    }
    throw error;
  }
  return text.length;
}

/**
 * size + mtime of every session log under one DSH home, keyed by session directory
 * name (which is the session id). One walk of the corpus, no log decoding: what the
 * cache compares against to decide whether a stored row set is still current.
 * @param root - DSH home holding the sessions tree.
 * @returns sessionId -> { size, mtimeMs } for every session directory holding a log.
 */
export function fingerprints(root) {
  const found = new Map();
  const sessionsRoot = join(root, 'sessions');
  let projects;
  try {
    projects = readdirSync(sessionsRoot, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const projectPath = join(sessionsRoot, project.name);
    let sessions;
    try {
      sessions = readdirSync(projectPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      const sessionPath = join(projectPath, session.name);
      let files;
      try {
        files = readdirSync(sessionPath);
      } catch {
        continue;
      }
      let best = null;
      for (const name of files) {
        if (!LOG_FILENAME.test(name)) continue;
        try {
          const stat = statSync(join(sessionPath, name));
          if (best === null || stat.size > best.size) best = { size: stat.size, mtimeMs: stat.mtimeMs };
        } catch {
          // A log that vanished mid-walk is simply absent this pass.
        }
      }
      if (best !== null) found.set(session.name, best);
    }
  }
  return found;
}

/**
 * Whether a stored row set may be replayed instead of decoding its log again.
 * Deliberately conservative: a live session, an entry folded while its session was
 * live, or any size/mtime disagreement all decode the log.
 * @param entry - stored entry, or undefined.
 * @param live - whether the session is live now.
 * @param fingerprint - current { size, mtimeMs }; null when the walk was unavailable,
 *   undefined when the walk ran and does not know this session. Both mean "no evidence":
 *   nothing is replayed, the log is decoded.
 * @returns true when the entry's rows are known to be the log's complete usage rows.
 */
export function reusable(entry, live, fingerprint) {
  if (entry === undefined || entry === null) return false;
  if (entry.live === true || live === true) return false;
  if (fingerprint === undefined || fingerprint === null) return false;
  return entry.size === fingerprint.size && entry.mtimeMs === fingerprint.mtimeMs;
}
