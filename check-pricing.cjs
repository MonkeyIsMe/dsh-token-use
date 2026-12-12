// Self-check for the official-rate pricing core in impl.js:  node check-pricing.cjs
// Part A asserts the pure lookup and peak logic against a small fixture document.
// Part B reports how this host's models price against the real document.
// Part F asserts that every id prices.overrides.json claims to map actually resolves - the
// DeepSeek -free ids to the official peak/off-peak pair, not to a flat catalog row.
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, 'impl.js'), 'utf8');
const start = src.indexOf('// <pricing-core>');
const end = src.indexOf('// </pricing-core>');
if (start < 0 || end <= start) throw new Error('pricing-core block not found in impl.js');
const core = new Function(src.slice(start, end) + 'return { ratesFor, costOf, isPeak, scheduleOf, bareModelId, pickDocument, DEFAULT_SCHEDULE };')();

function tablesOf(document, overrides) {
  const lower = (value) => {
    const out = {};
    for (const [key, entry] of Object.entries(value || {})) out[String(key).trim().toLowerCase()] = entry;
    return out;
  };
  const held = overrides || {};
  return {
    models: lower(held.models),
    aliases: lower(held.aliases),
    documentModels: lower(document.models),
    documentAliases: lower(document.aliases),
    catalog: lower(document.catalog),
    catalogCny: lower(document.catalogCny),
    usdToCny: Number(document.usdToCny) > 0 ? Number(document.usdToCny) : 7.2,
    schedule: core.scheduleOf(document) || core.DEFAULT_SCHEDULE
  };
}

const FIXTURE = {
  schemaVersion: 1,
  updatedAt: '2026-11-30',
  schedule: {
    timeZone: 'UTC',
    peakDays: [1, 2, 3, 4, 5],
    peakWindows: [{ start: '01:00', end: '04:00' }, { start: '06:00', end: '10:00' }],
    holidays: ['2026-01-01']
  },
  models: {
    'deepseek-flash': { CNY: { offPeak: { cacheHit: 0.02, cacheMiss: 1, output: 4 }, peak: { cacheHit: 0.04, cacheMiss: 2, output: 8 } } },
    'deepseek-v4-pro': { CNY: { offPeak: { cacheHit: 0.15, cacheMiss: 4.5, output: 13.5 }, peak: { cacheHit: 0.3, cacheMiss: 9, output: 27 } } }
  },
  aliases: { deepseek: 'deepseek-v4-pro', k3: 'kimi-k3' },
  catalog: { 'qwen-3.8-27b': '0.72 0.62 2.345', 'kimi-k3': '3 0.3 15' },
  catalogCny: { 'kimi-k3': '20 2 100' },
  usdToCny: 7.2
};
const OFFICIAL = tablesOf(FIXTURE, {});
const LOCAL = tablesOf(FIXTURE, {
  aliases: { 'qwen3.8-27b': 'qwen-3.8-27b' },
  models: { qwen: { CNY: { cacheMiss: 2.5, cacheHit: 0.25, output: 10 } } }
});

const failures = [];
function near(left, right, epsilon) {
  return Math.abs(left - right) <= (epsilon === undefined ? 1e-9 : epsilon);
}
function check(label, got, want) {
  const ok = typeof got === 'number' && typeof want === 'number' ? near(got, want, 1e-6) : JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures.push(label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
}
function rate(label, model, expected, tables) {
  const tiers = core.ratesFor(tables || OFFICIAL, model);
  if (tiers === null) { check(label + ' (priced)', null, expected); return; }
  check(label + ' peak.cacheMiss', tiers.peak.cacheMiss, expected.peak.cacheMiss);
  check(label + ' offPeak.cacheHit', tiers.offPeak.cacheHit, expected.offPeak.cacheHit);
  check(label + ' offPeak.output', tiers.offPeak.output, expected.offPeak.output);
}
const usage = (input, cacheRead, output, cacheWrite) => ({ input, cacheRead, cacheWrite: cacheWrite || 0, output });

// A. schedule + peak windows
const schedule = core.scheduleOf(FIXTURE);
check('schedule windows', schedule.windows, [[60, 240], [360, 600]]);
check('schedule holidayZone', schedule.holidayZone, 'UTC');
check('Thursday 02:00Z is peak', core.isPeak(Date.parse('2026-12-03T02:00:00Z'), schedule), true);
check('Thursday 00:30Z is off-peak', core.isPeak(Date.parse('2026-12-03T00:30:00Z'), schedule), false);
check('Thursday 05:00Z (window gap) is off-peak', core.isPeak(Date.parse('2026-12-03T05:00:00Z'), schedule), false);
check('Saturday 02:00Z is off-peak', core.isPeak(Date.parse('2026-12-05T02:00:00Z'), schedule), false);
check('holiday 2026-01-01 02:00Z is off-peak', core.isPeak(Date.parse('2026-01-01T02:00:00Z'), schedule), false);

// B. tiers: exact id, alias, provider prefix, catalog, catalogCny, suffix stripping, override row
rate('deepseek-flash', 'deepseek-flash', { peak: { cacheMiss: 2 }, offPeak: { cacheHit: 0.02, output: 4 } });
rate('alias deepseek', 'csu/DeepSeek', { peak: { cacheMiss: 9 }, offPeak: { cacheHit: 0.15, output: 13.5 } });
rate('catalog x usdToCny', 'vlabqwen/Qwen3.8-27B', { peak: { cacheMiss: 5.184 }, offPeak: { cacheHit: 4.464, output: 16.884 } }, LOCAL);
rate('catalogCny wins', 'k3', { peak: { cacheMiss: 20 }, offPeak: { cacheHit: 2, output: 100 } });
rate('catalog suffix stripped', 'qwen-3.8-27b-flex', { peak: { cacheMiss: 5.184 }, offPeak: { cacheHit: 4.464, output: 16.884 } }, LOCAL);
rate('flat override row', 'Qwen', { peak: { cacheMiss: 2.5 }, offPeak: { cacheHit: 0.25, output: 10 } }, LOCAL);
check('unpriced model', core.ratesFor(OFFICIAL, 'glm'), null);

// C. costs, per million tokens
const peakCost = core.costOf(OFFICIAL, 'deepseek-flash', usage(1e6, 0, 2e6), true);
check('peak input+output', peakCost.total, 18);
check('cost buckets add up', peakCost.input + peakCost.cache + peakCost.output, peakCost.total);
check('off-peak total', core.costOf(OFFICIAL, 'deepseek-flash', usage(1e6, 0, 2e6), false).total, 9);
check('cache read and write bill at cacheHit', core.costOf(OFFICIAL, 'deepseek-flash', usage(0, 1e6, 0, 1e6), false).total, 0.04);
check('unpriced model costs zero', core.costOf(OFFICIAL, 'glm', usage(1e6, 0, 1e6), true).total, 0);

// D. document selection: an updatedAt past today is a local sentinel, not a version
const sentinel = { updatedAt: '2099-01-01' };
const fresh = { updatedAt: '2026-12-01' };
check('sentinel loses to a plausible snapshot', core.pickDocument([sentinel, fresh], Date.parse('2026-12-03T00:00:00Z')).updatedAt, '2026-12-01');
check('sentinel wins when it is the only snapshot', core.pickDocument([sentinel], Date.parse('2026-12-03T00:00:00Z')).updatedAt, '2099-01-01');
check('sentinel is not future forever', core.pickDocument([sentinel, fresh], Date.parse('2099-06-01T00:00:00Z')).updatedAt, '2099-01-01');
check('no candidate is null', core.pickDocument([], Date.parse('2026-12-03T00:00:00Z')), null);

// E. a rate must be a number: null / '' / true is a broken row, not a free one
const BROKEN = tablesOf(FIXTURE, { models: { broken: { CNY: { cacheMiss: 1, cacheHit: null, output: 4 } } } });
check('non-numeric rate is rejected', core.ratesFor(BROKEN, 'broken'), null);

for (const failure of failures) console.log('FAIL ' + failure);
if (failures.length > 0) process.exit(1);
console.log('ok  A: schedule/peak 5 cases');
console.log('ok  B: 7 tier lookups (exact, alias, prefix, catalog, catalogCny, suffix, override)');
console.log('ok  C: 4 cost cases');
console.log('ok  D: 4 document-selection cases (sentinel updatedAt)');
console.log('ok  E: broken rate row rejected');

// D. this host's models against the real document (report only)
const HOME = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME, '.dsh');
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function documentOf(raw) {
  const candidate = raw && typeof raw === 'object' && raw.document && typeof raw.document === 'object' ? raw.document : raw;
  return candidate && typeof candidate === 'object' && candidate.models && Object.keys(candidate.models).length > 0 ? candidate : null;
}
const officialFiles = [path.join(HOME, 'cache', 'dsh-claude-style', 'prices.json')];
try {
  for (const entry of fs.readdirSync(path.join(HOME, 'profiles'), { withFileTypes: true })) {
    if (entry.isDirectory()) officialFiles.push(path.join(HOME, 'profiles', entry.name, 'node_modules', 'dsh-claude-style', 'lib', 'prices.json'));
  }
} catch { /* no profiles directory */ }
const candidateFiles = officialFiles.map((file) => [file, documentOf(readJson(file))]);
const document = core.pickDocument(candidateFiles.map((entry) => entry[1]), Date.now());
for (const [file, candidate] of candidateFiles) {
  console.log('  snapshot ' + (candidate === null ? 'unreadable' : 'updatedAt ' + candidate.updatedAt) + '  ' + file);
}
const overrides = { models: {}, aliases: {} };
for (const file of [path.join(__dirname, 'prices.overrides.json'), path.join(HOME, 'dsh-token-cost', 'prices.local.json'), path.join(HOME, 'dsh-claude-style', 'prices.local.json')]) {
  const raw = readJson(file);
  if (raw === null || typeof raw !== 'object') continue;
  Object.assign(overrides.models, raw.models || {});
  Object.assign(overrides.aliases, raw.aliases || {});
}
if (document === null) {
  console.log('no official price document found under ' + HOME + ' - only prices.overrides.json rows would be billed');
} else {
  const tables = tablesOf(document, overrides);
  console.log('official document updatedAt ' + document.updatedAt + ' | source ' + ((document.source && (document.source.zh || document.source.en)) || 'n/a'));
  const models = [
    'deepseek-flash', 'deepseek-v4-pro', 'DeepSeek', 'Qwen', 'GLM', 'Qwen3.6-35B-A3B', 'Qwen3.8-27B',
    'Qwen4-35B-A3B-FP8', 'csu-qwen3.8-27b-q8', 'deepseek-v4-flash-free', 'deepseek-v4.1-flash-free',
    'hy4-flash-free', 'mimo-v2.5-free', 'mimo-v2.6-flash-free', 'gpt-5.6', 'gpt-5.6-luna-fast', 'neohorse-1-4B'
  ];
  for (const model of models) {
    const tiers = core.ratesFor(tables, model);
    if (tiers === null) { console.log('  ' + model + ' -> unpriced (d0)'); continue; }
    const row = (tier) => [tier.cacheMiss, tier.cacheHit, tier.output].map((value) => String(Math.round(value * 1e4) / 1e4)).join('/');
    console.log('  ' + model + ' -> CNY per 1M  offPeak ' + row(tiers.offPeak) + '  peak ' + row(tiers.peak));
  }

  // F. every mapping this repo ships must resolve, and a -free id of an official model must
  //    inherit that model's peak/off-peak pair instead of falling through to a flat catalog row.
  const mapped = ['glm', 'qwen4-35b-a3b-fp8', 'csu-qwen3.8-27b-q8', 'hy4-flash-free', 'mimo-v2.5-free', 'mimo-v2.6-flash-free'];
  for (const model of mapped) check('mapped id priced: ' + model, core.ratesFor(tables, model) !== null, true);
  // G. one model, one price: every spelling of the gateway's qwen3.8-27b - with or without a
  //    provider prefix, the alias, and the bare official id - must land on the same row.
  const qwenRow = core.ratesFor(tables, 'qwen3.8-27b');
  check('qwen3.8-27b row priced', qwenRow !== null, true);
  for (const spelling of ['Qwen3.8-27B', 'vlabqwen/Qwen3.8-27B', 'csu-qwen3.8-27b-q8']) {
    check('one price for ' + spelling, core.ratesFor(tables, spelling), qwenRow);
  }
  // Every name the merge table folds away must stay priced, and merge to the same number: a
  // rename may regroup the ledger, never reprice it.
  const names = readJson(path.join(__dirname, 'prices.overrides.json')).names || {};
  for (const [from, to] of Object.entries(names)) {
    check('merged id stays priced: ' + from, core.ratesFor(tables, from) !== null, true);
    check('merge keeps the price: ' + from + ' -> ' + to, core.ratesFor(tables, from), core.ratesFor(tables, to));
  }
  const flash = core.ratesFor(tables, 'deepseek-flash');
  check('deepseek-v4-flash-free inherits deepseek-flash', core.ratesFor(tables, 'deepseek-v4-flash-free'), flash);
  check('deepseek-v4.1-flash-free inherits deepseek-flash', core.ratesFor(tables, 'deepseek-v4.1-flash-free'), flash);
  const shipped = core.ratesFor(tablesOf(document, {}), 'deepseek-flash');
  check('official deepseek-flash peak is twice its off-peak', shipped !== null
    && near(shipped.peak.cacheMiss, shipped.offPeak.cacheMiss * 2)
    && near(shipped.peak.cacheHit, shipped.offPeak.cacheHit * 2)
    && near(shipped.peak.output, shipped.offPeak.output * 2), true);
  for (const failure of failures) console.log('FAIL ' + failure);
  if (failures.length > 0) process.exit(1);
  console.log('ok  F: every mapped id prices, DeepSeek -free ids keep the official peak/off-peak pair');
}
