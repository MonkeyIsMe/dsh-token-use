// 评审会账本读取器自检：node check-panel-ledger.mjs
//
// 这份账本是「评审会」插件写给用量面板的接口。它必须做到：
//   - 增量：已经折过的行不再折；
//   - 只吃完整的行：正在写的半行留到下一次；
//   - 静默：没有文件 / 坏行 / 空用量都不抛错；
//   - 换文件后从头读（重装插件、手动删过账本）。
import { appendFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { foldNewPanelLines, panelEvent } from './panel-ledger.js';

let failures = 0;
let checks = 0;
const ok = (condition, label, detail) => {
  checks += 1;
  if (condition) return;
  failures += 1;
  console.log(`FAIL ${label}${detail === void 0 ? '' : `\n     ${detail}`}`);
};
const section = (title) => console.log(`\n${title}`);

const dir = mkdtempSync(join(tmpdir(), 'panel-ledger-'));
const file = join(dir, 'usage.jsonl');

const line = (overrides = {}) => `${JSON.stringify({
  at: Date.parse('2026-12-05T10:30:00+08:00'),
  meeting: 'm1',
  run: 'r1',
  seat: 's1',
  seatAlias: '评审A',
  kind: 'independent',
  provider: 'deepseek-account',
  model: 'deepseek-v4-pro',
  inputTokens: 1200,
  outputTokens: 300,
  cacheReadTokens: 800,
  cacheWriteTokens: 0,
  reasoningTokens: 0,
  ms: 4000,
  ttftMs: 500,
  tokPerSec: 60,
  ok: true,
  ...overrides
})}\n`;

try {
  section('1. 没有文件时不抛错');

  let cursor = { device: null, inode: null, offset: 0 };
  const events = [];
  const collect = (event) => events.push(event);

  cursor = foldNewPanelLines({ path: file, cursor, fold: collect });
  ok(events.length === 0, '文件不存在时一条都不折');
  ok(cursor.offset === 0, '游标保持 0');

  section('2. 增量读取');

  writeFileSync(file, line() + line({ seat: 's2', seatAlias: '反方C', model: 'GLM', outputTokens: 500 }));
  cursor = foldNewPanelLines({ path: file, cursor, fold: collect });
  ok(events.length === 2, `两行折成两个事件（实际 ${events.length}）`);
  const first = events[0];
  ok(first.type === 'assistant/message', '事件类型是 assistant/message');
  ok(first.data.usage.inputTokens === 1200, '输入 token 对');
  ok(first.data.usage.outputTokens === 300, '输出 token 对');
  ok(first.data.usage.cacheReadTokens === 800, '缓存读 token 对');
  ok(first.data.usage.totalTokens === 2300, 'totalTokens 是三项之和');
  ok(first.data.message.source.model === 'deepseek-v4-pro', '模型取自 source.model');
  ok(first.data.message.source.provider === 'deepseek-account', 'provider 也带上了');
  ok(first.time === Date.parse('2026-12-05T10:30:00+08:00'), '时间取自 at');
  ok(events[1].data.message.source.model === 'GLM', '第二行模型是 GLM');

  cursor = foldNewPanelLines({ path: file, cursor, fold: collect });
  ok(events.length === 2, '没有新行时不再折叠');

  section('3. 半行留到下一次');

  appendFileSync(file, '{"at":1,"model":"Qwen","inputTokens":10');
  const before = events.length;
  cursor = foldNewPanelLines({ path: file, cursor, fold: collect });
  ok(events.length === before, '半行不折');
  ok(cursor.offset > 0, '已读部分前移了游标');

  appendFileSync(file, ',"outputTokens":20}\n');
  cursor = foldNewPanelLines({ path: file, cursor, fold: collect });
  ok(events.length === before + 1, '补全后折一次');
  ok(events[events.length - 1].data.message.source.model === 'Qwen', '补全折的是那半行');

  section('4. 坏行与空用量');

  appendFileSync(file, '这不是 JSON\n');
  appendFileSync(file, JSON.stringify({ at: 2, model: 'X' }) + '\n');
  appendFileSync(file, line({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }) + '\n');
  const beforeBad = events.length;
  cursor = foldNewPanelLines({ path: file, cursor, fold: collect });
  ok(events.length === beforeBad, '坏行和空用量都不折');
  ok(cursor.offset > 0, '坏行也推进游标，不会卡死');

  section('5. fold 抛错不影响后续');

  const survivors = [];
  const throwing = (event) => {
    if (event.data.message.source.model === 'boom') throw new Error('fold 炸了');
    survivors.push(event);
  };
  appendFileSync(file, line({ model: 'boom' }) + '\n' + line({ model: 'after' }) + '\n');
  foldNewPanelLines({ path: file, cursor, fold: throwing });
  ok(survivors.some((event) => event.data.message.source.model === 'after'), '抛错之后的行照样折');

  section('6. 换文件从头读');

  writeFileSync(file, line({ model: 'fresh', inputTokens: 5, outputTokens: 5 }) + '\n');
  const fresh = [];
  const cursor2 = foldNewPanelLines({ path: file, cursor, fold: (event) => fresh.push(event) });
  ok(fresh.length === 1, '文件变短后从头读');
  ok(fresh[0].data.message.source.model === 'fresh', '读到的是新内容');
  ok(cursor2.offset === statSync(file).size, '新游标指向文件末尾');

  section('7. panelEvent 的边界');

  ok(panelEvent(null) === null, 'null 返回 null');
  ok(panelEvent({ model: 'x' }) === null, '没有用量返回 null');
  ok(panelEvent({ inputTokens: -5, outputTokens: 3.7 }).data.usage.outputTokens === 4, '小数四舍五入');
  ok(panelEvent({ inputTokens: -5, outputTokens: 3 }).data.usage.inputTokens === 0, '负数被夹到 0');
  ok(panelEvent({ model: 42, outputTokens: 1 }).data.message.source.model === '', '非字符串模型名退化成空串');
  ok(panelEvent({ outputTokens: 1 }).time <= Date.now(), '缺 at 时用当前时间');

  console.log(`\n检查 ${checks} 项，失败 ${failures} 项`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) process.exit(1);
console.log('全部通过。');
