import { readFileSync, statSync } from 'node:fs';

/**
 * 评审会账本读取器
 *
 * 「评审会」插件每发一次模型调用，就往 `~/.dsh/dsh-model-panel/usage.jsonl`
 * 追加一行 JSON。这个模块只做两件事：
 *   1. 从上次读到的字节位置继续读，只吃完整的行；
 *   2. 把每行折成与会话日志同形的事件，交给调用方的 fold。
 *
 * 设计前提：这台机器可能根本没装评审会。所以每一次失败都必须静默，
 * 游标也要保持原样（下次再试），绝不能把用量面板本身拖坏。
 */

/** 一行账本 → 一条 assistant/message 事件；没有用量返回 null。 */
export function panelEvent(entry) {
  if (entry === null || typeof entry !== 'object') return null;
  const inputTokens = Math.max(0, Math.round(Number(entry.inputTokens) || 0));
  const outputTokens = Math.max(0, Math.round(Number(entry.outputTokens) || 0));
  const cacheReadTokens = Math.max(0, Math.round(Number(entry.cacheReadTokens) || 0));
  const cacheWriteTokens = Math.max(0, Math.round(Number(entry.cacheWriteTokens) || 0));
  if (inputTokens === 0 && outputTokens === 0 && cacheReadTokens === 0 && cacheWriteTokens === 0) return null;
  return {
    type: 'assistant/message',
    time: Number.isFinite(entry.at) ? entry.at : Date.now(),
    data: {
      usage: {
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens
      },
      message: {
        source: {
          model: typeof entry.model === 'string' ? entry.model : '',
          provider: typeof entry.provider === 'string' ? entry.provider : ''
        }
      }
    }
  };
}

/**
 * 把账本里新增的完整行喂给 fold。
 *
 * @param path 账本路径；不存在时什么也不做。
 * @param cursor 上次的位置 `{ device, inode, offset }`。
 * @param fold 接收一条事件的回调；抛错会被吞掉并继续下一行。
 * @returns 新的游标（永远返回一个对象，调用方直接替换即可）。
 */
export function foldNewPanelLines({ path, cursor, fold, sessionId = 'panel' }) {
  const previous = cursor !== null && typeof cursor === 'object'
    ? { device: cursor.device ?? null, inode: cursor.inode ?? null, offset: Number(cursor.offset) || 0 }
    : { device: null, inode: null, offset: 0 };

  let info;
  try {
    info = statSync(path);
  } catch {
    return previous;
  }
  if (!info.isFile()) return previous;

  let current = previous;
  // 换了文件（重新安装、手动删过）或文件变短：从头读。
  if (info.dev !== current.device || info.ino !== current.inode || info.size < current.offset) {
    current = { device: info.dev, inode: info.ino, offset: 0 };
  }
  if (info.size === current.offset) return current;

  let buffer;
  try {
    buffer = readFileSync(path);
  } catch {
    return current;
  }

  const chunk = buffer.subarray(current.offset).toString('utf8');
  // 最后一行可能正在写：只处理到最后一个换行为止，余下的字节下次再读。
  const lastNewline = chunk.lastIndexOf('\n');
  if (lastNewline < 0) return current;
  const complete = chunk.slice(0, lastNewline + 1);

  for (const line of complete.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const event = panelEvent(entry);
    if (event === null) continue;
    try {
      fold(event, sessionId);
    } catch {
      // 单个事件折叠失败不能挡住后面的行。
    }
  }

  return { device: current.device, inode: current.inode, offset: current.offset + Buffer.byteLength(complete, 'utf8') };
}
