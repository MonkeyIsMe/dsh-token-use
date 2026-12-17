/**
 * History half of the token panel: turn the Host's ledgers into
 * 'machines/<machine>.json' plus the summed 'total.json', then commit and push the
 * local clone. The panel's 同步 button is the only caller, so nothing here runs on a
 * timer - no background write and no scheduled push.
 *
 * File shapes are documented in the history repository's README.md; this module is the
 * only writer of 'machines/<machine>.json' and 'total.json'.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';

/** Machine files: bumped only when a machine file's own shape changes. Unchanged by the layout split. */
export const FORMAT = 2;
/** total.json layout: index at the root, one detail file per month, one day per line. */
export const TOTAL_FORMAT = 3;
/** format 2 was one self-contained total.json; still readable, so old clones keep working. */
export const TOTAL_FORMATS = [2, 3];

const HOME = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== '' ? process.env.DSH_HOME : join(homedir(), '.dsh');
/** The sibling clone: '<home parent>/repos/dsh-token-cost-history'. */
const DEFAULT_REPO = join(dirname(HOME), 'repos', 'dsh-token-cost-history');
/** Optional overrides: { "repo": "...", "machine": "..." }. */
const CONFIG_FILE = join(HOME, 'dsh-token-cost', 'history.json');
const GIT_TIMEOUT_MS = 60_000;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Repository path and machine id, both overridable from the config file. */
export function historyConfig() {
  const raw = readJson(CONFIG_FILE);
  const repo = typeof raw?.repo === 'string' && raw.repo.trim() !== '' ? raw.repo.trim() : DEFAULT_REPO;
  const machine = typeof raw?.machine === 'string' && raw.machine.trim() !== '' ? raw.machine.trim() : hostname();
  return { repo, machine, configFile: CONFIG_FILE };
}

/** CNY to four decimals: enough for 0.0001 元, short enough to read. */
function money(value) {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

/** Token counters of one ledger bucket. */
function counters(bucket) {
  return {
    input: Number(bucket?.input) || 0,
    output: Number(bucket?.output) || 0,
    cache: Number(bucket?.cache) || 0,
    total: Number(bucket?.total) || 0,
    calls: Number(bucket?.calls) || 0
  };
}

/** One row: token counters, plus the cost ledger in CNY (total and its three components). */
function row(bucket, costBucket) {
  return {
    ...counters(bucket),
    cost: money(costBucket?.total),
    costInput: money(costBucket?.input),
    costOutput: money(costBucket?.output),
    costCache: money(costBucket?.cache)
  };
}

function pad2(value) {
  return String(Math.abs(value)).padStart(2, '0');
}

/** Local-time ISO instant at second precision, offset written out: 2026-12-04T12:34:56+08:00. */
function isoAt(time) {
  const date = new Date(time);
  const offset = -date.getTimezoneOffset();
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) +
    'T' + pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds()) +
    (offset < 0 ? '-' : '+') + pad2(Math.trunc(offset / 60)) + ':' + pad2(offset % 60);
}

/**
 * Build one machine file from the Host's ledgers.
 *
 * 'ledger.tokens' and 'ledger.cost' carry the same shapes: 'days' (Map keyed
 * YYYY-MM-DD), 'daySlots' (Map keyed YYYY-MM-DDTHH:MM, MM is 00 or 30), 'models'
 * (Map keyed by model id), 'all' (one bucket) and 'sessions' (how many sessions folded
 * any usage). Empty slots and empty models are omitted.
 *
 * The half-hour slot is the finest grain written anywhere on purpose: every table and
 * chart in the panel is a rollup of these rows. An hour is two slots, a day is its
 * slots, hour-of-day and 30-min-of-day are the same slot across days, the stat cards and
 * 近 7 天 are filtered sums of 'days', and every 模型 breakdown is the grouped 'models'
 * arrays. Nothing is stored twice, so nothing can disagree with itself.
 */

const jsonCache = new Map();

/** Parse once per (mtime, size): opening the 总账 view again costs nothing when nothing moved. */
function readCachedJson(file) {
  let stat = null;
  try {
    stat = statSync(file);
  } catch {
    return null;
  }
  const hit = jsonCache.get(file);
  // ctime joins mtime so a same-size rewrite in the same millisecond cannot serve a stale parse.
  if (hit !== void 0 && hit.mtimeMs === stat.mtimeMs && hit.ctimeMs === stat.ctimeMs && hit.size === stat.size) return hit.value;
  const value = readJson(file);
  if (value === null) return null;
  jsonCache.set(file, { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, value });
  return value;
}

const byTotalDesc = (left, right) => right.total - left.total;

/** Footnote rows straight out of the root index, so machines/*.json never gets parsed. */
function machinesFromIndex(list) {
  return (Array.isArray(list) ? list : [])
    .filter((row) => row !== null && typeof row === 'object')
    .map((row) => ({
      machine: typeof row.machine === 'string' ? row.machine : '',
      sessions: Number(row.sessions) || 0,
      firstDay: row.firstDay ?? null,
      lastDay: row.lastDay ?? null,
      syncedAt: typeof row.syncedAt === 'string' ? row.syncedAt.slice(0, 16).replace('T', ' ') : null,
      total: Number(row.total) || 0,
      cost: money(row.cost)
    }))
    .sort(byTotalDesc);
}

/**
 * Read the repository back for the panel's 总账 view. format 3 is an index root plus one
 * detail file per month; format 2 was one self-contained file and still reads. Read-only,
 * no git call, no write; shape checks only.
 */
export function readRepoFile({ repo }) {
  const unavailable = (reason) => ({ available: false, reason, repo });
  if (!existsSync(repo)) return unavailable('仓库还没克隆到这台电脑：' + repo);
  const totalFile = join(repo, 'total.json');
  if (!existsSync(totalFile)) return unavailable('还没有 total.json：先在任意一台电脑上点一次「同步到仓库」');
  const root = readCachedJson(totalFile);
  if (root === null) return unavailable('total.json 不是合法 JSON');
  const layout = Number(root?.format);
  if (!TOTAL_FORMATS.includes(layout)) {
    return unavailable('total.json 是 format ' + String(root?.format) + '，插件只认 format ' + TOTAL_FORMATS.join(' 或 ') + '：把插件更新到最新版');
  }
  let file = root;
  let machines = null;
  if (layout === TOTAL_FORMAT) {
    const days = [];
    for (const entry of Array.isArray(root.months) ? root.months : []) {
      const shard = readCachedJson(join(repo, 'days', String(entry.file)));
      if (shard === null || shard.month !== entry.month || !Array.isArray(shard.days)) {
        return unavailable('仓库不完整：days/' + String(entry.file) + ' 缺失或不是 ' + String(entry.month) + ' 的数据，先在那个仓库 git pull 或重新同步一次');
      }
      days.push(...shard.days);
    }
    file = { ...root, days: days.sort((left, right) => (left.date < right.date ? -1 : 1)) };
    machines = machinesFromIndex(root.machines);
  } else {
    // format 2: the days were inside total.json, so the footnote still comes from machines/.
    const machinesDir = join(repo, 'machines');
    machines = [];
    if (existsSync(machinesDir)) {
      for (const name of readdirSync(machinesDir).sort()) {
        if (!name.endsWith('.json')) continue;
        const machine = readCachedJson(join(machinesDir, name));
        if (machine === null) continue;
        machines.push({
          machine: typeof machine.machine === 'string' ? machine.machine : name.replace(/\.json$/, ''),
          sessions: Number(machine.sessions) || 0,
          firstDay: machine.firstDay ?? null,
          lastDay: machine.lastDay ?? null,
          syncedAt: typeof machine.syncedAt === 'string' ? machine.syncedAt.slice(0, 16).replace('T', ' ') : null,
          total: Number(machine.all?.total) || 0,
          cost: money(machine.all?.cost)
        });
      }
    }
    machines.sort(byTotalDesc);
  }
  return {
    available: true,
    repo,
    updatedAt: typeof root.updatedAt === 'string' ? root.updatedAt.slice(0, 16).replace('T', ' ') : null,
    machines,
    file
  };
}

/**
 * 近 7 天各机器趋势：读 machines/<机器>.json 的日行，一台机器一条线。
 *
 * 日期键由调用方给——就是面板「近 7 天」那 7 根柱子的键，所以「各条线某天相加」
 * 恒等于柱状图当天的柱子。同一页上的两个「近 7 天」必须同一个窗口，否则打架。
 * 只读不写；一份机器文件坏了只少那一条线，绝不把总账整页拖坏。
 *
 * @returns {{ days: string[], series: Array<{ machine: string, tokens: number[], cost: number[] }> }}
 *   数组与 days 一一对齐，缺的那天是 0；series 按 7 天 token 合计降序（图例与配色顺序即此序）。
 */
export function readMachineTrend({ repo, days }) {
  const keys = (Array.isArray(days) ? days : []).filter((key) => typeof key === 'string' && key.length === 10);
  const inWindow = new Set(keys);
  const series = [];
  const machinesDir = join(repo, 'machines');
  const sumOf = (list) => list.reduce((acc, value) => acc + value, 0);
  if (keys.length > 0 && existsSync(machinesDir)) {
    for (const name of readdirSync(machinesDir).sort()) {
      if (!name.endsWith('.json')) continue;
      const file = readCachedJson(join(machinesDir, name));
      if (file === null) continue;
      const byDate = new Map();
      for (const day of Array.isArray(file.days) ? file.days : []) {
        if (typeof day?.date === 'string' && inWindow.has(day.date)) byDate.set(day.date, day);
      }
      const tokens = keys.map((key) => Number(byDate.get(key)?.total) || 0);
      const cost = keys.map((key) => money(byDate.get(key)?.cost));
      // 近 7 天一点用量都没有的机器不上图：一条 0 线只把纵轴拉扁、把图例挤满。
      if (sumOf(tokens) === 0 && sumOf(cost) === 0) continue;
      series.push({
        machine: typeof file.machine === 'string' && file.machine !== '' ? file.machine : name.replace(/\.json$/, ''),
        tokens,
        cost
      });
    }
  }
  series.sort((left, right) =>
    sumOf(right.tokens) - sumOf(left.tokens) ||
    sumOf(right.cost) - sumOf(left.cost) ||
    (left.machine < right.machine ? -1 : 1));
  return { days: keys, series };
}

/**
 * 各机器各小时（全部时间）：读 machines/<机器>.json 的分时段行，一台机器一条线，
 * 0..23 点各一个点（slot 2h 与 2h+1 相加）。这与仓库 README 里「各时段用量（全部时间，24 项）」
 * 同一口径，所以各台相加恒等于总账「各时段」那张表的小时合计；一台机器取的是它自己那份文件，
 * 不是总账摊出来的。排序按全部时间 token 合计降序，与页脚机器行同一序（图例顺序与配色即此序）。
 * 只读不写；一份机器文件坏了只少那一条线，绝不把总账整页拖坏。
 *
 * @returns {{ hours: number[], series: Array<{ machine: string, tokens: number[], cost: number[] }> }}
 *   数组与 hours 一一对齐（24 个点），没记过的小时是 0。
 */
export function readMachineHours({ repo }) {
  const HOURS = 24;
  const series = [];
  const machinesDir = join(repo, 'machines');
  const sumOf = (list) => list.reduce((acc, value) => acc + value, 0);
  if (existsSync(machinesDir)) {
    for (const name of readdirSync(machinesDir).sort()) {
      if (!name.endsWith('.json')) continue;
      const file = readCachedJson(join(machinesDir, name));
      if (file === null) continue;
      const tokens = new Array(HOURS).fill(0);
      const cost = new Array(HOURS).fill(0);
      for (const day of Array.isArray(file.days) ? file.days : []) {
        for (const slot of Array.isArray(day?.slots) ? day.slots : []) {
          const hour = Math.floor((Number(slot?.slot) || 0) / 2);
          if (!(hour >= 0 && hour < HOURS)) continue;
          tokens[hour] += Number(slot?.total) || 0;
          cost[hour] += Number(slot?.cost) || 0;
        }
      }
      // 一点量都没有的机器不上图：一条贴地的 0 线只把图例挤满、把纵轴拉扁。
      if (sumOf(tokens) === 0 && sumOf(cost) === 0) continue;
      series.push({
        machine: typeof file.machine === 'string' && file.machine !== '' ? file.machine : name.replace(/\.json$/, ''),
        tokens,
        cost: cost.map(money)
      });
    }
  }
  series.sort((left, right) =>
    sumOf(right.tokens) - sumOf(left.tokens) ||
    sumOf(right.cost) - sumOf(left.cost) ||
    (left.machine < right.machine ? -1 : 1));
  return { hours: Array.from({ length: HOURS }, (_, index) => index), series };
}

/**
 * 今日各来源（机器）每小时：读 machines/<机器>.json 里 date 等于 day 的那一天，
 * 把它当天的 slots（半小时，0..47）按 ⌊slot ÷ 2⌋ 归到 0..23 点，一台机器一条线。
 * 口径与面板「今日 24 小时」一致，所以各条线逐小时相加恒等于今日每小时总量；
 * 只取今天那一行，昨天的量不会掺进来。只读不写；一份机器文件坏了只少那一条线。
 *
 * @returns {{ day: string, hours: number[], series: Array<{ machine: string, tokens: number[], cost: number[] }> }}
 *   数组与 hours 一一对齐（24 个点），今天没记过的小时是 0；series 按今日 token 合计降序。
 */
export function readMachineTodayHours({ repo, day }) {
  const HOURS = 24;
  const key = typeof day === 'string' ? day : '';
  const series = [];
  const machinesDir = join(repo, 'machines');
  const sumOf = (list) => list.reduce((acc, value) => acc + value, 0);
  if (key !== '' && existsSync(machinesDir)) {
    for (const name of readdirSync(machinesDir).sort()) {
      if (!name.endsWith('.json')) continue;
      const file = readCachedJson(join(machinesDir, name));
      if (file === null) continue;
      const today = (Array.isArray(file.days) ? file.days : []).find((row) => row?.date === key);
      if (today === void 0) continue;
      const tokens = new Array(HOURS).fill(0);
      const cost = new Array(HOURS).fill(0);
      for (const slot of Array.isArray(today.slots) ? today.slots : []) {
        const hour = Math.floor((Number(slot?.slot) || 0) / 2);
        if (!(hour >= 0 && hour < HOURS)) continue;
        tokens[hour] += Number(slot?.total) || 0;
        cost[hour] += Number(slot?.cost) || 0;
      }
      // 今天一点量都没有的来源不上图：一条贴地的 0 线只把图例挤满、把纵轴拉扁。
      if (sumOf(tokens) === 0 && sumOf(cost) === 0) continue;
      series.push({
        machine: typeof file.machine === 'string' && file.machine !== '' ? file.machine : name.replace(/\.json$/, ''),
        tokens,
        cost: cost.map(money)
      });
    }
  }
  series.sort((left, right) =>
    sumOf(right.tokens) - sumOf(left.tokens) ||
    sumOf(right.cost) - sumOf(left.cost) ||
    (left.machine < right.machine ? -1 : 1));
  return { day: key, hours: Array.from({ length: HOURS }, (_, index) => index), series };
}

export function machineBody({ ledger, tz, machine }) {
  const dates = [...new Set([...ledger.tokens.days.keys(), ...ledger.cost.days.keys()])].sort();
  const days = dates.map((date) => {
    const prefix = date + 'T';
    const keys = [...new Set([...ledger.tokens.daySlots.keys(), ...ledger.cost.daySlots.keys()])]
      .filter((key) => key.startsWith(prefix))
      .sort();
    const slots = [];
    const seen = new Set();
    for (const key of keys) {
      const slot = Number(key.slice(11, 13)) * 2 + (key.slice(14, 16) === '30' ? 1 : 0);
      if (seen.has(slot)) continue;
      seen.add(slot);
      const tokenBucket = ledger.tokens.daySlots.get(key);
      const costBucket = ledger.cost.daySlots.get(key);
      const names = [...new Set([...(tokenBucket?.models?.keys() ?? []), ...(costBucket?.models?.keys() ?? [])])];
      const models = names
        .map((model) => ({ model, ...row(tokenBucket?.models?.get(model), costBucket?.models?.get(model)) }))
        .filter((entry) => entry.total > 0 || entry.cost > 0)
        .sort((left, right) => right.total - left.total);
      const entry = { slot, ...row(tokenBucket, costBucket), models };
      if (entry.calls > 0 || entry.cost > 0) slots.push(entry);
    }
    return { date, ...row(ledger.tokens.days.get(date), ledger.cost.days.get(date)), slots };
  });
  const names = [...new Set([...ledger.tokens.models.keys(), ...ledger.cost.models.keys()])];
  const models = names
    .map((model) => ({ model, ...row(ledger.tokens.models.get(model), ledger.cost.models.get(model)) }))
    .filter((entry) => entry.total > 0 || entry.cost > 0)
    .sort((left, right) => right.total - left.total);
  return {
    format: FORMAT,
    machine,
    tz,
    currency: 'CNY',
    syncedAt: isoAt(Date.now()),
    sessions: Number(ledger.sessions) || 0,
    firstDay: days.length > 0 ? days[0].date : null,
    lastDay: days.length > 0 ? days[days.length - 1].date : null,
    days,
    models,
    all: row(ledger.tokens.all, ledger.cost.all)
  };
}

/** The part that carries data: what one machine's rows are compared and summed on. */
export function dataOf(file) {
  return { days: file?.days ?? [], models: file?.models ?? [], all: file?.all ?? null };
}

function addInto(bucket, source) {
  bucket.input += Number(source?.input) || 0;
  bucket.output += Number(source?.output) || 0;
  bucket.cache += Number(source?.cache) || 0;
  bucket.total += Number(source?.total) || 0;
  bucket.calls += Number(source?.calls) || 0;
  bucket.cost += Number(source?.cost) || 0;
  bucket.costInput += Number(source?.costInput) || 0;
  bucket.costOutput += Number(source?.costOutput) || 0;
  bucket.costCache += Number(source?.costCache) || 0;
}

const emptyRow = () => ({ input: 0, output: 0, cache: 0, total: 0, calls: 0, cost: 0, costInput: 0, costOutput: 0, costCache: 0 });

/**
 * Sum every machine file into the repository's single total.json body. Recalculated in
 * full on every sync (never a delta on the previous total.json), and every level keeps
 * its model breakdown so the total file answers the same tables a machine file does.
 */
export function totalBody(files, at) {
  const days = new Map();
  const models = new Map();
  const all = emptyRow();
  let sessions = 0;
  for (const file of files) {
    addInto(all, file.all);
    sessions += Number(file.sessions) || 0;
    for (const day of file.days ?? []) {
      let dayRow = days.get(day.date);
      if (dayRow === void 0) {
        dayRow = { date: day.date, ...emptyRow(), slots: new Map() };
        days.set(day.date, dayRow);
      }
      addInto(dayRow, day);
      for (const slot of day.slots ?? []) {
        let slotRow = dayRow.slots.get(slot.slot);
        if (slotRow === void 0) {
          slotRow = { slot: slot.slot, ...emptyRow(), models: new Map() };
          dayRow.slots.set(slot.slot, slotRow);
        }
        addInto(slotRow, slot);
        for (const entry of slot.models ?? []) {
          let modelRow = slotRow.models.get(entry.model);
          if (modelRow === void 0) {
            modelRow = { model: entry.model, ...emptyRow() };
            slotRow.models.set(entry.model, modelRow);
          }
          addInto(modelRow, entry);
        }
      }
    }
    for (const entry of file.models ?? []) {
      let modelRow = models.get(entry.model);
      if (modelRow === void 0) {
        modelRow = { model: entry.model, ...emptyRow() };
        models.set(entry.model, modelRow);
      }
      addInto(modelRow, entry);
    }
  }
  const round = (bucket) => ({
    ...bucket,
    cost: money(bucket.cost),
    costInput: money(bucket.costInput),
    costOutput: money(bucket.costOutput),
    costCache: money(bucket.costCache)
  });
  const sortedDays = [...days.values()].sort((left, right) => (left.date < right.date ? -1 : 1));
  return {
    format: FORMAT,
    updatedAt: at,
    currency: 'CNY',
    sessions,
    firstDay: sortedDays.length > 0 ? sortedDays[0].date : null,
    lastDay: sortedDays.length > 0 ? sortedDays[sortedDays.length - 1].date : null,
    machines: files
      .filter((file) => typeof file.machine === 'string' && file.machine !== '')
      .map((file) => ({
        machine: file.machine,
        sessions: Number(file.sessions) || 0,
        firstDay: file.firstDay ?? null,
        lastDay: file.lastDay ?? null,
        syncedAt: typeof file.syncedAt === 'string' ? file.syncedAt : null,
        total: Number(file.all?.total) || 0,
        cost: money(file.all?.cost)
      }))
      .sort((left, right) => (left.machine < right.machine ? -1 : 1)),
    days: sortedDays
      .map((day) => ({
        ...round(day),
        slots: [...day.slots.values()]
          .sort((left, right) => left.slot - right.slot)
          .map((slot) => ({
            ...round(slot),
            models: [...slot.models.values()].sort((left, right) => right.total - left.total).map(round)
          }))
      })),
    models: [...models.values()].sort((left, right) => right.total - left.total).map(round),
    all: round(all)
  };
}

/** Derived files are machine-read and human-browsed on the web: no indentation, one record per line. */
/**
 * Split the summed body into the small readable root and one detail file per month.
 * A month is ~30 lines and a few hundred KB at most, so it stays bounded as years pile up.
 */
export function splitTotal(total) {
  const byMonth = new Map();
  for (const day of total.days ?? []) {
    const month = String(day.date).slice(0, 7);
    const list = byMonth.get(month) ?? [];
    list.push(day);
    byMonth.set(month, list);
  }
  const months = [...byMonth.entries()]
    .sort((left, right) => (left[0] < right[0] ? -1 : 1))
    .map(([month, days]) => ({
      month,
      file: month + '.json',
      first: days[0].date,
      last: days[days.length - 1].date,
      count: days.length,
      text: renderRows({ format: TOTAL_FORMAT, month }, 'days', days)
    }));
  const root = {
    format: TOTAL_FORMAT,
    updatedAt: total.updatedAt,
    currency: total.currency,
    sessions: total.sessions,
    firstDay: total.firstDay,
    lastDay: total.lastDay,
    machines: total.machines,
    months: months.map(({ month, file, first, last, count }) => ({ month, file, first, last, days: count })),
    models: total.models,
    all: total.all
  };
  // The root is the file people actually open in the web UI: a header line plus one
  // record per line, so it stays readable and a change touches exactly one line.
  const rootText = renderSections(
    { format: root.format, updatedAt: root.updatedAt, currency: root.currency, sessions: root.sessions, firstDay: root.firstDay, lastDay: root.lastDay },
    [['machines', root.machines], ['months', root.months], ['models', root.models]],
    [['all', root.all]]
  );
  return { root, rootText, months };
}

/** Like renderRows but with several one-record-per-line arrays, for the index file. */
function renderSections(header, arrays, singles) {
  const head = Object.entries(header).map(([key, value]) => JSON.stringify(key) + ':' + JSON.stringify(value)).join(',');
  const parts = arrays.map(([name, rows]) =>
    JSON.stringify(name) + ':[' + rows.map((row) => '\n  ' + JSON.stringify(row)).join(',') + '\n]');
  return '{' + head + ',' + (singles === void 0 ? parts : parts.concat(singles.map(([name, value]) => JSON.stringify(name) + ':' + JSON.stringify(value)))).join(',') + '\n}\n';
}

function writeTextAtomic(file, text) {
  const tmp = file + '.tmp';
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, file);
  } catch {
    writeFileSync(file, text, 'utf8');
  }
}

function writeJson(file, value) {
  writeTextAtomic(file, JSON.stringify(value) + '\n');
}

/** True when the file already holds exactly this text, so a repeat sync writes nothing. */
function sameText(file, text) {
  try {
    return readFileSync(file, 'utf8') === text;
  } catch {
    return false;
  }
}

/**
 * Render { ...header, [arrayName]: [...] } with one array element per line: a whole month
 * is ~30 lines, so a day that changed shows up as one changed line in the web diff.
 */
function renderRows(header, arrayName, rows) {
  const head = Object.entries(header).map(([key, value]) => JSON.stringify(key) + ':' + JSON.stringify(value));
  const body = rows.map((row) => '  ' + JSON.stringify(row)).join(',\n');
  return '{' + head.join(',') + ',' + JSON.stringify(arrayName) + ':[\n' + (body === '' ? '' : body + '\n') + ']\n}\n';
}

/** One git command in the clone; a non-zero exit becomes an Error carrying git's own text. */
function git(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error !== null && error !== void 0) {
        const detail = String(stderr ?? '').trim() || String(error.message ?? error);
        reject(new Error('git ' + args.join(' ') + ' 失败：' + detail));
        return;
      }
      resolve(String(stdout ?? ''));
    });
  });
}

/** The last recorded day: what the commit subject and the panel report quote. */
function latestOf(body) {
  const days = body.days ?? [];
  return days.length > 0 ? days[days.length - 1] : { date: null, total: 0, calls: 0, cost: 0 };
}

/**
 * Which porcelain lines actually block a sync: anything tracked that changed, plus an
 * untracked file sitting exactly where this sync writes. Finder's .DS_Store used to stop a
 * whole sync; it has no business doing that.
 */
export function blockingChanges(statusText, machine) {
  const writtenHere = (path) => path === 'total.json' || path === 'machines/' + machine + '.json' || path.startsWith('days/');
  const blocked = [];
  for (const line of statusText.split('\n')) {
    if (line.trim() === '') continue;
    const code = line.slice(0, 2);
    const path = line.slice(3).split(' -> ').pop();
    if (code !== '??') blocked.push(path);
    else if (writtenHere(path)) blocked.push('未跟踪但会挡住写入：' + path);
  }
  return blocked;
}

/** Local commits not yet on the upstream branch; a clone without an upstream counts as 0. */
async function unpushedCount(repo) {
  try {
    return Number((await git(['rev-list', '--count', '@{u}..HEAD'], repo)).trim()) || 0;
  } catch {
    return 0;
  }
}

/**
 * Push with retries. The remote has been observed to drop a single push with a transient
 * 500; commits stay local in that case and the next sync must still push them, so a flaky
 * attempt no longer loses a sync. A real failure (auth, branch) dies on the first try.
 */
async function pushWithRetry(repo, attempts = 3, baseDelayMs = 2000) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await git(['push', 'origin', 'HEAD'], repo);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
    }
  }
  throw lastError;
}

/**
 * Write this machine's file, rebuild total.json, then commit and push. Nothing is
 * written before the clone is known to be clean: a dirty worktree, a diverged branch or
 * a failed push all end as an Error whose message the panel shows verbatim.
 */
export async function syncHistory({ repo, machine, body, log }) {
  if (!existsSync(repo)) throw new Error('历史仓库不存在：' + repo + '（先克隆到该路径，或改 ~/.dsh/dsh-token-cost/history.json）');
  await git(['rev-parse', '--git-dir'], repo);
  const before = await unpushedCount(repo);
  await git(['fetch', 'origin'], repo);
  const blocked = blockingChanges(await git(['status', '--porcelain'], repo), machine);
  if (blocked.length > 0) throw new Error('仓库有未提交改动，先处理再同步：' + blocked.slice(0, 3).join(' / '));
  const pulled = (await git(['pull', '--ff-only'], repo)).trim();
  if (typeof log === 'function') log(pulled);

  const machinesDir = join(repo, 'machines');
  mkdirSync(machinesDir, { recursive: true });
  const machineFile = join(machinesDir, machine + '.json');
  const previous = readJson(machineFile);
  const unchanged = previous !== null && JSON.stringify(dataOf(previous)) === JSON.stringify(dataOf(body));
  if (unchanged) body.syncedAt = typeof previous.syncedAt === 'string' ? previous.syncedAt : body.syncedAt;
  else writeJson(machineFile, body);

  const files = [];
  for (const name of readdirSync(machinesDir).sort()) {
    if (!name.endsWith('.json')) continue;
    const file = readJson(join(machinesDir, name));
    if (file === null) throw new Error('machines/' + name + ' 不是合法 JSON，先修好再同步');
    if (Number(file?.format) !== FORMAT) throw new Error('machines/' + name + ' 是 format ' + String(file?.format) + '，这台插件只认 format ' + FORMAT + '：把那台电脑的插件更新到最新版再同步一次');
    files.push(file);
  }
  const total = totalBody(files, body.syncedAt);
  const { rootText, months } = splitTotal(total);
  const daysDir = join(repo, 'days');
  mkdirSync(daysDir, { recursive: true });
  const keep = new Set(months.map((month) => month.file));
  for (const name of readdirSync(daysDir)) {
    if (name.endsWith('.json') && !keep.has(name)) rmSync(join(daysDir, name));
  }
  // Detail files first: the root index is only true once the months it lists are on disk.
  for (const month of months) {
    const shard = join(daysDir, month.file);
    if (!sameText(shard, month.text)) writeTextAtomic(shard, month.text);
  }
  const totalFile = join(repo, 'total.json');
  if (!sameText(totalFile, rootText)) writeTextAtomic(totalFile, rootText);

  // Only our own paths: an unrelated untracked file must not make git commit with nothing staged.
  const staged = (await git(['status', '--porcelain', '--', 'machines/' + machine + '.json', 'total.json', 'days/'], repo)).trim();
  if (staged === '' && before === 0) {
    return { changed: false, machine, repo, syncedAt: body.syncedAt, latest: latestOf(body), all: body.all };
  }
  const latest = latestOf(body);
  // An orphan push (a previous run committed but the push failed) reaches here with nothing
  // new to commit, and a bare `git commit` would die with "nothing to commit".
  if (staged !== '') {
    await git(['add', '--', 'machines/' + machine + '.json', 'total.json', 'days/'], repo);
    await git(['commit', '-m', machine + ': ' + (latest.date ?? '—') + ' 同步（当天 ¥' + money(latest.cost).toFixed(4) + '，累计 ¥' + money(body.all.cost).toFixed(4) + '）'], repo);
  }
  // The server has been observed to drop a single push with a transient 500; the commits
  // stay local and the next sync must still push them (that is the before > 0 branch above),
  // so one flaky attempt no longer loses a sync.
  await pushWithRetry(repo);
  const commit = (await git(['rev-parse', '--short', 'HEAD'], repo)).trim();
  return { changed: true, commit, machine, repo, syncedAt: body.syncedAt, latest, all: body.all };
}
