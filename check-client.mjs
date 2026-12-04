// client.js 冒烟检查：模块必须能被模块加载器装载、factory 能执行完并导出 { inject, apply }。
// 面板整体消失（侧栏没有 Token 用量）就是这里失败——语法错误 node --check 有时看不出来，
// 因为 client.js 是 UMD 包装的一段表达式，必须真的执行一遍。

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let failures = 0;
const assert = (condition, label) => {
  if (condition) { console.log('ok  ' + label); return; }
  failures += 1;
  console.log('FAIL ' + label);
};

const src = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
let captured = null;
const sandbox = { window: { __ModuleLoader__: { load(options) { captured = options; } } }, console };
let loadError = null;
try {
  vm.runInNewContext(src, sandbox, { filename: 'client.js' });
} catch (error) {
  loadError = error;
}
assert(loadError === null, 'client.js 能被装载' + (loadError === null ? '' : '：' + loadError.message));
assert(captured !== null && captured.id === '@local/dsh-token-stats', 'id 与插件名一致');
assert(captured !== null && typeof captured.factory === 'function', '提供了 factory');

const reactStub = {
  createElement: () => null,
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  createContext: () => ({ Provider: () => null }),
  useContext: () => null,
  Fragment: 'fragment'
};
let exported = null;
let factoryError = null;
try {
  exported = captured.factory((name) => {
    if (name === 'react') return reactStub;
    throw new Error('意料之外的依赖：' + name);
  });
} catch (error) {
  factoryError = error;
}
assert(factoryError === null, 'factory 执行完' + (factoryError === null ? '' : '：' + factoryError.message));
assert(exported !== null && typeof exported.apply === 'function' && Array.isArray(exported.inject), '导出 { inject, apply }');

console.log(failures === 0 ? 'client 冒烟通过' : failures + ' 项失败');
process.exit(failures === 0 ? 0 : 1);
