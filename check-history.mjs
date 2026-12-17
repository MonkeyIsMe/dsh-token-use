// Self-check for the history half:  node check-history.mjs
// Part A   the pure builders against a small synthetic ledger.
// Part B   the real sync against a throwaway clone (temp bare origin): commit, push,
//          total.json, idempotency, dirty refusal, foreign format refusal.
// Part C   parity with the panel: run the Host half over stub sessions, then rebuild
//          every table and chart the panel draws from the pushed JSON alone and assert
//          each number equals what the panel itself reports. This is what "the file is
//          enough" means, and it is checked on both tabs (tokens and CNY).
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// history.js resolves DSH_HOME when it is imported, and the Host half reads
// <DSH_HOME>/dsh-token-cost/history.json for the clone path and machine id. Point it at a
// throwaway home BEFORE the first import: an earlier draft of this file imported it
// statically, so Part C synced stub numbers into the real history clone and pushed them.
const checkHome = mkdtempSync(join(tmpdir(), 'dsh-history-home-'));
mkdirSync(join(checkHome, 'dsh-token-cost'), { recursive: true });
process.env.DSH_HOME = checkHome;
const CHECK_MACHINE = 'self-check';

let failures = 0;
function assert(condition, label) {
  if (condition) { console.log('ok  ' + label); return; }
  failures += 1;
  console.log('FAIL ' + label);
}
const sum = (list, key) => (list ?? []).reduce((total, entry) => total + (Number(entry[key]) || 0), 0);
const bucket = (input, output, cache, total, calls) => ({ input, output, cache, total, calls, peak: 0, offPeak: 0 });
const empty = () => ({ input: 0, output: 0, cache: 0, total: 0, calls: 0, cost: 0 });
const money = (value) => Math.round((Number(value) || 0) * 10000) / 10000;
const pad2 = (value) => String(value).padStart(2, '0');
const dayKeyOf = (time) => {
  const date = new Date(time);
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
};
/** Add one ledger row into a Map-keyed ledger, both token and cost shapes. */
function addTo(ledger, date, slot, model, values, cost) {
  const minute = slot % 2 === 0 ? '00' : '30';
  const slotKey = date + 'T' + pad2(Math.floor(slot / 2)) + ':' + minute;
  for (const side of ['tokens', 'cost']) {
    const map = ledger[side];
    const amount = side === 'tokens' ? values : { ...values, total: cost, input: 0, output: 0, cache: 0 };
    const day = map.days.get(date) ?? { ...empty(), models: new Map() };
    const slotRow = map.daySlots.get(slotKey) ?? { ...empty(), models: new Map() };
    const modelRow = day.models.get(model) ?? empty();
    const slotModelRow = slotRow.models.get(model) ?? empty();
    for (const key of ['input', 'output', 'cache', 'total', 'calls']) {
      day[key] += amount[key]; day.models.get(model) === void 0 ? 0 : 0;
      slotRow[key] += amount[key];
      modelRow[key] += amount[key];
      slotModelRow[key] += amount[key];
    }
    const allModel = map.models.get(model) ?? empty();
    for (const key of ['input', 'output', 'cache', 'total', 'calls']) allModel[key] += amount[key];
    day.models.set(model, modelRow);
    slotRow.models.set(model, slotModelRow);
    map.models.set(model, allModel);
    map.days.set(date, day);
    map.daySlots.set(slotKey, slotRow);
    const allRow = map.all ?? empty();
    for (const key of ['input', 'output', 'cache', 'total', 'calls']) allRow[key] += amount[key];
    map.all = allRow;
  }
}
function emptyLedger() {
  return { tokens: { days: new Map(), daySlots: new Map(), models: new Map(), all: empty() }, cost: { days: new Map(), daySlots: new Map(), models: new Map(), all: empty() } };
}

// -- Part A: builders -------------------------------------------------------
const yesterday = dayKeyOf(Date.now() - 86_400_000);
const today = dayKeyOf(Date.now());
const ledger = emptyLedger();
addTo(ledger, yesterday, 45, 'Alpha', { input: 10, output: 4, cache: 6, total: 20, calls: 1 }, 0.5);
addTo(ledger, yesterday, 45, 'Beta', { input: 5, output: 2, cache: 0, total: 7, calls: 1 }, 0.25);
addTo(ledger, today, 18, 'Alpha', { input: 100, output: 40, cache: 60, total: 200, calls: 1 }, 2.5);
addTo(ledger, today, 19, 'Alpha', { input: 10, output: 5, cache: 0, total: 15, calls: 1 }, 0.3);
addTo(ledger, today, 43, 'Beta', { input: 70, output: 7, cache: 10, total: 87, calls: 1 }, 1.1);
ledger.sessions = 3;
const { machineBody, totalBody, splitTotal, syncHistory, blockingChanges, historyConfig, FORMAT, TOTAL_FORMAT } = await import('./history.js');
const body = machineBody({ ledger, tz: 'Asia/Shanghai', machine: 'unit-test' });

assert(body.format === FORMAT && body.machine === 'unit-test' && body.sessions === 3, 'A: header carries format/sessions');
assert(body.firstDay === yesterday && body.lastDay === today && body.days.length === 2, 'A: two day rows in order');
assert(sum(body.days, 'total') === body.all.total && sum(body.days, 'calls') === body.all.calls, 'A: days sum to all');
assert(body.days.every((day) => sum(day.slots, 'total') === day.total && sum(day.slots, 'calls') === day.calls), 'A: slots sum to their day');
assert(body.days.every((day) => day.slots.every((slot) => sum(slot.models, 'total') === slot.total)), 'A: slot models sum to their slot');
const slot18 = body.days[1].slots.find((slot) => slot.slot === 18);
assert(slot18 !== void 0 && slot18.total === 200 && slot18.cost === 2.5, 'A: slot 18 = 09:00 row');
assert(body.days[1].slots.map((slot) => slot.slot).join() === '18,19,43', 'A: slot numbers are 0..47 and sparse');
assert(body.days[1].slots.find((slot) => slot.slot === 19).cost === 0.3, 'A: slot 19 = 09:30 row keeps its own cost');
assert(body.models.length === 2 && body.models[0].model === 'Alpha' && body.models[0].total === 235 && body.models[1].total === 94, 'A: all-time model rows sorted by total');
const other = JSON.parse(JSON.stringify(body));
other.machine = 'unit-test-2';
const total = totalBody([body, other], '2026-12-04T12:00:00+08:00');
assert(total.days.length === 2 && total.days[1].total === body.days[1].total * 2, 'A: per-day totals add up across machines');
assert(total.days[1].slots.every((slot) => slot.total === (body.days[1].slots.find((row) => row.slot === slot.slot).total * 2)), 'A: slot totals add up across machines');
assert(total.days[1].slots.every((slot) => slot.models.every((model) => model.total === (body.days[1].slots.find((row) => row.slot === slot.slot).models.find((row) => row.model === model.model).total * 2))), 'A: slot model rows survive the merge');
assert(total.sessions === 6 && total.machines.map((row) => row.machine).join() === 'unit-test,unit-test-2', 'A: total.json sums sessions and indexes machines');
assert(total.machines.every((row) => ['machine', 'sessions', 'firstDay', 'lastDay', 'syncedAt', 'total', 'cost'].every((key) => key in row)), 'A: 机器索引带齐页脚要的每个字段');

// -- Part B: git round trip -------------------------------------------------
const root = mkdtempSync(join(tmpdir(), 'dsh-history-check-'));
const bare = join(root, 'origin.git');
const repo = join(root, 'clone');
const git = (args, cwd) => String(execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
execFileSync('git', ['init', '--bare', '-b', 'main', bare], { stdio: 'pipe' });
execFileSync('git', ['clone', bare, repo], { stdio: 'pipe' });
writeFileSync(join(repo, 'README.md'), '# seed\n');
git(['add', '-A'], repo);
git(['-c', 'user.email=t@t', 'commit', '-m', 'seed', '--author=t <t@t>'], repo);
git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--amend', '--no-edit'], repo);
git(['push', 'origin', 'HEAD'], repo);
const first = await syncHistory({ repo, machine: 'unit-test', body: JSON.parse(JSON.stringify(body)) });
assert(first.changed === true && typeof first.commit === 'string' && first.commit.length >= 6, 'B: first sync commits and pushes');
const pushed = JSON.parse(git(['show', 'main:machines/unit-test.json'], repo));
assert(pushed.days[1].slots.length === 3 && pushed.days[1].slots[2].models[0].model !== void 0, 'B: machine file keeps slots with models');
const rootText = git(['show', 'main:total.json'], repo);
const pushedRoot = JSON.parse(rootText);
const month = body.lastDay.slice(0, 7);
assert(pushedRoot.all.total === body.all.total, 'B: 根索引带着全部时间合计');
assert(!Array.isArray(pushedRoot.all) && typeof pushedRoot.all === 'object', 'B: all 在根索引里仍是对象，没被渲染成数组');
assert(pushedRoot.format === TOTAL_FORMAT && pushedRoot.days === void 0, 'B: 根索引只有目录，明细不塞在根里');
assert(pushedRoot.months.length === 1 && pushedRoot.months[0].days === body.days.length, 'B: 根索引按月列出天数');
assert(pushedRoot.machines.length === 1 && pushedRoot.machines[0].machine === 'unit-test', 'B: 根索引带机器索引行');
const shardText = git(['show', 'main:days/' + month + '.json'], repo);
const shard = JSON.parse(shardText);
assert(shard.month === month && shard.days[1].slots.length === 3, 'B: 月文件保住了 slot 明细');
assert(shardText.trimEnd().split('\n').length === shard.days.length + 3, 'B: 月文件一天一行');
assert(!rootText.includes('\n  "date"') && !shardText.includes('\n    "input"'), 'B: 派生文件不再按字段缩进展开');
const second = await syncHistory({ repo, machine: 'unit-test', body: JSON.parse(JSON.stringify(body)) });
assert(second.changed === false, 'B: an unchanged ledger produces no commit');
writeFileSync(join(repo, '.DS_Store'), 'finder 生成的元数据\n');
let junkBlocked = false;
let junk = null;
try { junk = await syncHistory({ repo, machine: 'unit-test', body: JSON.parse(JSON.stringify(body)) }); } catch { junkBlocked = true; }
rmSync(join(repo, '.DS_Store'));
assert(junkBlocked === false && junk !== null && junk.changed === false, 'B: Finder 留下的 .DS_Store 不再挡住同步');
// Orphan commit: a previous sync committed but its push failed; the next sync must push
// it even though the ledger is unchanged, and must not die with "nothing to commit".
git(['commit', '--allow-empty', '-m', 'orphan'], repo);
const orphan = await syncHistory({ repo, machine: 'unit-test', body: JSON.parse(JSON.stringify(body)) });
const unpushedAfterOrphan = Number(git(['rev-list', '--count', '@{u}..HEAD'], repo).trim());
assert(orphan !== null && unpushedAfterOrphan === 0, 'B: 上次 push 失败留下的孤儿提交，下次同步会被补推');
assert(orphan.changed === true, 'B: 补推按「已同步」报告，不是「已是最新」');
// Transient push failure: the bare origin's pre-receive hook rejects the FIRST push and
// passes the second, so pushWithRetry has to actually retry and land the commit.
const hook = join(bare, 'hooks', 'pre-receive');
writeFileSync(hook, '#!/bin/sh\nstate="' + bare + '/.retry-test-state"\nif [ ! -f "$state" ]; then\n  touch "$state"\n  echo "first push rejected (simulated 500)" >&2\n  exit 1\nfi\nexit 0\n');
chmodSync(hook, 0o755);
let transientPushed = false;
try {
  git(['commit', '--allow-empty', '-m', 'needs a retry'], repo);
  await syncHistory({ repo, machine: 'unit-test', body: JSON.parse(JSON.stringify(body)) });
  transientPushed = git(['rev-parse', '@{u}'], repo).trim() === git(['rev-parse', 'HEAD'], repo).trim();
} finally {
  rmSync(hook, { force: true });
  rmSync(join(bare, '.retry-test-state'), { force: true });
}
assert(transientPushed, 'B: push 第一次被拒（模拟服务器 500）时自动重试并推上去');
writeFileSync(join(repo, 'README.md'), '# 有人手改过\n');
let trackedRefused = false;
try { await syncHistory({ repo, machine: 'unit-test', body: JSON.parse(JSON.stringify(body)) }); } catch { trackedRefused = true; }
git(['checkout', '--', 'README.md'], repo);
assert(trackedRefused, 'B: 已跟踪文件被改过时照旧拒绝，不会覆盖别人的改动');
assert(blockingChanges('?? .DS_Store', 'unit-test').length === 0, 'B: 垃圾未跟踪文件不算脏');
assert(blockingChanges('?? days/' + month + '.json', 'unit-test').length === 1, 'B: 未跟踪文件正好压在要写的位置上时算脏');
assert(blockingChanges(' M total.json', 'unit-test').length === 1, 'B: 已跟踪文件的改动算脏');
const legacy = JSON.parse(JSON.stringify(body));
delete legacy.format;
writeFileSync(join(repo, 'machines', 'legacy.json'), JSON.stringify(legacy));
git(['add', '-A'], repo);
git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'legacy'], repo);
git(['push', 'origin', 'HEAD'], repo);
let formatRefused = false;
let formatMessage = '';
try { await syncHistory({ repo, machine: 'unit-test', body: JSON.parse(JSON.stringify(body)) }); } catch (error) { formatRefused = true; formatMessage = String(error.message); }
rmSync(join(repo, 'machines', 'legacy.json'));
git(['add', '-A'], repo);
git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'drop legacy'], repo);
git(['push', 'origin', 'HEAD'], repo);
assert(formatRefused && formatMessage.includes('format'), 'B: a machine file of another format is refused by name');
let missingRefused = false;
try { await syncHistory({ repo: join(root, 'nowhere'), machine: 'x', body }); } catch { missingRefused = true; }
assert(missingRefused, 'B: a missing clone is refused with a readable message');

// -- Part C: parity with the panel -----------------------------------------
function localAt(dayOffset, hour, minute) {
  const date = new Date();
  date.setHours(hour, minute, 0, 0);
  return date.getTime() - dayOffset * 86_400_000;
}
const usage = (seq, time, model, input, output, cache) => ({
  type: 'assistant/message', seq, time,
  data: { usage: { inputTokens: input, outputTokens: output, cacheReadTokens: cache, totalTokens: input + output + cache }, message: { source: { model } } }
});
const sessions = {
  s1: { inheritedEventCount: 0, events: [usage(0, localAt(0, 9, 5), 'Alpha', 1000, 100, 2000), usage(1, localAt(0, 9, 35), 'Alpha', 500, 50, 0), usage(2, localAt(0, 21, 10), 'Beta', 700, 70, 100), { type: 'tool/call', seq: 3 }] },
  s2: { inheritedEventCount: 0, events: [usage(0, localAt(1, 22, 5), 'Alpha', 300, 30, 0), { type: 'compaction/summary', seq: 1, time: localAt(1, 22, 40), data: { usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 }, model: 'Beta' } }] }
};
writeFileSync(join(checkHome, 'dsh-token-cost', 'history.json'), JSON.stringify({ repo, machine: CHECK_MACHINE }));
const config = historyConfig();
assert(config.machine === CHECK_MACHINE && config.repo === repo, 'C: the sync target is the throwaway clone, never a real one');
const routes = [];
const impl = await import(pathToFileURL(join(process.cwd(), 'impl.js')).href + '?parity=' + Date.now());
await impl.apply({
  sessionQuery: {
    async listSessions() { return Object.keys(sessions).map((id) => ({ header: { id, createdAt: localAt(1, 0, 0) } })); },
    async readSession(id) { return sessions[id]; }
  },
  connection: { fetch: { register(route) { routes.push(route); } } },
  on() {},
  logger: { warn() {}, info() {}, error() {} }
});
const call = async (suffix) => (await routes.find((route) => route.path.endsWith(suffix)).fetch()).json();
let summary = null;
for (let attempt = 0; attempt < 40; attempt += 1) {
  summary = (await call('/summary')).value;
  if (summary && summary.scanning !== true && summary.queued === 0) break;
  await new Promise((resolve) => setTimeout(resolve, 250));
}
assert(summary !== null && summary.scanning !== true, 'C: the Host half finished scanning');
const synced = (await call('/sync')).value;
assert(synced.changed === true, 'C: the button wrote and pushed the parity file');
const file = JSON.parse(readFileSync(join(repo, 'machines', CHECK_MACHINE + '.json'), 'utf8'));

/** Rebuild every panel figure from the machine file alone. key is 'total' (tokens) or 'cost' (CNY). */
function derivePanel(json, key, start) {
  const dayValue = (day) => (key === 'cost' ? day.cost : day.total);
  const slotValueOf = (slots, slot) => {
    const found = slots.find((row) => row.slot === slot);
    if (found === void 0) return 0;
    return key === 'cost' ? found.cost : found.total;
  };
  const rows = json.days.map((day) => ({
    key: day.date,
    total: dayValue(day),
    calls: day.calls,
    models: (() => {
      const acc = new Map();
      for (const slot of day.slots) for (const model of slot.models) {
        const found = acc.get(model.model) ?? { model: model.model, total: 0, calls: 0 };
        found.total += key === 'cost' ? model.cost : model.total;
        found.calls += model.calls;
        acc.set(model.model, found);
      }
      return [...acc.values()];
    })()
  }));
  const byKey = new Map(rows.map((row) => [row.key, row]));
  // The panel always draws seven day bars, empty days included, so the window is built
  // from the reporting start rather than from the days that happen to have rows.
  const inWindow = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start + index * 86_400_000);
    const key = date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
    return byKey.get(key) ?? { key, total: 0, calls: 0, models: [] };
  });
  const todayRow = inWindow[inWindow.length - 1];
  const todaySlots = json.days[json.days.length - 1].slots;
  const group = (list) => {
    const acc = new Map();
    for (const row of list) for (const model of row.models) {
      const found = acc.get(model.model) ?? { model: model.model, total: 0, calls: 0 };
      found.total += model.total; found.calls += model.calls;
      acc.set(model.model, found);
    }
    return [...acc.values()].sort((left, right) => right.total - left.total);
  };
  return {
    allTime: rows.reduce((acc, row) => acc + row.total, 0),
    week: inWindow.reduce((acc, row) => acc + row.total, 0),
    today: todayRow === void 0 ? 0 : todayRow.total,
    days: inWindow,
    allTimeDays: rows,
    byModel: group(inWindow),
    allTimeByModel: group(rows),
    hours: Array.from({ length: 24 }, (_, hour) => slotValueOf(todaySlots, hour * 2) + slotValueOf(todaySlots, hour * 2 + 1)),
    halfHours: Array.from({ length: 48 }, (_, slot) => slotValueOf(todaySlots, slot)),
    hourOfDayAll: Array.from({ length: 24 }, (_, hour) => json.days.reduce((acc, day) => acc + slotValueOf(day.slots, hour * 2) + slotValueOf(day.slots, hour * 2 + 1), 0)),
    halfOfDayAll: Array.from({ length: 48 }, (_, slot) => json.days.reduce((acc, day) => acc + slotValueOf(day.slots, slot), 0)),
    sessions: json.sessions,
    since: json.firstDay
  };
}
const same = (left, right) => Math.abs(Number(left) - Number(right)) < 0.0002;
for (const side of [['tokens', summary, 'total'], ['cost', summary.cost, 'total']]) {
  const [label, view, key] = side;
  const panel = derivePanel(file, label === 'cost' ? 'cost' : 'total', summary.start);
  const rowTotal = (row) => (label === 'cost' ? row.total : row.total);
  assert(same(view.allTime.total, panel.allTime), 'C/' + label + ': 全部时间 card');
  assert(same(view.week.total, panel.week), 'C/' + label + ': 近 7 天 card');
  assert(same(view.today.total, panel.today), 'C/' + label + ': 今日 card');
  assert(view.days.length === panel.days.length && view.days.every((row, index) => row.key === panel.days[index].key && same(rowTotal(row), panel.days[index].total)), 'C/' + label + ': 每日柱状图 / 每日 × 模型 行');
  assert(view.allTimeDays.length === panel.allTimeDays.length && view.allTimeDays.every((row, index) => row.key === panel.allTimeDays[index].key && same(rowTotal(row), panel.allTimeDays[index].total)), 'C/' + label + ': 单日最多/最少/日均 与 每日 × 模型（合计）');
  assert(view.hours.length === panel.hours.length && view.hours.every((row, index) => same(rowTotal(row), panel.hours[index])), 'C/' + label + ': 今天 24 小时行 = 两个半小时槽相加');
  assert(view.halfHours.length === panel.halfHours.length && view.halfHours.every((row, index) => same(rowTotal(row), panel.halfHours[index])), 'C/' + label + ': 今日折线图 48 个半小时槽');
  assert(view.hourOfDayAll.every((row, index) => same(rowTotal(row), panel.hourOfDayAll[index])), 'C/' + label + ': 各时段用量（全部时间 24 项）');
  assert(view.halfOfDayAll.every((row, index) => same(rowTotal(row), panel.halfOfDayAll[index])), 'C/' + label + ': 全部时间同时段日均（48 项对比线）');
  assert(view.byModel.length === panel.byModel.length && view.byModel.every((row, index) => row.model === panel.byModel[index].model && same(rowTotal(row), panel.byModel[index].total)), 'C/' + label + ': 近 7 天按模型明细');
  assert(view.allTimeByModel.length === panel.allTimeByModel.length && view.allTimeByModel.every((row, index) => row.model === panel.allTimeByModel[index].model && same(rowTotal(row), panel.allTimeByModel[index].total)), 'C/' + label + ': 全部时间按模型明细');
  const cellOf = (slots, model) => slots.filter((slot) => slot.slot === 18 || slot.slot === 19).flatMap((slot) => slot.models)
    .filter((row) => row.model === model).reduce((acc, row) => acc + (label === 'cost' ? row.cost : row.total), 0);
  const viewCell = view.hours[9].models?.find((row) => row.model === 'Alpha');
  assert(viewCell !== void 0 && same(rowTotal(viewCell), cellOf(file.days[file.days.length - 1].slots, 'Alpha')), 'C/' + label + ': 时段 × 模型 单元（小时 = 两个槽的同一模型相加）');
  assert(view.sessions === panel.sessions && summary.allSince !== null, 'C/' + label + ': 页脚会话数可复现');
}
// -- Part D: the 总账 payload is the panel payload, built from the repository ---------
const totalFile = join(repo, 'total.json');
writeFileSync(totalFile, JSON.stringify(totalBody([file], '2026-12-04T20:00:00+08:00'), null, 2));
const repoView = (await call('/repo')).value;
assert(repoView.available === true && repoView.tokens !== void 0 && repoView.cost !== void 0, 'D: 总账 返回与本机面板同形的两套数据');
const tokens = repoView.tokens;
const spend = repoView.cost;
const close = (left, right) => Math.abs(Number(left) - Number(right)) < 0.02;
assert(tokens.allTime.total === summary.allTime.total, 'D/tokens: 全部时间 与 Token 用量页同值');
assert(tokens.allTimeDays.length === summary.allTimeDays.length && tokens.allTimeDays.every((row, index) => row.key === summary.allTimeDays[index].key && row.total === summary.allTimeDays[index].total), 'D/tokens: 每日 × 模型（合计）逐日一致');
assert(tokens.days.length === summary.days.length && tokens.days.every((row, index) => row.key === summary.days[index].key && row.total === summary.days[index].total), 'D/tokens: 近 7 天柱状图逐日一致');
assert(tokens.byModel.length === summary.byModel.length && tokens.byModel.every((row, index) => row.model === summary.byModel[index].model && row.total === summary.byModel[index].total), 'D/tokens: 近 7 天按模型一致');
assert(tokens.allTimeByModel.length === summary.allTimeByModel.length && tokens.allTimeByModel.every((row, index) => row.model === summary.allTimeByModel[index].model && row.total === summary.allTimeByModel[index].total), 'D/tokens: 全部时间按模型一致');
assert(tokens.hours.length === 24 && tokens.halfHours.length === 48 && tokens.hourOfDayAll.length === 24 && tokens.halfOfDayAll.length === 48, 'D/tokens: 今日 24 行 / 48 槽 / 24 时段 / 48 对比线都在');
assert(tokens.hours.every((row, index) => row.total === summary.hours[index].total), 'D/tokens: 今日 24 小时行一致');
assert(tokens.halfHours.every((row, index) => row.total === summary.halfHours[index].total), 'D/tokens: 今日 48 个半小时槽一致');
assert(tokens.hourOfDayAll.every((row, index) => row.total === summary.hourOfDayAll[index].total), 'D/tokens: 各时段用量一致');
assert(tokens.halfOfDayAll.every((row, index) => row.total === summary.halfOfDayAll[index].total), 'D/tokens: 同时段日均对比线一致');
assert(tokens.hours[9].models.length > 0 && tokens.hours[9].models[0].model !== void 0, 'D/tokens: 时段 × 模型 单元带了模型');
assert(tokens.sessions === file.sessions && tokens.scanning === false && tokens.queued === 0, 'D/tokens: 会话数取仓库值、不显示扫描中');
assert(close(spend.allTime.total, summary.cost.allTime.total), 'D/cost: 全部时间花费与费用页同值');
assert(close(spend.allTime.input + spend.allTime.cache + spend.allTime.output, spend.allTime.total), 'D/cost: 输入/缓存/输出 三个费用分量加得出合计');
assert(close(spend.allTimeByModel.reduce((acc, row) => acc + row.total, 0), spend.allTime.total), 'D/cost: 按模型花费加得出合计');
assert(close(spend.hours.reduce((acc, row) => acc + row.total, 0), spend.today.total), 'D/cost: 今日 24 小时加得出今日卡');
assert(spend.hours.length === 24 && spend.halfHours.length === 48, 'D/cost: 费用页的图也有 24/48 段');
// -- Part D2: format 3（根索引 + 每月一个文件）必须答出一模一样的数 ---------
// 两种布局必须同源：先从同一组机器文件各写一份，再逐字段比
const machineFiles = readdirSync(join(repo, 'machines')).filter((name) => name.endsWith('.json')).sort().map((name) => JSON.parse(readFileSync(join(repo, 'machines', name), 'utf8')));
writeFileSync(totalFile, JSON.stringify(totalBody(machineFiles, '2026-12-04T20:00:00+08:00'), null, 2));
const base = (await call('/repo')).value;
assert(base.available === true && base.tokens !== void 0, 'D2: format 2 基线自洽（根与脚注同源）');
const rebuilt = totalBody(machineFiles, '2026-12-04T21:00:00+08:00');
const split = splitTotal(rebuilt);
rmSync(join(repo, 'days'), { recursive: true, force: true });
mkdirSync(join(repo, 'days'), { recursive: true });
for (const shard of split.months) writeFileSync(join(repo, 'days', shard.file), shard.text, 'utf8');
writeFileSync(totalFile, split.rootText);
const v3 = (await call('/repo')).value;
// updatedAt 是请求那一刻的时钟，不参与比对
const clockOut = (payload) => JSON.stringify(payload, (key, value) => (key === 'updatedAt' ? void 0 : value));
assert(v3.available === true, 'D2: format 3 的仓库读得出来');
assert(clockOut(v3.tokens) === clockOut(base.tokens), 'D2: format 3 与 format 2 的 tokens 逐字段相同');
assert(clockOut(v3.cost) === clockOut(base.cost), 'D2: format 3 与 format 2 的 cost 逐字段相同');
assert(JSON.stringify(v3.machines) === JSON.stringify(base.machines), 'D2: 脚注机器行两种布局一致');
rmSync(join(repo, 'machines'), { recursive: true, force: true });
const noDir = (await call('/repo')).value;
assert(noDir.available === true && noDir.machines.length === base.machines.length, 'D2: 脚注取自根索引，machines/ 不解析也在');
mkdirSync(join(repo, 'machines'), { recursive: true });
writeFileSync(join(repo, 'machines', 'unit-test.json'), JSON.stringify(file));
rmSync(join(repo, 'days', split.months[0].file));
const broken = (await call('/repo')).value;
assert(broken.available === false && String(broken.reason).includes('仓库不完整'), 'D2: 月文件缺失时 总账 指名缺哪个文件');
writeFileSync(totalFile, split.rootText.replace('"format":' + TOTAL_FORMAT, '"format":9'));
const future = (await call('/repo')).value;
assert(future.available === false && String(future.reason).includes('format 9'), 'D2: 认不出的 format 照旧拒绝，不猜');
writeFileSync(totalFile, JSON.stringify(totalBody([file], '2026-12-04T20:00:00+08:00'), null, 2));
const legacyBack = (await call('/repo')).value;
assert(legacyBack.available === true && legacyBack.tokens.allTime.total === tokens.allTime.total, 'D2: 退回 format 2 单文件照样能读');
// -- Part D3: 近 7 天各机器趋势（总账页最后那张折线图的数据源）-------------------
// 第二台机器：把第一台每个计数字段放大 3 倍（日行、时段行、模型行一起放大，
// 所以「日行 = 时段行之和」这条不变量还在，柱状图那边才会跟着变）。
function scaleMachine(body, k) {
  const bump = (row) => {
    for (const key of ['input', 'output', 'cache', 'total', 'calls', 'cost', 'costInput', 'costOutput', 'costCache']) {
      row[key] = Math.round((Number(row[key]) || 0) * k * 10000) / 10000;
    }
  };
  const copy = JSON.parse(JSON.stringify(body));
  bump(copy.all);
  for (const day of copy.days ?? []) {
    for (const slot of day.slots ?? []) { bump(slot); for (const model of slot.models ?? []) bump(model); }
    bump(day);
  }
  for (const model of copy.models ?? []) bump(model);
  return copy;
}
const triple = scaleMachine(file, 3);
triple.machine = 'unit-test-2';
writeFileSync(join(repo, 'machines', 'unit-test-2.json'), JSON.stringify(triple));
// 第三台只在窗口外有量：一条 0 线不值得上图，必须被剔掉。
const idle = JSON.parse(JSON.stringify(triple));
idle.machine = 'unit-test-idle';
idle.days = (idle.days ?? []).map((day) => ({ ...day, date: '2020-01-01' }));
writeFileSync(join(repo, 'machines', 'unit-test-idle.json'), JSON.stringify(idle));
writeFileSync(totalFile, JSON.stringify(totalBody([file, triple], '2026-12-04T22:00:00+08:00'), null, 2));
// 必须拿这一次 /repo 的 tokens、cost、trend 三者互查：换 total.json 之前那几页是旧账。
const trendView = (await call('/repo')).value;
const trend = trendView.trend;
assert(Array.isArray(trend.days) && trend.days.join() === trendView.tokens.days.map((row) => row.key).join(), 'D3: 趋势的日期键就是近 7 天柱状图那 7 根柱子');
assert(trend.series.map((row) => row.machine).join() === 'unit-test-2,' + CHECK_MACHINE, 'D3: 一台机器一条线、按 7 天合计降序，窗口内没量的机器不上图');
assert(trend.series.every((row) => row.tokens.length === 7 && row.cost.length === 7), 'D3: 每条线 7 个点，与日期键一一对应');
assert(trend.series.every((row) => row.tokens.some((value) => value > 0) && row.tokens.some((value) => value === 0)), 'D3: 有量的天有数、缺的那天补 0');
assert(trend.days.every((_, index) => trend.series.reduce((acc, row) => acc + row.tokens[index], 0) === trendView.tokens.days[index].total), 'D3: 各机器某天相加 = 柱状图当天的 token 总量');
assert(trend.days.every((_, index) => close(trend.series.reduce((acc, row) => acc + row.cost[index], 0), trendView.cost.days[index].total)), 'D3: 各机器某天相加 = 花费页当天的总量');
// 每条线取的是这台机器自己那份账，不是总账：逐日照 machines/<机器>.json 的日行核。
const ownDay = new Map(file.days.map((day) => [day.date, day]));
const ownLine = trend.series.find((row) => row.machine === CHECK_MACHINE);
assert(ownLine !== void 0 && trend.days.every((key, index) => ownLine.tokens[index] === (Number(ownDay.get(key)?.total) || 0)), 'D3: 单条线就是这台机器自己的日行，没拿总账凑数');
// 只剩一台机器时也要出图（一条线也是趋势），且那台机器就是它自己。
writeFileSync(join(repo, 'machines', 'unit-test-2.json'), JSON.stringify({ ...triple, days: [] }));
const oneMachine = (await call('/repo')).value.trend;
assert(oneMachine.series.map((row) => row.machine).join() === CHECK_MACHINE, 'D3: 只剩一台有量的机器时也只出那一条线');
// -- Part D4: 各机器各小时（总账页趋势图下面那张折线图的数据源）-----------------
// 这一刻 total.json 还是 unit-test + unit-test-2 的和（393 行那次），而 machines/ 里那台 2020 年的
// 机器是「窗口外有量」：7 天趋势会把它剔掉，但小时线是全部时间、它照样上图，两边不同源就没法互查。
// 所以先把 D3 改过的 fixtures 复原成与 total.json 一致的那两台，再把那台挪开，最后原样放回去。
writeFileSync(join(repo, 'machines', 'unit-test-2.json'), JSON.stringify(triple));
const idleFile = join(repo, 'machines', 'unit-test-idle.json');
rmSync(idleFile);
const hourView = (await call('/repo')).value;
const machineHours = hourView.machineHours;
assert(Array.isArray(machineHours.hours) && machineHours.hours.join() === [...Array(24).keys()].join(), 'D4: 小时轴就是 0..23');
assert(machineHours.series.map((row) => row.machine).join() === 'unit-test-2,' + CHECK_MACHINE, 'D4: 一台机器一条线、按全部时间合计降序');
assert(machineHours.series.every((row) => row.tokens.length === 24 && row.cost.length === 24), 'D4: 每条线 24 个点，每个小时一个');
assert([...Array(24).keys()].every((hour) => machineHours.series.reduce((acc, row) => acc + row.tokens[hour], 0) === hourView.tokens.hourOfDayAll[hour].total), 'D4: 各机器某小时相加 = 上面「各时段」那一行的 token 合计');
assert([...Array(24).keys()].every((hour) => close(machineHours.series.reduce((acc, row) => acc + row.cost[hour], 0), hourView.cost.hourOfDayAll[hour].total)), 'D4: 各机器某小时相加 = 花费页同时段的总量');
// 每条线取的是这台机器自己那份账，不是总账：逐小时照 machines/<机器>.json 的时段行核（slot 2h 与 2h+1 相加）。
const ownHours = (body) => {
  const out = new Array(24).fill(0);
  for (const day of body.days ?? []) for (const slot of day.slots ?? []) {
    const hour = Math.floor((Number(slot.slot) || 0) / 2);
    if (hour >= 0 && hour < 24) out[hour] += Number(slot.total) || 0;
  }
  return out;
};
const ownHourLine = machineHours.series.find((row) => row.machine === CHECK_MACHINE);
assert(ownHourLine !== void 0 && ownHours(file).every((value, hour) => ownHourLine.tokens[hour] === value), 'D4: 单条线就是这台机器自己的时段行，没拿总账凑数');
assert(ownHourLine !== void 0 && ownHourLine.tokens.some((value) => value === 0), 'D4: 没记过的小时是 0，不是断线');
// 一点量都没有的机器不上图：一条贴地的 0 线只把纵轴拉扁、把图例挤满（顺便把 unit-test-2 恢复成 D3 留下的空壳）。
writeFileSync(join(repo, 'machines', 'unit-test-2.json'), JSON.stringify({ ...triple, days: [] }));
assert((await call('/repo')).value.machineHours.series.map((row) => row.machine).join() === CHECK_MACHINE, 'D4: 一点量都没有的机器不画线');
writeFileSync(idleFile, JSON.stringify(idle));
rmSync(join(repo, 'machines', 'unit-test-2.json'));
rmSync(join(repo, 'machines', 'unit-test-idle.json'));
// -- Part D5: 今日各来源每小时（总账页「各时段用量（全部时间）」上面那张折线图）-------
// 复原成与 total.json 一致的两台（unit-test + unit-test-2），今日各小时才能和总账互查。
writeFileSync(join(repo, 'machines', 'unit-test-2.json'), JSON.stringify(triple));
const todayView = (await call('/repo')).value;
const machineToday = todayView.machineTodayHours;
assert(machineToday.day === todayView.tokens.days[todayView.tokens.days.length - 1].key, 'D5: 取的就是今日那根柱子的同一天键');
assert(Array.isArray(machineToday.hours) && machineToday.hours.join() === [...Array(24).keys()].join(), 'D5: 小时轴就是 0..23');
assert(machineToday.series.map((row) => row.machine).join() === 'unit-test-2,' + CHECK_MACHINE, 'D5: 一个来源一条线、按今日合计降序');
assert(machineToday.series.every((row) => row.tokens.length === 24 && row.cost.length === 24), 'D5: 每条线 24 个点，每个小时一个');
assert([...Array(24).keys()].every((hour) => machineToday.series.reduce((acc, row) => acc + row.tokens[hour], 0) === todayView.tokens.hours[hour].total), 'D5: 各来源某小时相加 = 今日 24 小时行（token）');
assert([...Array(24).keys()].every((hour) => close(machineToday.series.reduce((acc, row) => acc + row.cost[hour], 0), todayView.cost.hours[hour].total)), 'D5: 各来源某小时相加 = 今日 24 小时行（花费）');
// 单条线只取这台机器今天的时段行，昨天的不算。
const ownTodayHours = (machineFile) => {
  const day = (machineFile.days ?? []).find((row) => row.date === machineToday.day);
  const out = new Array(24).fill(0);
  for (const slot of day?.slots ?? []) {
    const hour = Math.floor((Number(slot.slot) || 0) / 2);
    if (hour >= 0 && hour < 24) out[hour] += Number(slot.total) || 0;
  }
  return out;
};
const ownTodayLine = machineToday.series.find((row) => row.machine === CHECK_MACHINE);
assert(ownTodayLine !== void 0 && ownTodayHours(file).every((value, hour) => ownTodayLine.tokens[hour] === value), 'D5: 单条线就是这台机器今天自己的时段行，没拿总账凑数');
assert(ownTodayLine !== void 0 && ownTodayLine.tokens.reduce((acc, value) => acc + value, 0) === Number((file.days ?? []).find((row) => row.date === machineToday.day)?.total), 'D5: 今日线合计 = 这台机器今天的日行总量（不掺昨天）');
assert(ownTodayLine !== void 0 && ownTodayLine.tokens.some((value) => value === 0), 'D5: 今天没记过的小时是 0，不是断线');
// 只有昨天有量的来源不上今日图。
const stale = JSON.parse(JSON.stringify(triple));
stale.machine = 'unit-test-stale';
stale.days = (stale.days ?? []).map((day) => ({ ...day, date: yesterday }));
writeFileSync(join(repo, 'machines', 'unit-test-stale.json'), JSON.stringify(stale));
assert((await call('/repo')).value.machineTodayHours.series.map((row) => row.machine).join() === 'unit-test-2,' + CHECK_MACHINE, 'D5: 只有昨天有量的来源不上今日图');
rmSync(join(repo, 'machines', 'unit-test-stale.json'));
// 今天一台来源都没有量时 series 为空（卡片自己就不渲染）。
writeFileSync(join(repo, 'machines', 'unit-test.json'), JSON.stringify({ ...file, days: (file.days ?? []).filter((day) => day.date !== today) }));
writeFileSync(join(repo, 'machines', 'unit-test-2.json'), JSON.stringify({ ...triple, days: [] }));
assert((await call('/repo')).value.machineTodayHours.series.length === 0, 'D5: 今天一台来源都没量时不出线');
writeFileSync(join(checkHome, 'dsh-token-cost', 'history.json'), JSON.stringify({ repo: join(root, 'gone'), machine: CHECK_MACHINE }));
const missing = (await call('/repo')).value;
assert(missing.available === false && String(missing.reason).includes('仓库还没克隆'), 'D: 没有克隆时 总账 直接说清原因');
rmSync(root, { recursive: true, force: true });
rmSync(checkHome, { recursive: true, force: true });
console.log(failures === 0 ? 'all history checks passed' : failures + ' check(s) failed');
process.exit(failures === 0 ? 0 : 1);
