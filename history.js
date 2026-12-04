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
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';

/** Bumped whenever the shape below changes; a machine file of another shape is refused, not guessed at. */
export const FORMAT = 2;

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

/** One row: token counters of the token ledger plus the CNY total of the cost ledger. */
function row(bucket, costBucket) {
  return { ...counters(bucket), cost: money(costBucket?.total) };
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
/**
 * Read the repository back for the panel's 总账 view: read-only, no git call, no write.
 * Only the cheap aggregates come back (day, model, machine) - the half-hour rows stay in
 * the file, this view has no use for them.
 */
export function readRepoSummary({ repo }) {
  const unavailable = (reason) => ({ available: false, reason, repo });
  if (!existsSync(repo)) return unavailable('仓库还没克隆到这台电脑：' + repo);
  const totalFile = join(repo, 'total.json');
  if (!existsSync(totalFile)) return unavailable('还没有 total.json：先在任意一台电脑上点一次「同步到仓库」');
  const total = readJson(totalFile);
  if (total === null) return unavailable('total.json 不是合法 JSON');
  if (Number(total?.format) !== FORMAT) {
    return unavailable('total.json 是 format ' + String(total?.format) + '，插件只认 format ' + FORMAT + '：把插件更新到最新版');
  }
  const days = (total.days ?? []).map((day) => ({
    date: day.date,
    total: Number(day.total) || 0,
    cost: money(day.cost)
  }));
  const lastDate = days.length > 0 ? days[days.length - 1].date : null;
  // Seven calendar days back from the newest day in the ledger, day-of-month arithmetic
  // clamped at 1: a month boundary would need a real date, and the label already says 近 7 天.
  const weekStart = lastDate === null ? null : lastDate.slice(0, 8) + pad2(Math.max(1, Number(lastDate.slice(8, 10)) - 6));
  const inWeek = weekStart === null ? [] : days.filter((day) => day.date >= weekStart);
  const machinesDir = join(repo, 'machines');
  const machines = [];
  if (existsSync(machinesDir)) {
    for (const name of readdirSync(machinesDir).sort()) {
      if (!name.endsWith('.json')) continue;
      const file = readJson(join(machinesDir, name));
      if (file === null) continue;
      machines.push({
        machine: typeof file.machine === 'string' ? file.machine : name.replace(/\.json$/, ''),
        sessions: Number(file.sessions) || 0,
        firstDay: file.firstDay ?? null,
        lastDay: file.lastDay ?? null,
        syncedAt: typeof file.syncedAt === 'string' ? file.syncedAt.slice(0, 16).replace('T', ' ') : null,
        total: Number(file.all?.total) || 0,
        cost: money(file.all?.cost)
      });
    }
  }
  machines.sort((left, right) => right.total - left.total);
  const sumOf = (rows) => ({
    total: rows.reduce((acc, row) => acc + row.total, 0),
    cost: money(rows.reduce((acc, row) => acc + row.cost, 0))
  });
  return {
    available: true,
    repo,
    updatedAt: typeof total.updatedAt === 'string' ? total.updatedAt.slice(0, 16).replace('T', ' ') : null,
    firstDay: days.length > 0 ? days[0].date : null,
    lastDay: lastDate,
    dayCount: days.length,
    all: sumOf(days),
    week: sumOf(inWeek),
    days: days.slice(-14),
    models: (total.models ?? []).map((model) => ({ model: model.model, total: Number(model.total) || 0, cost: money(model.cost) })),
    machines
  };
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
}

const emptyRow = () => ({ input: 0, output: 0, cache: 0, total: 0, calls: 0, cost: 0 });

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
  const round = (bucket) => ({ ...bucket, cost: money(bucket.cost) });
  return {
    format: FORMAT,
    updatedAt: at,
    currency: 'CNY',
    sessions,
    machines: files.map((file) => file.machine).filter((name) => typeof name === 'string').sort(),
    days: [...days.values()]
      .sort((left, right) => (left.date < right.date ? -1 : 1))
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

function writeJson(file, value) {
  const text = JSON.stringify(value, null, 2) + '\n';
  const tmp = file + '.tmp';
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, file);
  } catch {
    writeFileSync(file, text, 'utf8');
  }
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
 * Write this machine's file, rebuild total.json, then commit and push. Nothing is
 * written before the clone is known to be clean: a dirty worktree, a diverged branch or
 * a failed push all end as an Error whose message the panel shows verbatim.
 */
export async function syncHistory({ repo, machine, body, log }) {
  if (!existsSync(repo)) throw new Error('历史仓库不存在：' + repo + '（先克隆到该路径，或改 ~/.dsh/dsh-token-cost/history.json）');
  await git(['rev-parse', '--git-dir'], repo);
  await git(['fetch', 'origin'], repo);
  const dirty = (await git(['status', '--porcelain'], repo)).trim();
  if (dirty !== '') throw new Error('仓库有未提交改动，先处理再同步：' + dirty.split('\n').slice(0, 3).join(' / '));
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
  const totalFile = join(repo, 'total.json');
  if (JSON.stringify(readJson(totalFile)) !== JSON.stringify(total)) writeJson(totalFile, total);

  const staged = (await git(['status', '--porcelain'], repo)).trim();
  if (staged === '') {
    return { changed: false, machine, repo, syncedAt: body.syncedAt, latest: latestOf(body), all: body.all };
  }
  const latest = latestOf(body);
  await git(['add', '--', 'machines/' + machine + '.json', 'total.json'], repo);
  await git(['commit', '-m', machine + ': ' + (latest.date ?? '—') + ' 同步（当天 ¥' + money(latest.cost).toFixed(4) + '，累计 ¥' + money(body.all.cost).toFixed(4) + '）'], repo);
  await git(['push', 'origin', 'HEAD'], repo);
  const commit = (await git(['rev-parse', '--short', 'HEAD'], repo)).trim();
  return { changed: true, commit, machine, repo, syncedAt: body.syncedAt, latest, all: body.all };
}
