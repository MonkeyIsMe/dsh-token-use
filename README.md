# dsh-token-use · DSH Token 用量面板

DSH（DeepSeek Harness）插件 **`@local/dsh-token-stats` v1.7.3**，在设置里新增一个「Token 用量」面板：
**按天 / 按半小时**的用量图表，加上**全时段按模型**的总览。

数据全部来自**本机 DSH 的会话日志**，不联网、不上传、不依赖任何外部服务。

---

## 面板显示什么

| 区块 | 内容 |
|---|---|
| 顶部统计卡 | 近 7 天 / 单日最多 / 单日最少 / 全部时间 / 日均（全部时间 {days} 天）共 5 项（「今日」「调用次数」已移除）；五项排在**同一条**摘要轨道里、用竖线分隔，而不是五个并排的方框；轨道在放得下 5 列（面板宽 ≥840px）时显式五等分（`repeat(5,minmax(0,1fr))`——auto-fit 在部分 Chromium 引擎的宽屏下会把全部余量塞进最后一列，前 4 格停在 168px），更窄仍按 auto-fit 换行 |
| 近 7 天 | **图和表各占自己的整行**：面板自身宽度 ≥900px 时依次为「今日半小时折线图 → 近 7 天柱状图 → 各时段 × 模型（合计）表 → 每日 × 模型（合计）表 → 按模型 → 总览 → 各时段」，**图在上、表在下**，每块一整行，不并排也不叠在侧栏，两张折线图按面板宽度等比缩放（CSS 上限 320px），柱状图另限高 200–230px；按模型与总览是整行表格，模型名列占 34%、数字列均分剩余宽度，分享条撑满名称列，「次数」列已从按模型与总览两张表移除（账本 `calls` 字段保留）。更窄退回单列。合计行的金额与百分比只在单元格装不下时才换行，任何面板宽度下都不会被省略号切掉数据。断点量的是**面板宽度**（`@container`）而不是窗口宽度——设置页左边有侧栏，窗口 1440 时面板只剩 ~1136，按窗口断点会把两栏塞进放不下表格的宽度。矩阵首列与合计列定宽、模型列平分剩余，列头折两行（完整模型名在 `title` 里），合计行的百分比另起一行；表格字号按面板宽度分档（≤1240px 用 11px，≤820px 再降一档），因此任何宽度下既不出横向滚动条、也不会用省略号藏掉数据。日期列显示 `月-日 周X`（年份在卡右上角的日期区间里）。柱状图开了 **fill 模式**：左列卡片的高度由右列两张卡撑起来，图用 `ResizeObserver` 量出自己那份剩余高度，按同一像素比重建 viewBox 把柱子拉长填满（均匀缩放，刻度文字不拉伸，svg `height:100%` 不会反向把卡片顶高），卡底只剩内边距 |
| 费用 | 「Token 用量」卡片内部的第二个分段（`[Token 用量 | 费用]`，同一组件、同布局），数值按**官方牌价**折算成 CNY：host 端 `impl.js` 读官方价格文档（随包快照 `<profile>/node_modules/dsh-claude-style/lib/prices.json` 与每日刷新的 `~/.dsh/cache/dsh-claude-style/prices.json`，取 `updatedAt` 较新的那份），按官方链路查价：模型 id（去 provider 前缀、转小写）→ `aliases` 别名 → `catalogCny`（CNY/百万）→ `catalog`（USD/百万 × `usdToCny`），含官方那套 `-high/-flex/-256k` 后缀剥离；高峰/平峰只按文档自带的 `schedule`（UTC 周一~五 01–04、06–10 为高峰，周末与中国节假日为平峰）判定。输入走 cacheMiss、缓存读/写走 cacheHit、输出走 output，逐事件累加。本机 provider 的模型名（csu 的 `DeepSeek`/`Qwen` 等）由随仓库的 `prices.overrides.json` 映射到官方 id 或直接给一条 CNY 费率，本机私有覆盖写 `~/.dsh/dsh-token-cost/prices.local.json`（优先级最高；旧路径 `~/.dsh/dsh-claude-style/prices.local.json` 仍兼容）。summary 带 `cost` 字段（与 token 账本同结构，calls 保留原值）；client 端用 `FmtContext` 在两种模式间切换 `formatTokens`/`formatCny`。没命中任何价目的模型计 ¥0，`node check-pricing.cjs` 会列出本机每个模型解析到的费率。统计口径与官方账单对齐：除 `assistant/message` 外还计入 `compaction/summary`（上下文压缩旁路调用，自带 model+usage）；自动标题调用（`session/title-llm-request`）响应不落日志、无法计入，单日偏差 ≤¥0.01 |
| 今日半小时 | 今天 0:00–23:30 共 48 个半小时时段的分布。折线图独占一整行（品牌色总量线 + 各模型线（今日有记录的模型按量取前 7）、红色虚线 = 全部时间同时段半小时日均、峰值时段标注），下方「各时段 × 模型」表（按小时口径）另占一整行；另有「一天中各小时的累计」（hourOfDayAll）与半小时版（halfOfDayAll） |
| 全时段 | 从第一份日志到现在的总计，以及**按模型**的排行榜（allTimeByModel） |
| 缓存命中率 | 「按模型」与「总览」两张表的「缓存读取」单元格下方，用灰色小字显示**命中率 = 缓存读取 ÷（输入 + 缓存读取）**（表头悬停有同款说明）。上游不返回 `cacheReadTokens` 的模型显示「—」（只有 Qwen3.8-27B / deepseek-flash 的日志带该字段，DeepSeek 系与 GLM 没有）；「总览」合计行只把返回该字段的模型纳入求和，否则会被不报缓存的流量拉低。命中率始终取自 token 账本，切到「费用」分段时金额变 CNY、命中率数值不变 |
| 日均 | **全部时间 token 总量 ÷ 覆盖天数**：分母是「首份日志当天 → 今天（含）」的日历天数 `daysCovered`，与「一天中各小时」卡片同一口径；每日柱状图有两条虚线：红色 = **全部时间日均**（同一口径），紫色 = **近 7 天日均**（7 根柱子的均值）；两者数值几乎相同（历史不足一周）时只画红色一条 |
| 柱状图配色 | 每日柱按当天量分档上色：**token 14 档**（<50M 起每 50M 一档到 500M，再 500–1000 / 1000–1500 / 1500–2000 / ≥2000M，每档一色，图例一排 14 条；500M 以上的三档新色是粉 `#f783ac`、深蓝 `#1864ab`、亮紫 `#b197fc`）、**花费 7 档**（<¥300 / ¥300–500 / 500–800 / 1000–1500 / 1500–2000 / ≥¥2000，未动）。两套配色各自在 `TIER_COLORS.<scale>` 里；`check-tiers.cjs` 会算相邻档的 CIELAB 距离，token 最小 ΔE 22.1（新增三色对旧色与彼此的 ΔE 均 ≥27）、花费 38.8，低于 18 直接报错，改色不用人眼赌。图的左右留白已归零（没有 y 轴刻度文字，原本是死白），并让图借用卡片自己的 14px 内边距（负边距挂在 `ResizeObserver` 量的那一层，缩放比保持均匀）。**真正的空间在 viewBox**：它原本固定 720 单位宽，而元素是「卡宽 × ~230px」，`preserveAspectRatio` 只能按高度缩放，两侧各留了 ~170px 没画东西；fill 模式改为按实测宽高比放宽 viewBox（仍是 210 单位高，所以字号与柱高一个像素都没变）。绘图区**不铺满**：左右各留 15% 居中（`sidePad = viewBox 宽 × 15%`，两条日均线的标签贴在绘图区两端，不贴卡片描边），柱子每边 +10%（52.6px → 63.5px），柱区跨度 744px。卡片高度与整页高度零变化，无横向滚动、无内部滚动容器 |
| 状态行 | 已折叠会话数、待读队列、无法读取的日志数、扫描中/已完成、更新时间、时区 |

`allSince` 是第一份日志的时间戳，面板据此显示「统计起点」，并据此算出 `daysCovered`（`allSince` 未知时按 1 天处理，所以刚启动、还在补扫历史日志时日均会偏大，状态行显示「扫描中」）。

## 计费（CNY）怎么算

价目来自**官方价格文档**，不硬编码在本仓库里（所以换机器不会丢）：

| 来源 | 路径 | 说明 |
|---|---|---|
| 随包快照 | `<profile>/node_modules/dsh-claude-style/lib/prices.json` | dsh-claude-style 自带的上游快照 |
| 每日刷新 | `~/.dsh/cache/dsh-claude-style/prices.json` | 上游定时拉取，`source` 字段写明出处 |
| 本仓库映射 | `prices.overrides.json` | 把本机 provider 的模型名指到官方 id，或直接写一条 CNY 费率 |
| 本机私有覆盖 | `~/.dsh/dsh-token-cost/prices.local.json` | 优先级最高，不进仓库 |
| 兼容旧路径 | `~/.dsh/dsh-claude-style/prices.local.json` | 仍然读，但不再需要谁去生成它 |

官方快照之间取 `updatedAt` 较新的一份，但**晚于今天的 `updatedAt` 视为本机补丁哨兵**（只在没有可用快照时才用）——
否则谁把随包快照改成 `updatedAt: 2099-01-01` 就会把上游调价永久挡掉。查价链路与官方实现一致（见上表「费用」一行的说明）。
命中 `models` 的模型按文档 `schedule` 分高峰/平峰；只命中 `catalog` 的模型按同一个价（无峰谷）。

`prices.overrides.json` 两种写法（可混用）：

```json
{
  "aliases": { "deepseek": "deepseek-v4-pro", "qwen4-35b-a3b-fp8": "qwen4-35b-a3b" },
  "models": { "qwen": { "CNY": { "cacheMiss": 2.5, "cacheHit": 0.25, "output": 10 } } }
}
```

`cacheMiss` = 输入、`cacheHit` = 缓存读/写、`output` = 输出，单位元/百万 token；
要峰谷就写成官方的 `{ "CNY": { "offPeak": {…}, "peak": {…} } }`。

**峰谷不要手写**：插件只有文档自带的那一套 `schedule`（就是 DeepSeek 的北京时间周一~五 9:00–12:00、
14:00–18:00），手写一条峰谷行等于把别的模型按 DeepSeek 的时钟算峰谷。所以只有文档 `models` 里的条目
（`deepseek-flash`、`deepseek-v4-pro`）带真峰谷，命中 `catalog` 的模型一律用 `aliases` 指过去让文档定档。
另外几家菜单上的「高峰/低谷」是**套餐积分折扣**，不是按量牌价（Z.ai 周一~五每两小时半价、
小米 MiMo 00:00–08:00 北京 8 折），本插件按单一牌价计。

本仓库随包映射（每条官方出处都写在文件里的 `_sources`）：

| 本机/provider 模型名 | 指向 | 元/百万 token（未命中 / 缓存命中 / 输出） |
|---|---|---|
| `csu/DeepSeek`、`deepseek-v4-flash-free`、`deepseek-v4.1-flash-free` | `deepseek-flash` | 空闲 1 / 0.02 / 4，**高峰 2 / 0.04 / 8** |
| `csu/GLM` | `glm-5.3` | 10.08 / 1.872 / 31.68 |
| `csu/Qwen` | 本文件一条 CNY 行 | 2.5 / 0.25 / 10 |
| `Qwen3.8-27B`、`csu-qwen3.8-27b-q8` | 仓库自己的 `models["qwen3.8-27b"]` | 官方原始价 3.0528/0.612/12.2112 元每百万（平铺，无峰谷）；四台机器读同一行，不再由各机 `prices.local.json` 决定。两个写法在折叠时由 `names` 表并成 `Qwen3.8-27B` 一行（只改名字，不改价） |
| `Qwen4-35B-A3B-FP8` | `qwen4-35b-a3b` | 0.4318 / 0.0216 / 2.5907 |
| `hy4-flash-free` | `hy4-flash` | 0.504 / 0.0216 / 2.0232 |
| `mimo-v2.6-flash-free` | `mimo-v2.6-flash` | 1.008 / 0.0202 / 2.016 |
| `mimo-v2.5-free` | `mimo-v2.5` | 1.5618 / 0.0312 / 3.1235 |
| `neohorse-1-4B` | — | 开源权重（Apache-2.0），没有官方按量牌价，按未计价 ¥0 |

`-free` 不是官方后缀（`CATALOG_SUFFIXES` 里没有它），这些 id 只能靠上面的 alias 映射，
**别改成后缀剥离**：`deepseek-v4.1-flash-free` 剥成 `deepseek-v4.1-flash` 只命中 `catalog` 的单一牌价，
官方的峰谷就丢了。catalog 的 USD 牌价 × `usdToCny`(7.2) ≈ 官网国内价（Hy4 flash 官方 ¥0.5/0.02/2，
表里 `0.07 0.003 0.281` ×7.2 = 0.504/0.0216/2.0232）。

自检：`node check-pricing.cjs` —— 先用内置固定文档断言查价与峰谷逻辑，再打印本机 17 个模型解析到的费率
（未计价显示 unpriced），并断言本文件映射过的 id 一定解析得到、两个 DeepSeek `-free` 一定继承官方峰谷对。

与官方账单的**已知差异**（有意保留）：计入 `compaction/summary`（官方只计 `assistant/message` 与 `assistant/attempt`），所以会略高于官方账单；
官方对失败重试有抵扣、本插件没有（本机日志目前没有重试事件）；事件缺 `time` 时按当前时刻判峰谷（官方会丢弃该事件）；
文档 `schedule` 不可读时官方整份作废、不出金额，本插件回退到默认时刻表继续出金额。

**费用全是 ¥0 时**
先跑 `node check-pricing.cjs` 看是哪个模型 `unpriced`，再照上面那张表在 `prices.overrides.json` 里加一条
`aliases`（或费率行），顺手把官方出处写进 `_sources`，重载插件生效。私有覆盖
`~/.dsh/dsh-token-cost/prices.local.json` 优先于仓库，所以仓库里补的行只影响没有私有文件的那几台机器。

## 数据从哪来

- 源：`sessionQuery` 服务读到的**持久化会话日志**（`~/.dsh/sessions/**/session.v4.jsonl.zstd`，zstd 压缩的 JSONL）。
  插件不自己解压文件，而是通过 `sessionQuery` 读取，兼容 DSH 的日志演进。
- 折叠口径：每条记录里的 provider usage（input / output / cacheRead / cacheWrite / reasoning / calls）
  按**本地时区**归入「天」和「小时」两个桶；同时全量折叠一份**按模型**的账本。
- 热更新：`session/event` 事件进来时即时累加；未读过的会话进队列，做一次「精确读一次」的补录。
- 上限：单进程最多折叠 `MAX_SESSIONS = 5000` 份日志，每排一次语料清单至少间隔 `REFRESH_INTERVAL_MS = 15000` ms。

### 重启不再重扫：摘要缓存（`sessions-digest.json`）

折叠语料要先把每份日志解压：本机 981 份 / 591 MiB / 31.4 万个 zstd 帧 / 71.3 万行 JSON，
实测**单进程冷扫 49 秒**——面板刚打开时状态行的「扫描中」就是这段时间，而且每次 Host 进程重启都要重来一遍。

折叠本身很便宜，贵的是「解压 + 解析」。所以把这一步的产物缓存下来（`digest.js`）：

| 项 | 说明 |
|---|---|
| 文件 | `~/.dsh/dsh-token-cost/sessions-digest.json`（与 `history.json` 同目录），format 1，本机约 3.1 MiB |
| 每条存什么 | 会话 id → 这份日志的 `size` + `mtime`、折叠时它是否 live、以及这次收下的**用量行** `[时间, 模型, input, output, cacheRead, cacheWrite, total]`（本机 981 会话 / 6.5 万行） |
| 怎么用 | Host 启动读回；队列里每个会话先问 `reusable(entry, live, fingerprint)`，命中就把这些行**重放进同一个 `foldUsage()`**（与解日志那条路是同一个函数，不是第二套算法），跳过解压与解析 |
| 实测 | 冷扫 49.2s / 981 次解码 / 42 次轮询 → 热启 **1.5s / 0 次解码 / 1 次轮询**（981 份全部命中）；缓存重放不占「每次调用 24 份」的批次预算，所以一次轮询就能把整个积压排空 |
| 自检 | `node check-digest.mjs`；加 `--corpus` 再用真实 `~/.dsh/sessions` 跑冷/热对比 |

**只在三种情况下放弃缓存重解那一份日志**（都只影响性能，不影响数字——重放的行本来就是同一次折叠会算出的行）：

1. 日志的 `size` 或 `mtime` 与记录不符：说明它在本进程之外变过（另一个 Host 追加、格式迁移重写）；
2. 该会话现在是 live，或折叠时它就是 live（`session/event` 喂过事件）：活着的日志还会长，缓存里的行必然不完整；
3. 拿不到指纹（目录遍历失败）或会话目录名对不上 id：没有可比对的依据，一律重解。

指纹来自一次目录遍历（`<DSH_HOME>/sessions/*/*/`，本机 981 个会话约 0.2 秒，只 `stat` 不解压），
随语料清单（`REFRESH_INTERVAL_MS`）刷新。落盘是 temp + rename **原子替换**：
多个 Host 共用同一个 `DSH_HOME` 时只会互相覆盖成同样有效的副本；写失败只在 Host 日志里警告一次，面板数字不受影响（大不了下次重扫）。
已删除/归档的会话在保存时按最近一次非空语料清单剪掉；**删掉这个文件就等于回到今天的行为**（下次启动全量重扫），不会少一条数据。
summary payload 多了一个 `restored` 字段（本次从缓存重放的会话数），界面暂不渲染。

### 评审会（@local/dsh-model-panel）的用量也算进来

「评审会」插件每次让一个座位说话，都会往 `~/.dsh/dsh-model-panel/usage.jsonl` 追加一行：
时间、座位名、provider、模型、四类 token、耗时、tok/s、成败。本插件在每次取数前读一遍**新增的行**
（`panel-ledger.js`，按字节增量，只吃完整的行），折成与会话日志同一种事件交给同一个 `fold()`：

- 所以评审会的用量会出现在**今天/每日图、时段×模型、按模型明细、费用页**里，口径和普通对话完全一致；
- 它记在伪会话 id `panel` 下，面板底部的「n 个会话」会因此多 1 个（这是唯一可见的副作用）；
- 模型名直接用座位选的模型（如 `deepseek-v4-pro` / `GLM` / `Qwen`），费用按 `prices.overrides.json` 里
  对应费率算；没配费率的模型照旧算不出钱；
- **没有评审会插件时它什么都不做**：文件不存在就 `statSync` 失败返回，坏行跳过，整个读取器任何异常都
  不向外抛，所以换一台没装评审会的电脑，这个面板的行为和以前一模一样。

自检：`node check-panel-ledger.mjs`（29 项：不存在、增量、半行、坏行、fold 抛错、换文件、边界值）。

## 接口（跨端契约）

- 通道：`/dsh-token-usage`，端点 `summary` 与 `sync`。
- 路由：`POST /api/dsh-token-usage/summary`、`POST /api/dsh-token-usage/sync`（都挂在
  `ctx.connection.fetch.register` 上，所以自动继承 `/api` 的 Host/Origin 围栏与浏览器鉴权）。
- 响应：`{ ok: true, value: <summary|syncResult> }`，失败为 `{ ok: false, error: { code, message } }`，HTTP 500。
- `sync` 只被面板的「同步到仓库」按钮调用；`scanning` 期间它直接返回
  `token-usage/scanning`，不回退、不排队。
- sync 的返回：`{ changed, commit, machine, repo, syncedAt, latest, all }`；
  `changed: false` 表示数字没变、仓库里没有产生提交。

**summary 的字段**（Client 端读的全部内容）：

```
days[]          近 7 天，每天：{ key: 'YYYY-MM-DD', dow, input, output, cache, total, calls, models[] }
allTimeDays[]   全时段每天的同样结构（升序）
hours[]         今天 0..23 点：{ hour, input, output, cache, total, calls, models[] }（右列矩阵表用）
halfHours[]     今天 0..47 半小时时段：{ slot, input, output, cache, total, calls, models[] }（今日折线图用）
hourOfDayAll[]  全时段各小时的累计（同为 24 项）
halfOfDayAll[]  全时段各半小时时段的累计（同为 48 项，仅计数器，今日折线图对比线用）
today / week / allTime        { input, output, cache, total, calls }
byModel[]                    近 7 天按模型拆分
allTimeByModel[]             全时段按模型拆分（按 total 降序）
allSince                     第一份日志的时间戳（本地 epoch ms），无则 null
start                        向量起点
sessions / queued / unreadable / problem / scanning / updatedAt / timeZone   状态信息
```

## 组件与加载方式

```
package.json        name=@local/dsh-token-stats，dsh.client = { platform: 'web', immediately: true,
                    inject: ['@deepseek-ai/dsh-client-ui-settings', '...-settings-plugins'] }
cordis.patch.yml    Loader 补丁：insert 一条 id=dsh-token-stats 的 bundle
host.js             入口 shim，静态导出 inject = ['sessionQuery','connection','webServer']；
                    用 `./impl.js?v=Date.now()` 动态 import —— 让"原地改代码"能在重新激活时生效
impl.js             Host 半边：读日志、折叠、聚合、注册 Fetch 路由、按官方价目算费用（约 870 行）
client.js           Client 半边：设置页里的面板与图表（约 1770 行，其中布局 CSS 约 110 条规则）
locale/{zh,en}.json 面板文案
prices.overrides.json 本机模型名 → 官方价目的映射（随仓库走，见「计费」一节）
check-pricing.cjs 计费自检：node check-pricing.cjs
icon.svg            侧栏图标
```

## 安装（本机当时的方式）

1. 把本仓库目录放在任意固定路径，例如 `C:\Users\<用户名>\dsh-token-stats`。
2. 用 DSH 的 **plugin_manager**（bundle 方式）`install_bundle`，target 填该目录的**绝对路径**。
   本机是 `link:` 方式装的，源码目录直接生效；也可以复制目录后再装。
3. 重载/重启 DSH 后，设置页出现「Token 用量」。
4. 想改代码：编辑 `impl.js` / `client.js` 后在插件管理里重新安装（激活一次即可，不必重启 GUI —— 见 host.js 的 `?v=` 说明）。

## 换机器（另一台电脑）要注意的点

见 [ADAPT.md](./ADAPT.md)。

## 同步到仓库（手动按钮）

面板右上角有一个 **「同步到仓库」** 按钮，是唯一的同步触发方式：没有定时任务，也没有
后台写盘——不点它，仓库不会有任何改动。它一次做完 6 步（`history.js`）：

1. `git fetch` + `git status --porcelain`，只拦**真会挡路的**：已跟踪文件被改过、或未跟踪文件正好压在它要写的位置（`total.json`、`machines/<本机>.json`、`days/`）。Finder 的 `.DS_Store` 之类不再让同步失败；
2. `git pull --ff-only`；
3. 写 `machines/<机器名>.json`（数据没变则保留原 `syncedAt`，不产生改动）；
4. 从 `machines/*.json` 重算汇总：先写每月一个 `days/<YYYY-MM>.json`（一天一行），最后写根 `total.json`（目录 + 全部时间合计 + 机器索引）；
5. `git add` + `git commit`；
6. `git push origin HEAD`。

按钮状态：`正在扫描历史`（禁用，等全量账本扫完）→ `同步中…` → `已同步 <短号> · 当天 ¥x.xxxx`
或 `已是最新`；失败时按钮变红并把 git 原文显示在面板底部。

配置：`~/.dsh/dsh-token-cost/history.json`（不进任何仓库）

```json
{ "repo": "E:\\代码\\dsh\\repos\\dsh-token-cost-history", "machine": "csu-lab-402" }
```

- `repo` 缺省是 `$DSH_HOME` 旁边的 `repos/dsh-token-cost-history`；`machine` 缺省是主机名。
- 改 `impl.js` 只需重装/重载插件（`host.js` 的 `?v=` 会重新读它）；`history.js` 是普通静态
  导入、不带查询戳，改它要**重启一次 DSH** 才生效。
- 文件格式与「怎么加一台新电脑」写在那个仓库的 README 里。
- 汇总布局的格式版本是 `TOTAL_FORMAT = 3`（机器文件仍是 `FORMAT = 2`，没动）。读取端接受 format 2 与 3：
  别的机器还没更新插件时，它读不懂 format 3，会提示「把插件更新到最新版」——所以**先把每台电脑的插件更新完，再让任一台点一次同步**，
  仓库会自动转换；`machines/*.json` 是全量真相，转换期间不会丢数据。

**账本新增了两层**：`allDayHours` / `allDayHoursC`（全时段按「某天某小时」+ 模型，`fold()` 里
与 `allDays` 同处累加）。它们**不进 `aggregate()`**，所以面板每 10 秒轮询的 payload 大小与
渲染完全不变，只有同步按钮读它们。

**开机预热扫描**：`apply()` 末尾每 500 ms 调一次 `collect()`，把全量日志（本机 737 份，约
60–90 秒）读进内存后就停。它只读日志，不写任何文件——目的是让第一次点按钮时数字就是完整的；
没扫完时按钮是禁用的（`data.scanning`）。

## 已知边界

- 只统计**本机**日志；每台机器各自算各自的，跨机器的汇总靠 `dsh-token-cost-history` 里的
  `machines/*.json` 与 `total.json` + `days/<月份>.json`（由上面那个按钮生成；汇总是把 `machines/` 全量重新相加，不是增量累加）。
- 汇总拆成「根索引 + 每月一个明细文件」是为了让 GitLab 网页能看：根 3.7KB / 29 行，最大月文件约 290KB / 34 行（旧的单文件是 1.1MB / 4.4 万行，diff 一次动 4 万行）。`days/` 明细按月份增长，单文件体积不会跟着年份无限涨。
- 子会话日志开头的父会话前缀按 `inheritedEventCount` 裁掉（`seed()`），同一份用量不会被计费两次；
  因此手工全量解日志得到的数会比面板多约 0.5% token / 1% 调用次数。
- 面板的「48 天」是首末日跨度；仓库里的 `days` 只有有量的那几天（本机 39 行）。
- 面板第三个按钮 **「所有机器总账」** 是数据源开关（不是又一个页面）：打开后「Token 用量」和「费用」两页
  照旧，只是数字来自仓库。Host 侧 `readRepoFile()` 读根 `total.json` 并按 `months` 读 `days/`（不跑 git、
  不动本机账本；format 3 的机器页脚直接取根里的机器索引，不再解析 `machines/*.json`）。解析结果按
  `(mtime, ctime, size)` 缓存，文件没变重复打开不再读盘，`repoState()` 把它还原成账本形状交给同一个 `aggregate()`，所以卡片、今日半小时折线、
  每日柱状图、时段 × 模型、按模型明细与本机两页逐项一致（`check-history.mjs` Part D 对账）。
  数字只含各台电脑已经推上来的部分；路由 `POST /api/dsh-token-usage/repo`，打开开关时才读一次。
- 总账两页的最后多一张 **「各机器近 7 天用量趋势」**（费用页标题换成花费）：一台机器一条线，机器就是来源
  （本机 4 台：csu-lab-402 / zionyu-mac / opencode / opencode-win，机器数变了线条跟着变）。数据源是
  `machines/<机器>.json` 的**日行**（`days/` 明细把机器合并掉了，画不出每台一条线），
  `history.js` 的 `readMachineTrend({ repo, days })` 按 Host 传下来的日期键逐台对齐、缺的那天补 0，
  7 天合计为 0 的机器直接不上图（一条 0 线只会把纵轴压扁）。**日期键就是 `window().days`，也就是
  「近 7 天」柱状图那 7 根柱子的同一天键序列**——所以「各条线某天相加」恒等于柱状图当天的柱子，
  同一页不会出现两套「近 7 天」（`check-history.mjs` Part D3 就是这么对的，token 精确相等、CNY 容 0.02，
  因为每台各自 round 到 4 位小数再相加）。趋势走 `renderBody` 的第 8 个参数而不是塞进 `tokens`/`cost`
  里：那两套数据必须继续与本机两页逐字段同形（Part D2 逐字段比的就是它们）。图例每台后面灰字是这台
  机器 7 天合计，悬停看逐日数值。卡片只在 `data-trend="on"` 时把页脚让到第 11 行（`@container` 里
  `.dtu-area-trend{grid-area:10/1/11/13}`），本机两页不传参数 → 不渲染卡片 → 格子数与顺序一字未变。
  `SlotLineChart` 加了个 `edgeLabels`：每个点都带标签的图会把最后一个标签改成右对齐，否则它会被
  viewBox 右边界切掉半截（只画到「12」）；两张旧图不传这个参数，标签位置一个像素都不动。
- 趋势图下面紧接一张 **「各机器各小时用量（全部时间）」**（费用页标题换成花费）：同样一台机器一条线，
  只是把「日行 × 近 7 天」换成「时段行 × 一天 0–23 点」。`readMachineHours({ repo })` 把
  `machines/<机器>.json` 里每天的 `slots` 按 `⌊slot ÷ 2⌋` 归到小时、跨所有天相加（与那个仓库 README 里
  「各时段用量（全部时间，24 项）」同一口径），所以**各条线逐小时相加恒等于上面「各时段」那张表的合计**
  （`check-history.mjs` Part D4 就是这么对的：token 精确相等、CNY 容 0.02，另外逐小时单台核回它自己那份
  文件的时段行，证明线条是这台机器自己的账、不是总账摊出来的）。和趋势同一套参数风格：走 `renderBody`
  的第 9 个参数 `bodyHours`，本机两页不传 → 卡片不渲染 → 格子数与顺序一字未变；页脚只在
  `data-hours="on"` 时再让到第 12 行。线条按**全部时间**合计降序（与页脚那行机器同序），一点量都没有的
  机器不上图；图例每台后面灰字是这台机器一天 0–23 点的合计。x 轴每小时一个刻度（`HH:00`、24 个），
  所以复用 `edgeLabels` 把最后一个刻度右对齐。
- 「各时段用量（全部时间）」上面还有一张 **「今日各来源每小时用量」**（费用页标题换成花费）：
  一台机器（来源）一条线，只取今天 00:00–23:59 的时段行（x 轴 0–23 点，24 个点）。
  `readMachineTodayHours({ repo, day })` 读 `machines/<机器>.json` 里 `date === day` 的那一行，
  把当天 `slots` 按 `⌊slot ÷ 2⌋` 归到小时，所以**各条线逐小时相加恒等于今日 24 小时行**
  （`check-history.mjs` Part D5 对账：token 精确相等、CNY 容 0.02，并逐小时核回单台机器自己今天的时段行、
  确认昨天的不掺进来、今天没量的来源不上图）。日期键就是面板「今日」那个键（`window().days` 的最后一天）；
  数据走总账 payload 的 `machineTodayHours` 字段，经 `renderBody` 的第 10 个参数 `bodyTodayHours`
  进客户端，本机两页不传 → 卡片不渲染。卡片只在总账且 `data-todayhours="on"` 时占第 9 行，
  把「各时段」和页脚/趋势/各机器各小时依次往下让一行（CSS 里那组 `[data-todayhours]` 规则）。
  图例每台后面灰字是这台机器今天的合计。
- 机器文件是 format 2：天 → slots（半小时，0..47）→ models，外加 format 与 sessions。半小时是面板
  最细的粒度，面板每张表都是它的汇总（小时 = 两个槽之和，时段×模型 = 按模型分组），映射表写在那个
  仓库 README 里；不存第二份数据，版本不符的机器文件会在同步开始时被指名拒绝，免得把别人的账算错。
- 摘要缓存是**纯加速**：它只可能让某一份日志「不必重解」，不会改变任何一行数字——缓存命中的 payload 与冷扫
  逐字段相等（`check-digest.mjs` Part B/C 就是在比这个）。缓存文件本身丢了、坏了、版本不符，一律当空处理，下次照旧全量重扫。
- 不做系统通知、不导出 CSV —— 面板内查看；历史数据看那个仓库的 JSON。
- 自检：`node check-client.mjs`（client.js 能否装载并导出）、`node check-pricing.cjs`（计费核心）、
  `node check-panel-ledger.mjs`（评审会账本读取）、`node check-digest.mjs`（摘要缓存：模块单测 +
  宿主折叠的冷/热等价，加 `--corpus` 用真实语料跑 49s → 1.5s 的对比）、
  `node check-history.mjs`（119 项：A 格式与求和、B 真 git 往返、
  C 与面板逐项对齐 —— Part C 把「只用 JSON 重算出的面板数字」与「面板实际数字」在 token 页、费用页各
  比 13 项，这就是「文件里的数据够不够画每张表每张图」的验收）、Part D3 近 7 天各机器趋势与柱状图逐日
  对账、Part D4 各机器各小时与「各时段」表逐小时对账、Part D5 今日各来源每小时与今日 24 小时行逐小时对账。

---

## 仓库说明（CodeHarbor: dsh-token-cost）

我的deepseek harness的token花费的插件

### 快速开始

1. 克隆本仓库（地址见仓库首页的「克隆」按钮）。
2. 小改动可以直接在 `main` 上做，稍大的功能开分支：`git checkout -b feat/xxx`。
3. 完成后提合并请求（MR），由维护者审核后合入 `main`。
