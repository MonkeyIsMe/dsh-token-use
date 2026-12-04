// Self-check for the history half:  node check-history.mjs
// Part A asserts the pure builders against a small synthetic ledger.
// Part B runs the real sync against a throwaway clone (temp bare origin) and asserts
// commit, push, total.json and idempotency — the parts the panel button depends on.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { machineBody, totalBody, syncHistory } from './history.js';

let failures = 0;
function assert(condition, label) {
  if (condition) {
    console.log('ok  ' + label);
    return;
  }
  failures += 1;
  console.log('FAIL ' + label);
}

function bucket(input, output, cache, total, calls) {
  return { input, output, cache, total, calls, peak: 0, offPeak: 0 };
}

// ── Part A: builders ───────────────────────────────────────────────────────
const ledger = {
  tokens: {
    days: new Map([
      ['2026-12-03', { ...bucket(10, 4, 6, 20, 2), models: new Map() }],
      ['2026-12-04', { ...bucket(100, 40, 60, 200, 3), models: new Map() }]
    ]),
    dayHours: new Map([
      ['2026-12-03T21', { ...bucket(10, 4, 6, 20, 2), models: new Map([['m-b', { ...bucket(10, 4, 6, 20, 2) }]]) }],
      ['2026-12-04T09', { ...bucket(40, 10, 20, 70, 1), models: new Map([['m-b', { ...bucket(40, 10, 20, 70, 1) }]]) }],
      ['2026-12-04T14', { ...bucket(60, 30, 40, 130, 2), models: new Map([['m-a', { ...bucket(60, 30, 40, 130, 2) }]]) }]
    ]),
    models: new Map([
      ['m-a', bucket(60, 30, 40, 130, 2)],
      ['m-b', bucket(50, 14, 26, 90, 3)],
      ['m-zero', bucket(0, 0, 0, 0, 0)]
    ]),
    all: bucket(110, 44, 66, 220, 5)
  },
  cost: {
    days: new Map([
      ['2026-12-03', bucket(0.1, 0.04, 0.06, 0.2, 2)],
      ['2026-12-04', bucket(1, 0.4, 0.6, 2, 3)]
    ]),
    dayHours: new Map([
      ['2026-12-03T21', { ...bucket(0.1, 0.04, 0.06, 0.2, 2), models: new Map([['m-b', { ...bucket(0.1, 0.04, 0.06, 0.2, 2) }]]) }],
      ['2026-12-04T09', { ...bucket(0.4, 0.1, 0.2, 0.7, 1), models: new Map([['m-b', { ...bucket(0.4, 0.1, 0.2, 0.7, 1) }]]) }],
      ['2026-12-04T14', { ...bucket(0.6, 0.3, 0.4, 1.3, 2), models: new Map([['m-a', { ...bucket(0.6, 0.3, 0.4, 1.3, 2) }]]) }]
    ]),
    models: new Map([
      ['m-a', bucket(0.6, 0.3, 0.4, 1.3, 2)],
      ['m-b', bucket(0.5, 0.14, 0.26, 0.9, 3)]
    ]),
    all: bucket(1.1, 0.44, 0.66, 2.2, 5)
  }
};

const body = machineBody({ ledger, tz: 'Asia/Shanghai', machine: 'unit-test' });
const sum = (list, key) => list.reduce((total, entry) => total + entry[key], 0);
assert(body.days.map((day) => day.date).join(',') === '2026-12-03,2026-12-04', 'A: days sorted, one row per date');
assert(body.days[1].total === 200 && body.days[1].cost === 2, 'A: day row carries tokens and CNY');
assert(body.days[1].hours.map((hour) => hour.hour).join(',') === '9,14', 'A: hours sparse and ascending');
assert(body.days[1].hours[1].models[0].model === 'm-a', 'A: hour carries its per-model split');
assert(body.models.map((entry) => entry.model).join(',') === 'm-a,m-b', 'A: zero-only models dropped, rest sorted by total');
assert(body.all.total === 220 && body.all.cost === 2.2, 'A: all-time row');
assert(sum(body.days, 'total') === body.all.total, 'A: days sum to the all-time row');
assert(
  body.days.every((day) => sum(day.hours, 'total') === day.total) &&
    Math.round(body.days.reduce((total, day) => total + sum(day.hours, 'cost'), 0) * 10000) / 10000 === body.all.cost,
  'A: hours sum to their day and to the all-time cost'
);

const other = JSON.parse(JSON.stringify(body));
other.machine = 'other-box';
const total = totalBody([body, other], '2026-12-04T12:00:00+08:00');
assert(total.machines.join(',') === 'other-box,unit-test', 'A: total lists machine names');
assert(total.days[1].total === 400 && total.all.total === 440, 'A: per-day and grand totals add up across machines');
assert(total.days[1].hours.length === 2, 'A: per-day hour rows are merged, not duplicated');
assert(total.models.length === 2, 'A: per-model rows add up');

// ── Part B: git round trip on a throwaway clone ─────────────────────────────
const root = mkdtempSync(join(tmpdir(), 'dsh-history-check-'));
try {
  const bare = join(root, 'origin.git');
  const clone = join(root, 'clone');
  execFileSync('git', ['init', '--bare', '-b', 'main', bare], { stdio: 'pipe' });
  execFileSync('git', ['clone', bare, clone], { stdio: 'pipe' });
  mkdirSync(join(clone, 'machines'), { recursive: true });
  const seed = { machine: 'other-box', days: [], models: [], all: { input: 0, output: 0, cache: 0, total: 5, calls: 0, cost: 0 } };
  writeFileSync(join(clone, 'machines', 'other-box.json'), JSON.stringify(seed, null, 2));
  execFileSync('git', ['-C', clone, 'add', '-A'], { stdio: 'pipe' });
  execFileSync('git', ['-C', clone, 'commit', '-m', 'seed'], { stdio: 'pipe' });
  execFileSync('git', ['-C', clone, 'push', 'origin', 'HEAD'], { stdio: 'pipe' });

  const first = await syncHistory({ repo: clone, machine: 'unit-test', body });
  assert(first.changed === true && typeof first.commit === 'string', 'B: first sync commits');
  const pushed = execFileSync('git', ['--git-dir', bare, 'show', 'main:machines/unit-test.json'], { encoding: 'utf8' });
  assert(JSON.parse(pushed).machine === 'unit-test', 'B: machine file reached the remote');
  const remoteTotal = JSON.parse(execFileSync('git', ['--git-dir', bare, 'show', 'main:total.json'], { encoding: 'utf8' }));
  assert(remoteTotal.machines.join(',') === 'other-box,unit-test', 'B: total.json sums every machine in the clone');
  assert(remoteTotal.all.total === 225, 'B: total.json grand total includes the other machine (220 + 5)');

  const again = JSON.parse(JSON.stringify(body));
  again.syncedAt = '2000-01-01T00:00:00+08:00';
  const second = await syncHistory({ repo: clone, machine: 'unit-test', body: again });
  assert(second.changed === false, 'B: unchanged data makes no commit');
  const committed = JSON.parse(readFileSync(join(clone, 'machines', 'unit-test.json'), 'utf8'));
  assert(committed.syncedAt === first.syncedAt, 'B: the original syncedAt is kept when nothing changed');

  const dirtyRepo = join(root, 'dirty');
  execFileSync('git', ['clone', bare, dirtyRepo], { stdio: 'pipe' });
  writeFileSync(join(dirtyRepo, 'total.json'), '{}');
  let refused = false;
  try {
    await syncHistory({ repo: dirtyRepo, machine: 'unit-test', body });
  } catch (error) {
    refused = String(error.message).includes('未提交改动');
  }
  assert(refused, 'B: a dirty worktree is refused with a readable message');

  let missing = false;
  try {
    await syncHistory({ repo: join(root, 'nope'), machine: 'unit-test', body });
  } catch (error) {
    missing = String(error.message).includes('历史仓库不存在');
  }
  assert(missing, 'B: a missing clone is refused with a readable message');
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log(failures === 0 ? 'all history checks passed' : failures + ' check(s) failed');
process.exit(failures === 0 ? 0 : 1);
