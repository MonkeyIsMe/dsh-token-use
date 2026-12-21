import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprints, loadDigest, reusable, saveDigest } from './digest.js';
import { historyConfig, machineBody, readMachineHours, readMachineTodayHours, readMachineTrend, readRepoFile, syncHistory } from './history.js';
import { foldNewPanelLines } from './panel-ledger.js';

/**
 * Host half of the token-usage bundle.
 *
 * Folds the provider usage recorded in the durable session logs into local-time
 * day and hour buckets (the reporting window) plus an all-time per-model ledger
 * folded from the whole corpus, and serves both to the Client half over a
 * private Connection RPC channel. Every subscription is registered on `ctx`, so
 * disabling the plugin disposes the channel, the append feed, and the state.
 */

/** Private Connection channel; the Client half POSTs `<channel>/summary`. */
const CHANNEL = '/dsh-token-usage';
const SUMMARY = 'summary';

const DAY_MS = 86_400_000;
/** Days reported to the Client. */
const WINDOW_DAYS = 7;
/** Hard cap on logs folded by one Host process (the all-time scan included). */
const MAX_SESSIONS = 5000;
const READ_CONCURRENCY = 4;
/** Log reads per RPC call: a generous first batch, then a trickle per poll. */
const FIRST_BATCH = 24;
const NEXT_BATCH = 24;
/** Wall-clock budget for one RPC call's log reading. */
const TIME_BUDGET_MS = 2_000;
/** Minimum spacing between corpus listings. */
const REFRESH_INTERVAL_MS = 15_000;
/** Retained 30-minute buckets per session. */
const MAX_BUCKETS_PER_SESSION = 48 * (WINDOW_DAYS + 2);
/** Give the background corpus warm-up this long before leaving the backlog to the panel. */
const WARM_TIMEOUT_MS = 10 * 60_000;
/** Minimum spacing between digest-cache writes while the backlog is still draining. */
const DIGEST_SAVE_INTERVAL_MS = 15_000;

// `sessionQuery` reads the persisted corpus for the cold backlog; `connection` carries
// the exact Fetch-route registry that publishes the summary under /api.
export const inject = ['sessionQuery', 'connection'];

function pad2(value) {
  return value < 10 ? `0${value}` : String(value);
}

/** Local-time `YYYY-MM-DD` key of an epoch-millisecond instant. */
function dayKey(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Local-time `YYYY-MM-DDTHH:MM` bucket key (MM is 00 or 30) of an epoch-millisecond instant. */
function slotKey(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${date.getMinutes() >= 30 ? '30' : '00'}`;
}

/** Start of the local day containing `time`. */
function startOfDay(time) {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Start of the local day `offset` days away from `time`, DST-safe through the Date setters. */
function shiftDay(time, offset) {
  const date = new Date(time);
  date.setDate(date.getDate() + offset);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function positive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function emptyBucket() {
  return { input: 0, output: 0, cache: 0, total: 0, calls: 0, peak: 0, offPeak: 0 };
}

/** Per-model rows of one model Map, sorted by total, for the Client payload. */
function sortedModels(map) {
  return [...map.entries()]
    .map(([model, counts]) => ({ model, ...counts }))
    .sort((left, right) => right.total - left.total);
}

/** Session-level hour bucket: counters plus a per-model breakdown. */
function makeBucket() {
  return { ...emptyBucket(), models: new Map() };
}

/**
 * Model identifier of one assistant event; `unknown` when absent.
 * Keyed by model name only (no provider prefix) so the same model reached
 * through different providers counts as one row.
 */
function modelOf(event) {
  const data = event !== null && typeof event === 'object' ? event.data : null;
  // The model identifier rides on the LLM response object: data.message.source.
  // Fall back to data.source in case the log shape moves it back up one level.
  const carriers = [];
  if (data !== null && typeof data === 'object') {
    const message = data.message;
    if (message !== null && typeof message === 'object') carriers.push(message);
    carriers.push(data);
  }
  for (const carrier of carriers) {
    const source = carrier.source;
    if (source !== null && typeof source === 'object') {
      const model = typeof source.model === 'string' && source.model !== '' ? source.model : '';
      if (model !== '') return model;
    }
  }
  // compaction/summary rides the model on data.model directly.
  const direct = data !== null && typeof data === 'object' && typeof data.model === 'string' && data.model !== '' ? data.model : '';
  return direct !== '' ? direct : 'unknown';
}

function describe(error) {
  return error instanceof Error ? error.message : String(error);
}

// ── Cost (CNY) ─────────────────────────────────────────────────────────────
// Rates follow the official price document - the same one dsh-claude-style bills
// the session footer with (models + published catalog; the source URL rides in
// the document itself). Two snapshots are read and the newer wins: the packaged
// dsh-claude-style/lib/prices.json of every installed profile, and the
// daily-refreshed $DSH_HOME/cache/dsh-claude-style/prices.json.
// Lookup chain per model: overrides -> document models (exact id, then alias) ->
// published catalog line (USD per million x usdToCny, official suffix stripping).
// Peak/off-peak comes from the document's own schedule, so a schedule change
// upstream is picked up with the rates. Unpriced models cost ¥0.
// The legacy $DSH_HOME/dsh-claude-style/prices.local.json is still honoured as an
// override, but nothing has to write it any more.

// <pricing-core> pure lookup + peak logic; check-pricing.cjs loads this block alone.
const CATALOG_SUFFIXES = ['-high', '-low', '-fast', '-sg', '-256k', '-128k', '-1m', '-32k', '-200k', '-flex'];
/** DeepSeek schedule of the official document; the fallback when no document is readable. */
const DEFAULT_SCHEDULE = {
  timeZone: 'UTC',
  holidayZone: 'UTC',
  days: [1, 2, 3, 4, 5],
  windows: [[60, 240], [360, 600]],
  holidays: []
};
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clockFormatters = new Map();

/** Bare lookup key of a model id: lowercase, provider prefix dropped. */
function bareModelId(modelId) {
  const raw = String(modelId === null || modelId === undefined ? '' : modelId).trim().toLowerCase();
  if (raw === '') return null;
  return raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
}

/**
 * One name per model: a gateway spelling listed in the tables' names map folds into the name
 * the panel and the ledger already use, so one deployment never shows up as two rows. The
 * entry is keyed by bare id and must not move the price - that is what the price aliases are
 * for, and check-pricing asserts the two agree.
 */
function mergedModelName(tables, modelId) {
  const bare = bareModelId(modelId);
  const merged = bare === null || tables.names === undefined ? null : tables.names[bare];
  return typeof merged === 'string' && merged !== '' ? merged : modelId;
}

/** Minutes since midnight of an HH:MM clock, or null. */
function clockMinutes(text) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text === null || text === undefined ? '' : text));
  if (match === null) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes < 1440 ? minutes : null;
}

/** Wall clock of one instant in a time zone: the official peak test needs the zone. */
function clockAt(time, timeZone) {
  let formatter = clockFormatters.get(timeZone);
  if (formatter === undefined) {
    try {
      formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    } catch {
      formatter = null;
    }
    clockFormatters.set(timeZone, formatter);
  }
  if (formatter === null) return null;
  const parts = formatter.formatToParts(new Date(time));
  const field = (type) => {
    const found = parts.find((part) => part.type === type);
    return found === undefined ? '' : found.value;
  };
  const weekday = WEEKDAYS.indexOf(field('weekday'));
  if (weekday < 0) return null;
  const date = field('year') + '-' + field('month') + '-' + field('day');
  return { weekday, date, minutes: Number(field('hour')) * 60 + Number(field('minute')) };
}

/** Official peak test: a peak weekday inside one peak window, public holidays off-peak. */
function isPeak(time, schedule) {
  const clock = clockAt(time, schedule.timeZone);
  if (clock === null || !schedule.days.includes(clock.weekday)) return false;
  const holiday = clockAt(time, schedule.holidayZone);
  if (holiday !== null && schedule.holidays.includes(holiday.date)) return false;
  return schedule.windows.some(([start, end]) => clock.minutes >= start && clock.minutes < end);
}

/** One cacheMiss/cacheHit/output rate tier (CNY per million tokens), or null. */
function asTier(value) {
  if (value === null || typeof value !== 'object') return null;
  const keys = ['cacheHit', 'cacheMiss', 'output'];
  if (!keys.every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]) && value[key] >= 0)) return null;
  return { cacheHit: value.cacheHit, cacheMiss: value.cacheMiss, output: value.output };
}

/**
 * CNY tiers of one price entry: the official { CNY: { offPeak, peak } } shape, or a
 * flat { CNY: { cacheMiss, cacheHit, output } } row for a hand-written override
 * (the flat form bills peak at the same rate).
 */
function cnyTiers(value) {
  if (value === null || typeof value !== 'object') return null;
  const cny = value.CNY !== null && typeof value.CNY === 'object' ? value.CNY : value;
  const flat = asTier(cny);
  if (flat !== null) return { offPeak: flat, peak: flat };
  const offPeak = asTier(cny.offPeak);
  if (offPeak === null) return null;
  return { offPeak, peak: asTier(cny.peak) ?? offPeak };
}

/**
 * Published catalog line (cacheMiss cacheHit output) as flat CNY tiers, scaled by
 * the multiplier the caller's catalog carries: usdToCny for the USD one, 1 for catalogCny.
 */
function catalogTiers(line, multiplier) {
  const parts = String(line === null || line === undefined ? '' : line).trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || !parts.every((rate) => Number.isFinite(rate) && rate >= 0)) return null;
  if (parts[0] === 0 && parts[2] === 0) return null;
  const tier = { cacheMiss: parts[0] * multiplier, cacheHit: parts[1] * multiplier, output: parts[2] * multiplier };
  return { offPeak: tier, peak: tier };
}

/** Official peak schedule of a document, or null when it carries none this build reads. */
function scheduleOf(document) {
  const raw = document !== null && typeof document === 'object' ? document.schedule : null;
  if (raw === null || typeof raw !== 'object' || typeof raw.timeZone !== 'string' || raw.timeZone === '') return null;
  const days = (Array.isArray(raw.peakDays) ? raw.peakDays : []).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  const windows = (Array.isArray(raw.peakWindows) ? raw.peakWindows : [])
    .map((win) => {
      const source = win !== null && typeof win === 'object' ? win : {};
      return [clockMinutes(source.start), clockMinutes(source.end)];
    })
    .filter((entry) => entry[0] !== null && entry[1] !== null && entry[1] > entry[0]);
  if (days.length === 0 || windows.length === 0) return null;
  return {
    timeZone: raw.timeZone,
    holidayZone: typeof raw.holidayZone === 'string' && raw.holidayZone !== '' ? raw.holidayZone : raw.timeZone,
    days,
    windows,
    holidays: (Array.isArray(raw.holidays) ? raw.holidays : []).filter((day) => typeof day === 'string')
  };
}

/** Alias target of a bare id: a local override first, then the document. */
function targetFor(tables, bare) {
  return tables.aliases[bare] ?? tables.documentAliases[bare] ?? null;
}

/** CNY tiers of one model under the whole chain, or null when unpriced. */
function ratesFor(tables, modelId) {
  const bare = bareModelId(modelId);
  if (bare === null) return null;
  for (const candidate of [bare, targetFor(tables, bare)]) {
    if (typeof candidate !== 'string') continue;
    const local = cnyTiers(tables.models[candidate]);
    if (local !== null) return local;
    const official = cnyTiers(tables.documentModels[candidate]);
    if (official !== null) return official;
  }
  const ids = [targetFor(tables, bare), bare];
  for (const suffix of CATALOG_SUFFIXES) {
    if (bare.endsWith(suffix) && bare.length > suffix.length) ids.push(bare.slice(0, -suffix.length));
  }
  for (const candidate of ids) {
    if (typeof candidate !== 'string') continue;
    const published = tables.catalogCny[candidate];
    const line = published ?? tables.catalog[candidate];
    if (line === undefined) continue;
    const tiers = catalogTiers(line, published === undefined ? tables.usdToCny : 1);
    if (tiers !== null) return tiers;
  }
  return null;
}

/** CNY cost of one event: input at cache-miss, cache reads and writes at cache-hit. */
function costOf(tables, model, usage, peak) {
  const tiers = ratesFor(tables, model);
  if (tiers === null) return { input: 0, output: 0, cache: 0, total: 0 };
  const tier = peak ? tiers.peak : tiers.offPeak;
  const inputCost = (usage.input / 1e6) * tier.cacheMiss;
  const cacheCost = ((usage.cacheRead + usage.cacheWrite) / 1e6) * tier.cacheHit;
  const outputCost = (usage.output / 1e6) * tier.output;
  return { input: inputCost, output: outputCost, cache: cacheCost, total: inputCost + cacheCost + outputCost };
}
/**
 * Newest official snapshot wins, but an updatedAt past today is a local sentinel (a patched
 * copy keeping a hand-written alias alive), not a version - so it only wins when nothing
 * plausible is installed.
 */
function pickDocument(candidates, now) {
  const alive = candidates.filter((candidate) => candidate !== null && candidate !== undefined);
  if (alive.length === 0) return null;
  const today = new Date(now).toISOString().slice(0, 10);
  const dateOf = (candidate) => {
    const text = String(candidate.updatedAt ?? '').trim();
    return text.length >= 10 ? text.slice(0, 10) : text;
  };
  const plausible = alive.filter((candidate) => dateOf(candidate) <= today);
  const pool = plausible.length > 0 ? plausible : alive;
  let best = pool[0];
  for (const candidate of pool) if (dateOf(candidate) > dateOf(best)) best = candidate;
  return best;
}
// </pricing-core>

// ── Price tables (I/O) ─────────────────────────────────────────────────────
const DSH_ROOT = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== '' ? process.env.DSH_HOME : join(homedir(), '.dsh');
const CACHE_PRICES_FILE = join(DSH_ROOT, 'cache', 'dsh-claude-style', 'prices.json');
const PROFILES_ROOT = join(DSH_ROOT, 'profiles');
/** Overrides shipped with this plugin: this host's provider model ids -> official rates. */
const OVERRIDES_FILE = fileURLToPath(new URL('./prices.overrides.json', import.meta.url));
/** User overrides, applied last; the dsh-claude-style path is the legacy one. */
const LOCAL_PRICES_FILES = [
  join(DSH_ROOT, 'dsh-token-cost', 'prices.local.json'),
  join(DSH_ROOT, 'dsh-claude-style', 'prices.local.json')
];

let tables = { loaded: false };
let tablesSignature = null;
let missingPricesReported = false;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The document inside a prices.json snapshot, unwrapping the cache its fetchedAt envelope. */
function documentOf(raw) {
  const candidate = raw !== null && typeof raw === 'object' && raw.document !== null && typeof raw.document === 'object' ? raw.document : raw;
  const models = candidate !== null && typeof candidate === 'object' ? candidate.models : null;
  return models !== null && typeof models === 'object' && Object.keys(models).length > 0 ? candidate : null;
}

/** Shipped official snapshots: the sibling package, plus every profile's copy. */
function shippedPricesFiles() {
  const files = [];
  try {
    files.push(createRequire(import.meta.url).resolve('dsh-claude-style/lib/prices.json'));
  } catch {
    // Not a resolvable sibling: this checkout is loaded through a symlink.
  }
  try {
    for (const entry of readdirSync(PROFILES_ROOT, { withFileTypes: true })) {
      if (entry.isDirectory()) files.push(join(PROFILES_ROOT, entry.name, 'node_modules', 'dsh-claude-style', 'lib', 'prices.json'));
    }
  } catch {
    // No profiles directory: the cache snapshot is then the only official source.
  }
  return files;
}

function lowerKeys(value) {
  const out = {};
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) out[String(key).trim().toLowerCase()] = entry;
  }
  return out;
}

/**
 * (Re)build the lookup tables from the official snapshots and every override file,
 * but only when one of them changed. Missing files are skipped, so a machine
 * without dsh-claude-style still bills whatever the overrides price.
 */
function loadTables(ctx) {
  const officialFiles = [CACHE_PRICES_FILE, ...shippedPricesFiles()];
  const overrideFiles = [OVERRIDES_FILE, ...LOCAL_PRICES_FILES];
  let signature = '';
  for (const file of [...officialFiles, ...overrideFiles]) {
    let stamp = '-';
    try {
      stamp = String(statSync(file).mtimeMs);
    } catch {
      // Missing: a later appearance changes the signature.
    }
    signature += file + ':' + stamp + '|';
  }
  if (signature === tablesSignature) return;
  tablesSignature = signature;
  const document = pickDocument(officialFiles.map((file) => documentOf(readJson(file))), Date.now());
  const models = {};
  const aliases = {};
  const names = {};
  for (const file of overrideFiles) {
    const raw = readJson(file);
    if (raw === null || typeof raw !== 'object') continue;
    Object.assign(models, lowerKeys(raw.models));
    Object.assign(aliases, lowerKeys(raw.aliases));
    Object.assign(names, lowerKeys(raw.names));
  }
  tables = {
    loaded: true,
    models,
    aliases,
    names,
    documentModels: lowerKeys(document === null ? null : document.models),
    documentAliases: lowerKeys(document === null ? null : document.aliases),
    catalog: lowerKeys(document === null ? null : document.catalog),
    catalogCny: lowerKeys(document === null ? null : document.catalogCny),
    usdToCny: document !== null && Number.isFinite(Number(document.usdToCny)) && Number(document.usdToCny) > 0 ? Number(document.usdToCny) : 7.2,
    schedule: (document === null ? null : scheduleOf(document)) ?? DEFAULT_SCHEDULE
  };
  if (document === null && !missingPricesReported) {
    missingPricesReported = true;
    const warn = ctx !== null && ctx !== undefined && ctx.logger !== null && ctx.logger !== undefined ? ctx.logger.warn : null;
    if (typeof warn === 'function') warn.call(ctx.logger, 'dsh-token-stats: no official price document found (profile dsh-claude-style/lib/prices.json or $DSH_HOME/cache/dsh-claude-style/prices.json); only prices.overrides.json rows are billed');
  }
}

/** Add one event's CNY cost (and the call count) to a cost ledger bucket. */
function addCost(bucket, cost, peak) {
  bucket.input += cost.input;
  bucket.output += cost.output;
  bucket.cache += cost.cache;
  bucket.total += cost.total;
  bucket.calls += 1;
  bucket[peak ? 'peak' : 'offPeak'] += cost.total;
}

export function apply(ctx) {
  /** sessionId -> hour bucket key -> counters, pruned to the reporting window. */
  const totals = new Map();
  const queue = [];
  const queued = new Set();
  const read = new Set();
  /** sessionId -> first sequence number observed on the live feed. */
  const liveFloor = new Map();
  /** sessionId -> { search, title }: billable auxiliary model calls — the deepseek
   *  web_search turns and the title-generation turns — whose response usage is never
   *  recorded in the session log. The official API bills them per token; the local
   *  ledgers cannot. Counted per request event so the panel can disclose the gap. */
  const auxCalls = new Map();
  /** All-time per-model ledger, rebuilt from the whole corpus on every Host start. */
  const allModels = new Map();
  /** All-time per-day ledger, for the single-day max/min stat cards. */
  const allDays = new Map();
  /** All-time per-hour-of-day ledger with per-model detail (the by-slot overview card). */
  const allSlots = [];
  for (let hour = 0; hour < 24; hour += 1) allSlots.push(makeBucket());
  /** All-time per-30-min-of-day ledgers, counters only: the today chart's compare line. */
  const allHalfSlots = [];
  for (let slot = 0; slot < 48; slot += 1) allHalfSlots.push(emptyBucket());
  /** Earliest folded event time, so the overview can say "since" when. */
  let firstTime = Infinity;
  /** Cost (CNY) ledgers: same shapes as the token ledgers, filled by fold(). */
  const totalsC = new Map();
  const allModelsC = new Map();
  const allDaysC = new Map();
  const allSlotsC = [];
  for (let hour = 0; hour < 24; hour += 1) allSlotsC.push(makeBucket());
  const allHalfSlotsC = [];
  for (let slot = 0; slot < 48; slot += 1) allHalfSlotsC.push(emptyBucket());
  /** All-time per-day-per-hour ledgers (key `YYYY-MM-DDTHH`) with per-model detail.
   *  Only the history sync reads them: aggregate() never carries them, so the panel
   *  payload and its rendering stay exactly as they were. */
  const allDaySlots = new Map();
  const allDaySlotsC = new Map();
  loadTables(ctx);

  /** Per-session usage rows cached across Host restarts; see digest.js. */
  const digestEntries = loadDigest(DSH_ROOT);
  /** size + mtime of every session log, refreshed with the corpus listing. */
  let fingerprintsNow = null;
  /** Sessions whose log may have grown since the fold: never replayed from the cache. */
  const liveTouched = new Set();
  /** Sessions the last corpus listing reported as live. */
  let liveIds = new Set();
  /** Ids of the last non-empty corpus listing, so deleted sessions leave the cache. */
  let corpusIds = null;
  let digestDirty = false;
  let lastDigestSave = 0;
  let digestWriteReported = false;
  /** Logs whose rows came from the cache instead of a decode, reported to the panel. */
  let restored = 0;

  let reading = false;
  let lastRefresh = 0;
  let unreadable = 0;
  let problem;
  let firstRequest = true;

  function window() {
    const start = startOfDay(Date.now());
    const days = [];
    for (let offset = -(WINDOW_DAYS - 1); offset <= 0; offset += 1) days.push(dayKey(shiftDay(start, offset)));
    return { start, days };
  }

  /** Add one event's usage to its session's bucket, keeping only `start` onwards.
   *  Auxiliary request events carry no usage; they are counted, never folded. */
  function fold(sessionId, event, rows) {
    if (event !== null && typeof event === 'object' && (event.type === 'web/deepseek-search-llm-request' || event.type === 'session/title-llm-request')) {
      const entry = auxCalls.get(sessionId) ?? { search: 0, title: 0 };
      if (event.type === 'web/deepseek-search-llm-request') entry.search += 1;
      else entry.title += 1;
      auxCalls.set(sessionId, entry);
      return;
    }
    // compaction/summary is a billed side-call that carries its own model + usage; fold it like a message.
    if (event === null || typeof event !== 'object' || (event.type !== 'assistant/message' && event.type !== 'compaction/summary')) return;
    const data = event.data;
    const usage = data !== null && typeof data === 'object' ? data.usage : void 0;
    if (usage === null || typeof usage !== 'object') return;
    const input = positive(usage.inputTokens);
    const output = positive(usage.outputTokens);
    // deepseek-flash reports prompt-cache reads separately; they count toward total.
    const cache = positive(usage.cacheReadTokens);
    const cacheWrite = positive(usage.cacheWriteTokens);
    const total = positive(usage.totalTokens) || input + output + cache;
    if (input === 0 && output === 0 && total === 0 && cache === 0) return;
    const time = typeof event.time === 'number' ? event.time : Date.now();
    const model = modelOf(event);
    if (Array.isArray(rows)) rows.push([time, model, input, output, cache, cacheWrite, total]);
    foldUsage(sessionId, time, model, input, output, cache, cacheWrite, total);
  }

  /**
   * Add one parsed usage row to every ledger: the window's per-session buckets, the
   * all-time per-model and per-day ledgers, and the per-slot ledgers the panel and the
   * history sync read. Replaying a cached row through this function is what lets a later
   * Host start produce the same numbers without decoding the log the row came from.
   */
  function foldUsage(sessionId, time, model, input, output, cache, cacheWrite, total) {
    model = mergedModelName(tables, model);
    const key = slotKey(time);
    let buckets = totals.get(sessionId);
    if (buckets === void 0) {
      buckets = new Map();
      totals.set(sessionId, buckets);
    }
    const bucket = buckets.get(key) ?? makeBucket();
    bucket.input += input;
    bucket.output += output;
    bucket.cache += cache;
    bucket.total += total;
    bucket.calls += 1;
    const peak = isPeak(time, tables.schedule);
    const cost = costOf(tables, model, { input, output, cacheRead: cache, cacheWrite }, peak);
    const modelBucket = bucket.models.get(model) ?? emptyBucket();
    modelBucket.input += input;
    modelBucket.output += output;
    modelBucket.cache += cache;
    modelBucket.total += total;
    modelBucket.calls += 1;
    // Peak/off-peak token counts for the peak-source pies (token mode).
    if (peak) { bucket.peak += total; modelBucket.peak += total; } else { bucket.offPeak += total; modelBucket.offPeak += total; }
    bucket.models.set(model, modelBucket);
    buckets.set(key, bucket);
    let bucketsC = totalsC.get(sessionId);
    if (bucketsC === void 0) {
      bucketsC = new Map();
      totalsC.set(sessionId, bucketsC);
    }
    const bucketC = bucketsC.get(key) ?? makeBucket();
    addCost(bucketC, cost, peak);
    const modelBucketC = bucketC.models.get(model) ?? emptyBucket();
    addCost(modelBucketC, cost, peak);
    bucketC.models.set(model, modelBucketC);
    bucketsC.set(key, bucketC);
    // All-time ledger: folded exactly once per event, like the hour buckets.
    const allBucket = allModels.get(model) ?? emptyBucket();
    allBucket.input += input;
    allBucket.output += output;
    allBucket.cache += cache;
    allBucket.total += total;
    allBucket.calls += 1;
    if (peak) allBucket.peak += total; else allBucket.offPeak += total;
    allModels.set(model, allBucket);
    const allBucketC = allModelsC.get(model) ?? emptyBucket();
    addCost(allBucketC, cost, peak);
    allModelsC.set(model, allBucketC);
    // All-time per-day ledger for the single-day max/min stat cards.
    const allDayKey = dayKey(time);
    const allDay = allDays.get(allDayKey) ?? emptyBucket();
    allDay.input += input;
    allDay.output += output;
    allDay.cache += cache;
    allDay.total += total;
    allDay.calls += 1;
    allDays.set(allDayKey, allDay);
    const allDayC = allDaysC.get(allDayKey) ?? emptyBucket();
    addCost(allDayC, cost, peak);
    allDaysC.set(allDayKey, allDayC);
    // All-time per-day-per-half-hour ledgers: exactly what the history sync writes. This is
    // the finest grain stored anywhere, and the panel's every table is a rollup of it.
    const slotWhen = new Date(time);
    const daySlotKey = `${allDayKey}T${pad2(slotWhen.getHours())}:${slotWhen.getMinutes() >= 30 ? '30' : '00'}`;
    const daySlot = allDaySlots.get(daySlotKey) ?? makeBucket();
    daySlot.input += input;
    daySlot.output += output;
    daySlot.cache += cache;
    daySlot.total += total;
    daySlot.calls += 1;
    if (peak) daySlot.peak += total; else daySlot.offPeak += total;
    const daySlotModel = daySlot.models.get(model) ?? emptyBucket();
    daySlotModel.input += input;
    daySlotModel.output += output;
    daySlotModel.cache += cache;
    daySlotModel.total += total;
    daySlotModel.calls += 1;
    daySlot.models.set(model, daySlotModel);
    allDaySlots.set(daySlotKey, daySlot);
    const daySlotC = allDaySlotsC.get(daySlotKey) ?? makeBucket();
    addCost(daySlotC, cost, peak);
    const daySlotModelC = daySlotC.models.get(model) ?? emptyBucket();
    addCost(daySlotModelC, cost, peak);
    daySlotC.models.set(model, daySlotModelC);
    allDaySlotsC.set(daySlotKey, daySlotC);
    // All-time per-hour-of-day ledger for the by-slot overview card.
    const slotDate = new Date(time);
    const hod = allSlots[slotDate.getHours()];
    hod.input += input;
    hod.output += output;
    hod.cache += cache;
    hod.total += total;
    hod.calls += 1;
    const hodModel = hod.models.get(model) ?? emptyBucket();
    hodModel.input += input;
    hodModel.output += output;
    hodModel.cache += cache;
    hodModel.total += total;
    hodModel.calls += 1;
    hod.models.set(model, hodModel);
    const hodC = allSlotsC[slotDate.getHours()];
    addCost(hodC, cost, peak);
    const hodModelC = hodC.models.get(model) ?? emptyBucket();
    addCost(hodModelC, cost, peak);
    hodC.models.set(model, hodModelC);
    // All-time per-30-min-of-day ledgers for the today chart's compare line.
    const halfIndex = slotDate.getHours() * 2 + (slotDate.getMinutes() >= 30 ? 1 : 0);
    const half = allHalfSlots[halfIndex];
    half.input += input;
    half.output += output;
    half.cache += cache;
    half.total += total;
    half.calls += 1;
    const halfC = allHalfSlotsC[halfIndex];
    addCost(halfC, cost, peak);
    if (time < firstTime) firstTime = time;
    if (buckets.size > MAX_BUCKETS_PER_SESSION) {
      const start = startOfDay(time);
      for (const existing of [...buckets.keys()]) {
        const bucketTime = Date.parse(existing);
        if (!Number.isFinite(bucketTime) || bucketTime < start - DAY_MS) buckets.delete(existing);
      }
      while (buckets.size > MAX_BUCKETS_PER_SESSION) buckets.delete(buckets.keys().next().value);
    }
    if (bucketsC.size > MAX_BUCKETS_PER_SESSION) {
      const start = startOfDay(time);
      for (const existing of [...bucketsC.keys()]) {
        const bucketTime = Date.parse(existing);
        if (!Number.isFinite(bucketTime) || bucketTime < start - DAY_MS) bucketsC.delete(existing);
      }
      while (bucketsC.size > MAX_BUCKETS_PER_SESSION) bucketsC.delete(bucketsC.keys().next().value);
    }
  }

  /**
   * Fold a log read from persistence, stopping at the fork-inherited prefix (already
   * counted for the parent session) and at whatever the live feed has already folded.
   */
  function seed(sessionId, snapshot, rows) {
    const events = snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.events) ? snapshot.events : [];
    let cut = typeof snapshot?.inheritedEventCount === 'number' ? snapshot.inheritedEventCount : 0;
    if (cut === 0) {
      for (let index = 0; index < events.length; index += 1) {
        const event = events[index];
        if (event?.type === 'session/end-seed' && event.data?.inherited === true) {
          cut = index + 1;
          break;
        }
      }
    }
    const floor = liveFloor.get(sessionId);
    const limit = typeof floor === 'number' ? Math.min(floor, events.length) : events.length;
    for (let index = cut; index < limit; index += 1) fold(sessionId, events[index], rows);
  }

  /** List the corpus and queue the most recent unread logs. */
  async function refresh() {
    lastRefresh = Date.now();
    const { start } = window();
    // One filesystem walk (~0.2s for a thousand sessions, no log decoding) is what makes
    // the cache exact: a stored row set is trusted only while its log keeps size + mtime.
    try {
      fingerprintsNow = fingerprints(DSH_ROOT);
    } catch {
      fingerprintsNow = null;
    }
    let listed;
    try {
      listed = await ctx.sessionQuery.listSessions();
    } catch (error) {
      problem = describe(error);
      return;
    }
    const recent = [];
    const older = [];
    const seen = new Set();
    const live = new Set();
    for (const record of Array.isArray(listed) ? listed : []) {
      const header = record?.header;
      const id = header?.id;
      if (typeof id !== 'string') continue;
      seen.add(id);
      if (record?.live === true) live.add(id);
      if (read.has(id) || queued.has(id)) continue;
      const createdAt = typeof header.createdAt === 'number' ? header.createdAt : 0;
      (createdAt >= start ? recent : older).push(id);
    }
    if (seen.size > 0) {
      corpusIds = seen;
      liveIds = live;
    }
    // Today's sessions first, then the whole remaining history, oldest corpus order last.
    const room = Math.max(0, MAX_SESSIONS - read.size - queued.size);
    for (const id of recent.concat(older).slice(0, room)) {
      queued.add(id);
      queue.push(id);
    }
  }

  /** Read up to `batch` queued logs within the time budget, folding each exactly once. */
  async function drain(batch) {
    if (reading) return;
    reading = true;
    const deadline = Date.now() + TIME_BUDGET_MS;
    let claimed = 0;
    try {
      const worker = async () => {
        while (queue.length > 0 && Date.now() < deadline) {
          const id = queue.shift();
          if (read.has(id)) continue;
          const live = liveIds.has(id) || liveFloor.has(id);
          const fingerprint = fingerprintsNow === null ? null : fingerprintsNow.get(id);
          const entry = digestEntries.get(id);
          if (reusable(entry, live, fingerprint)) {
            for (const row of entry.rows) foldUsage(id, row[0], row[1], row[2], row[3], row[4], row[5], row[6]);
            if (entry.aux.search > 0 || entry.aux.title > 0) auxCalls.set(id, { search: entry.aux.search, title: entry.aux.title });
            read.add(id);
            restored += 1;
            continue;
          }
          // Only a decode counts against this call's batch: a cached replay is arithmetic,
          // so a warm Host finishes the whole backlog in one pass instead of a batch a tick.
          if (claimed >= batch) {
            queue.unshift(id);
            return;
          }
          claimed += 1;
          const rows = [];
          try {
            seed(id, await ctx.sessionQuery.readSession(id), rows);
          } catch (error) {
            unreadable += 1;
            problem = describe(error);
            digestEntries.delete(id);
          }
          if (fingerprint === undefined || fingerprint === null) {
            // Nothing to compare against next start, so this log is decoded again then.
            digestEntries.delete(id);
          } else {
            digestEntries.set(id, { size: fingerprint.size, mtimeMs: fingerprint.mtimeMs, live: live || liveTouched.has(id), rows, aux: auxCalls.get(id) ?? { search: 0, title: 0 } });
          }
          digestDirty = true;
          read.add(id);
        }
      };
      await Promise.all(Array.from({ length: READ_CONCURRENCY }, () => worker()));
    } finally {
      reading = false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* 评审会账本                                                          */
  /*                                                                     */
  /* 「评审会」插件每发一次模型调用，就往 ~/.dsh/dsh-model-panel/usage.jsonl */
  /* 追加一行。这里把新行读出来，折成与会话日志同一种事件喂给 fold()，       */
  /* 于是用量面板的模型表、日/时段曲线、花费都和普通调用一样统计。          */
  /*                                                                     */
  /* 这台机器没装评审会、还没跑过一轮、文件正在写、文件坏了 —— 一律当作    */
  /* 什么都没发生：读取器在 panel-ledger.js 里，任何失败都只返回原游标。     */
  /* 折叠用字节游标做增量，重启后游标归零、账本本来就会重建，不会重复计算。  */
  /* ------------------------------------------------------------------ */

  const panelHome = process.env.DSH_HOME ?? join(homedir(), '.dsh');
  const PANEL_LEDGER = join(panelHome, 'dsh-model-panel', 'usage.jsonl');
  const PANEL_SESSION = 'panel';
  /** 已吃掉的字节位置；dev/ino 变了或文件变短就当新文件重读。 */
  let panelCursor = { device: null, inode: null, offset: 0 };

  function syncPanelLedger() {
    panelCursor = foldNewPanelLines({
      path: PANEL_LEDGER,
      cursor: panelCursor,
      sessionId: PANEL_SESSION,
      fold: (event) => fold(PANEL_SESSION, event)
    });
  }

  async function collect() {
    syncPanelLedger();
    loadTables(ctx);
    // List the corpus first: the queue only holds what has already been discovered,
    // so a session picked up from the live feed must not starve the backlog.
    if (!reading && Date.now() - lastRefresh >= REFRESH_INTERVAL_MS) await refresh();
    await drain(firstRequest ? FIRST_BATCH : NEXT_BATCH);
    firstRequest = false;
    saveDigestIfDue();
  }

  /**
   * Persist the fold so the next Host start replays rows instead of decoding logs.
   * Debounced while the backlog drains and always written once the queue settles, so a
   * clean shutdown leaves a complete cache. Best-effort: a failed write costs the next
   * start its head start and never a number in the panel.
   */
  function saveDigestIfDue() {
    if (!digestDirty) return;
    if (queue.length > 0 && Date.now() - lastDigestSave < DIGEST_SAVE_INTERVAL_MS) return;
    for (const id of liveTouched) {
      const entry = digestEntries.get(id);
      if (entry !== undefined) entry.live = true;
    }
    if (corpusIds !== null) {
      for (const id of [...digestEntries.keys()]) if (!corpusIds.has(id)) { digestEntries.delete(id); auxCalls.delete(id); }
    }
    try {
      saveDigest(DSH_ROOT, digestEntries);
      digestDirty = false;
      lastDigestSave = Date.now();
    } catch (error) {
      if (!digestWriteReported) {
        digestWriteReported = true;
        const warn = ctx?.logger?.warn;
        if (typeof warn === 'function') warn.call(ctx.logger, 'dsh-token-stats: digest cache not written (' + describe(error) + '); the next Host start will rescan every log');
      }
    }
  }

  /** Build the Client payload: seven day rows plus today's hour and 30-minute rows. */
  function aggregate(state) {
    const { days } = window();
    const start = Date.parse(`${days[0]}T00:00:00`);
    const dayTotals = new Map(days.map((key) => [key, emptyBucket()]));
    const hours = [];
    for (let hour = 0; hour < 24; hour += 1) hours.push({ hour, ...emptyBucket() });
    const halfHours = [];
    for (let slot = 0; slot < 48; slot += 1) halfHours.push({ slot, ...emptyBucket() });
    const todayKey = days[days.length - 1];
    let sessions = 0;
    const modelTotals = new Map();
    /** day key -> model -> counts, reporting window only. */
    const dayModels = new Map();
    /** hour-of-day and 30-min-of-day -> model -> counts, today only. */
    const hourModels = [];
    for (let hour = 0; hour < 24; hour += 1) hourModels.push(new Map());
    const halfModels = [];
    for (let slot = 0; slot < 48; slot += 1) halfModels.push(new Map());
    for (const buckets of state.totals.values()) {
      if (buckets.size > 0) sessions += 1;
      for (const [key, bucket] of buckets) {
        const day = key.slice(0, 10);
        const rolled = dayTotals.get(day);
        if (rolled !== void 0) {
          rolled.input += bucket.input;
          rolled.output += bucket.output;
          rolled.cache += bucket.cache;
          rolled.total += bucket.total;
          rolled.calls += bucket.calls;
          rolled.peak += bucket.peak;
          rolled.offPeak += bucket.offPeak;
        }
        const slotIndex = Number(key.slice(11, 13)) * 2 + (key.slice(14, 16) === '30' ? 1 : 0);
        const isToday = day === todayKey && halfHours[slotIndex] !== void 0;
        // Window-scoped model rollups: buckets outside the seven-day window are
        // excluded so byModel and week.total share one basis and shares sum to 100%.
        if (rolled !== void 0) {
          for (const [model, modelBucket] of bucket.models) {
            const modelTotal = modelTotals.get(model) ?? emptyBucket();
            modelTotal.input += modelBucket.input;
            modelTotal.output += modelBucket.output;
            modelTotal.cache += modelBucket.cache;
            modelTotal.total += modelBucket.total;
            modelTotal.calls += modelBucket.calls;
            modelTotal.peak += modelBucket.peak;
            modelTotal.offPeak += modelBucket.offPeak;
            modelTotals.set(model, modelTotal);
            let rolledModels = dayModels.get(day);
            if (rolledModels === void 0) {
              rolledModels = new Map();
              dayModels.set(day, rolledModels);
            }
            const dayModel = rolledModels.get(model) ?? emptyBucket();
            dayModel.input += modelBucket.input;
            dayModel.output += modelBucket.output;
            dayModel.cache += modelBucket.cache;
            dayModel.total += modelBucket.total;
            dayModel.calls += modelBucket.calls;
            dayModel.peak += modelBucket.peak;
            dayModel.offPeak += modelBucket.offPeak;
            rolledModels.set(model, dayModel);
            if (isToday) {
              const hourModel = hourModels[slotIndex >> 1].get(model) ?? emptyBucket();
              hourModel.input += modelBucket.input;
              hourModel.output += modelBucket.output;
              hourModel.cache += modelBucket.cache;
              hourModel.total += modelBucket.total;
              hourModel.calls += modelBucket.calls;
              hourModels[slotIndex >> 1].set(model, hourModel);
              const halfModel = halfModels[slotIndex].get(model) ?? emptyBucket();
              halfModel.input += modelBucket.input;
              halfModel.output += modelBucket.output;
              halfModel.cache += modelBucket.cache;
              halfModel.total += modelBucket.total;
              halfModel.calls += modelBucket.calls;
              halfModels[slotIndex].set(model, halfModel);
            }
          }
        }
        if (!isToday) continue;
        const hour = hours[slotIndex >> 1];
        hour.input += bucket.input;
        hour.output += bucket.output;
        hour.cache += bucket.cache;
        hour.total += bucket.total;
        hour.calls += bucket.calls;
        const halfSlot = halfHours[slotIndex];
        halfSlot.input += bucket.input;
        halfSlot.output += bucket.output;
        halfSlot.cache += bucket.cache;
        halfSlot.total += bucket.total;
        halfSlot.calls += bucket.calls;
      }
    }
    const week = emptyBucket();
    const rows = days.map((key) => {
      const bucket = dayTotals.get(key) ?? emptyBucket();
      week.input += bucket.input;
      week.output += bucket.output;
      week.cache += bucket.cache;
      week.total += bucket.total;
      week.calls += bucket.calls;
      week.peak += bucket.peak;
      week.offPeak += bucket.offPeak;
      const time = Date.parse(`${key}T00:00:00`);
      return { key, dow: new Date(time).getDay(), ...bucket, models: sortedModels(dayModels.get(key) ?? new Map()) };
    });
    const today = rows[rows.length - 1] ?? { key: todayKey, dow: new Date(Date.now()).getDay(), ...emptyBucket() };
    const byModel = [...modelTotals.entries()]
      .map(([model, counts]) => ({ model, ...counts }))
      .sort((left, right) => right.total - left.total);
    const allTime = emptyBucket();
    for (const counts of state.allModels.values()) {
      allTime.input += counts.input;
      allTime.output += counts.output;
      allTime.cache += counts.cache;
      allTime.total += counts.total;
      allTime.calls += counts.calls;
      allTime.peak += counts.peak;
      allTime.offPeak += counts.offPeak;
    }
    const allTimeByModel = [...state.allModels.entries()]
      .map(([model, counts]) => ({ model, ...counts }))
      .sort((left, right) => right.total - left.total);
    const allTimeDays = [...state.allDays.entries()]
      .map(([key, counts]) => ({ key, dow: new Date(`${key}T00:00:00`).getDay(), ...counts }))
      .sort((left, right) => (left.key < right.key ? -1 : 1));
    const aux = { search: 0, title: 0, sessions: 0 };
    for (const entry of auxCalls.values()) {
      aux.search += entry.search;
      aux.title += entry.title;
      if (entry.search + entry.title > 0) aux.sessions += 1;
    }
    return {
      days: rows,
      allTimeDays,
      hours: hours.map((slot, index) => ({ ...slot, models: sortedModels(hourModels[index]) })),
      halfHours: halfHours.map((slot, index) => ({ ...slot, models: sortedModels(halfModels[index]) })),
      hourOfDayAll: state.allSlots.map((slot, index) => ({ hour: index, ...slot, models: sortedModels(slot.models) })),
      halfOfDayAll: state.allHalfSlots.map((slot, index) => ({ slot: index, ...slot })),
      today,
      week,
      byModel,
      allTime,
      allTimeByModel,
      allSince: Number.isFinite(state.firstTime) ? state.firstTime : null,
      start,
      sessions,
      restored,
      queued: queue.length,
      unreadable,
      auxCalls: aux,
      problem: problem ?? null,
      scanning: queue.length > 0 || reading,
      updatedAt: Date.now(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
    };
  }

  /**
   * Rebuild a fold-like state from the repository's total.json so aggregate() can shape it:
   * the panel's 总账 view is then literally the same components fed the same payload.
   */
  function repoState(file, pick) {
    const number = (value) => Number(value) || 0;
    const sum = (target, source) => {
      target.input += number(pick === 'cost' ? source.costInput : source.input);
      target.output += number(pick === 'cost' ? source.costOutput : source.output);
      target.cache += number(pick === 'cost' ? source.costCache : source.cache);
      target.total += number(pick === 'cost' ? source.cost : source.total);
      target.calls += number(source.calls);
    };
    const sumModel = (models, source) => {
      const row = models.get(source.model) ?? emptyBucket();
      sum(row, source);
      models.set(source.model, row);
    };
    const totals = new Map();
    const allDays = new Map();
    const allModels = new Map();
    const allSlots = [];
    for (let hour = 0; hour < 24; hour += 1) allSlots.push({ ...emptyBucket(), models: new Map() });
    const allHalfSlots = [];
    for (let slot = 0; slot < 48; slot += 1) allHalfSlots.push(emptyBucket());
    for (const day of Array.isArray(file.days) ? file.days : []) {
      const slots = new Map();
      const rolled = allDays.get(day.date) ?? { ...emptyBucket(), models: new Map() };
      sum(rolled, day);
      allDays.set(day.date, rolled);
      for (const slot of Array.isArray(day.slots) ? day.slots : []) {
        const bucket = { ...emptyBucket(), models: new Map() };
        sum(bucket, slot);
        for (const model of Array.isArray(slot.models) ? slot.models : []) {
          sumModel(bucket.models, model);
          const allModel = allModels.get(model.model) ?? emptyBucket();
          sum(allModel, model);
          allModels.set(model.model, allModel);
          sumModel(allSlots[Math.floor(slot.slot / 2)].models, model);
        }
        sum(allSlots[Math.floor(slot.slot / 2)], slot);
        sum(allHalfSlots[slot.slot], slot);
        const hour = String(Math.floor(slot.slot / 2)).padStart(2, '0');
        slots.set(day.date + 'T' + hour + ':' + (slot.slot % 2 === 0 ? '00' : '30'), bucket);
      }
      totals.set(day.date, slots);
    }
    const firstDay = typeof file.firstDay === 'string' ? file.firstDay : (Array.isArray(file.days) && file.days.length > 0 ? file.days[0].date : null);
    return {
      totals,
      allDays,
      allModels,
      allSlots,
      allHalfSlots,
      firstTime: firstDay === null ? Number.NaN : Date.parse(firstDay + 'T00:00:00')
    };
  }

  // Live append feed: counts every session's usage as it commits, and keeps the
  // pre-attach backlog of an unseen session queued for one exact-once log read.
  ctx.on('session/event', (session, event) => {
    const id = session !== null && typeof session === 'object' ? session.id : void 0;
    if (typeof id !== 'string') return;
    // A live log keeps growing after this fold, so its cached rows are never replayed:
    // untrust the entry the moment the feed moves, not only when the next save runs.
    liveTouched.add(id);
    const cached = digestEntries.get(id);
    if (cached !== undefined && cached.live !== true) {
      cached.live = true;
      digestDirty = true;
    }
    if (!liveFloor.has(id)) liveFloor.set(id, typeof event?.seq === 'number' ? event.seq : 0);
    if (!read.has(id) && !queued.has(id)) {
      queued.add(id);
      queue.push(id);
    }
    fold(id, event);
  });

  // Fiber-owned registration: disposing this plugin drops the route with it.
  const summaryHandler = async (endpoint) => {
    if (endpoint !== SUMMARY) {
      return { ok: false, error: { code: 'token-usage/unknown-endpoint', message: `unknown endpoint "${endpoint}"` } };
    }
    try {
      await collect();
      const tokenState = { totals, allModels, allDays, allSlots, allHalfSlots, firstTime };
      const costState = { totals: totalsC, allModels: allModelsC, allDays: allDaysC, allSlots: allSlotsC, allHalfSlots: allHalfSlotsC, firstTime };
      return { ok: true, value: { ...aggregate(tokenState), cost: aggregate(costState) } };
    } catch (error) {
      return { ok: false, error: { code: 'token-usage/failed', message: describe(error) } };
    }
  };

  // `rpc.handle` is unusable here: it hands `owner.webServer` to an owner the service
  // derives internally, which no inject this plugin declares can satisfy (verified in
  // the running Host: both a root and a scoped ['connection','webServer'] registration
  // threw while `ctx.fiber.inject` listed all three services). The exact Fetch-route
  // registry is the reader-scoped seam that touches no service, and mounting it under
  // /api inherits the Host/Origin fence and browser authentication of that transport.
  ctx.connection.fetch.register({
    path: `/api${CHANNEL}/${SUMMARY}`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async () => {
      const result = await summaryHandler(SUMMARY);
      return new Response(JSON.stringify(result), {
        status: result.ok === true ? 200 : 500,
        headers: { 'content-type': 'application/json' }
      });
    }
  });

  /** All-time row of one ledger: the sum aggregate() reports as `allTime`. */
  function totalOf(models) {
    const bucket = emptyBucket();
    for (const counts of models.values()) {
      bucket.input += counts.input;
      bucket.output += counts.output;
      bucket.cache += counts.cache;
      bucket.total += counts.total;
      bucket.calls += counts.calls;
      bucket.peak += counts.peak;
      bucket.offPeak += counts.offPeak;
    }
    return bucket;
  }

  /** One machine file body, built from the ledgers the panel already folds. */
  function historyBody(machine) {
    return machineBody({
      machine,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ledger: {
        tokens: { days: allDays, daySlots: allDaySlots, models: allModels, all: totalOf(allModels) },
        cost: { days: allDaysC, daySlots: allDaySlotsC, models: allModelsC, all: totalOf(allModelsC) },
        // The footer reads "自 {首日} 起 · {n} 个会话": the panel counts sessions that folded usage.
        sessions: [...totals.values()].filter((buckets) => buckets.size > 0).length
      }
    });
  }

  // The panel's 同步 button is the only trigger: this handler writes this machine's
  // file, rebuilds total.json and pushes the clone, then reports the commit back.
  const syncHandler = async () => {
    if (queue.length > 0 || reading) {
      return { ok: false, error: { code: 'token-usage/scanning', message: `历史还在扫描（剩 ${Math.max(queue.length, 1)} 个会话），扫完再点一次` } };
    }
    try {
      syncPanelLedger();
      const { repo, machine } = historyConfig();
      return { ok: true, value: await syncHistory({ repo, machine, body: historyBody(machine) }) };
    } catch (error) {
      return { ok: false, error: { code: 'token-usage/sync-failed', message: describe(error) } };
    }
  };

  ctx.connection.fetch.register({
    path: `/api${CHANNEL}/sync`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async () => {
      const result = await syncHandler();
      return new Response(JSON.stringify(result), {
        status: result.ok === true ? 200 : 500,
        headers: { 'content-type': 'application/json' }
      });
    }
  });

  // The 总账 view reads the clone back: read-only, no git call, so it answers while the
  // ledger is still scanning and on a machine that only ever pulls.
  const repoHandler = async () => {
    try {
      const read = readRepoFile({ repo: historyConfig().repo });
      if (read.available !== true) return { ok: true, value: read };
      const payload = (pick) => {
        const body = aggregate(repoState(read.file, pick));
        body.sessions = Number(read.file.sessions) || 0;
        body.scanning = false;
        body.queued = 0;
        body.problem = null;
        return body;
      };
      // 近 7 天一台机器一条线的趋势图专用：窗口取面板那 7 根柱子的同一天键序列，
      // 所以「各机器某天相加」恒等于柱状图当天的柱子，两页/两图不会各说一套 7 天。
      // 取不到 machines/ 时 series 为空，卡片自己就不渲染。
      const trend = readMachineTrend({ repo: read.repo, days: window().days });
      // 各机器各小时（全部时间）：与趋势同一个数据源（machines/<机器>.json），换成时段行。
      // 和 trend 一样单独走一个字段：tokens/cost 必须与本机两页逐字段同形，别往里塞总账专属的东西。
      const machineHours = readMachineHours({ repo: read.repo });
      // 今日各来源每小时：同一个数据源，只取今日那一行（日期键就是近 7 天柱子的最后一天）。
      const todayKey = window().days[window().days.length - 1];
      const machineTodayHours = readMachineTodayHours({ repo: read.repo, day: todayKey });
      return {
        ok: true,
        value: { available: true, repo: read.repo, updatedAt: read.updatedAt, machines: read.machines, trend, machineHours, machineTodayHours, tokens: payload('tokens'), cost: payload('cost') }
      };
    } catch (error) {
      return { ok: false, error: { code: 'token-usage/repo-failed', message: describe(error) } };
    }
  };

  ctx.connection.fetch.register({
    path: `/api${CHANNEL}/repo`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async () => {
      const result = await repoHandler();
      return new Response(JSON.stringify(result), {
        status: result.ok === true ? 200 : 500,
        headers: { 'content-type': 'application/json' }
      });
    }
  });

  // Fold the whole corpus into the ledgers shortly after activation, so the first click
  // of 同步 is already complete. This only reads logs: nothing is written, committed or
  // pushed until the button is pressed.
  const warmStartedAt = Date.now();
  let warming = false;
  const warmTimer = setInterval(async () => {
    if (warming) return;
    warming = true;
    try {
      const settled = queue.length === 0 && !reading && (read.size > 0 || Date.now() - warmStartedAt > 30_000);
      if (settled || Date.now() - warmStartedAt > WARM_TIMEOUT_MS) {
        clearInterval(warmTimer);
        return;
      }
      await collect();
    } catch (error) {
      problem = describe(error);
      clearInterval(warmTimer);
    } finally {
      warming = false;
    }
  }, 500);
  try {
    ctx.on('dispose', () => {
      clearInterval(warmTimer);
      saveDigestIfDue();
    });
  } catch {
    // A Host without the fiber dispose event drops the timer with the process.
  }
}
