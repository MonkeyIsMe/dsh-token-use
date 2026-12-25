window.__ModuleLoader__.load({
	id: '@local/dsh-token-stats',
	factory(require) {
		const React = require('react');
		const h = React.createElement;

		/** Private Connection channel owned by the Host half. */
		const CHANNEL = '/dsh-token-usage';
		const ENDPOINT = 'summary';
		/** Dictionary namespace owned by this plugin. */
		const NS = 'dsh-token-usage';
		const REFRESH_MS = 10000;
		const CHART_WIDTH = 720;
		const CHART_HEIGHT = 200;
// Day-bar volume tiers, cool -> hot. One colour per bucket and one legend row each;
// the last entry is unbounded (covers everything above it). 'tokens' compares the
// raw token total (M), 'cost' the CNY total, so the same chart serves both tabs.
const DAY_TIERS = {
	tokens: [[50e6, '<50M'], [100e6, '50–100M'], [150e6, '100–150M'], [200e6, '150–200M'], [250e6, '200–250M'], [300e6, '250–300M'], [350e6, '300–350M'], [400e6, '350–400M'], [450e6, '400–450M'], [500e6, '450–500M'], [1000e6, '500–1000M'], [1500e6, '1000–1500M'], [2000e6, '1500–2000M'], [Infinity, '≥2000M']],
	cost: [[300, '<¥300'], [500, '¥300–500'], [800, '¥500–800'], [1000, '¥800–1000'], [1500, '¥1000–1500'], [2000, '¥1500–2000'], [Infinity, '≥¥2000']]
};
// One colour per bucket, per scale. The 14 token colours were checked pairwise in CIELAB:
// the smallest gap between neighbours is ΔE 22, so every band reads as a different colour.
const TIER_COLORS = {
	tokens: ['#4dabf7', '#15aabf', '#0ca678', '#37b24d', '#94d82d', '#fcc419', '#f76707', '#e03131', '#c2255c', '#9c36b5', '#5f3dc4', '#f783ac', '#1864ab', '#b197fc'],
	cost: ['#4c8ff0', '#22b8cf', '#40c057', '#fcc419', '#fd7e14', '#f03e3e', '#9c36b5']
};
const tierColors = (scale) => TIER_COLORS[scale] || TIER_COLORS.tokens;
const dayTierList = (scale) => (DAY_TIERS[scale] || DAY_TIERS.tokens).map(([, label], index) => ({ label, color: tierColors(scale)[index] }));
/** Bucket index of a value, or -1 when there is nothing to colour (missing/zero). */
const dayTierIndex = (scale, value) => {
	const tiers = DAY_TIERS[scale] || DAY_TIERS.tokens;
	const num = Number(value);
	if (!Number.isFinite(num) || num <= 0) return -1;
	for (let index = 0; index < tiers.length; index += 1) if (num < tiers[index][0]) return index;
	return tiers.length - 1;
};
const dayTierColor = (scale, value) => {
	const index = dayTierIndex(scale, value);
	return index < 0 ? 'var(--dsw-alias-brand-primary)' : tierColors(scale)[index];
};
/** Fixed palette for the per-model lines of the two line charts. */
const MODEL_COLORS = ['#e8a33d', '#5aa9e6', '#7ed492', '#d4789c', '#b48ce0', '#e6c35a', '#6ec6c9'];

		const WEEKDAYS = ['dow.0', 'dow.1', 'dow.2', 'dow.3', 'dow.4', 'dow.5', 'dow.6'];

		const CSS_ID = '@local/dsh-token-stats/tab.css';
		const CSS = [
			/* ============================================================
			   Token 用量面板 · 布局系统
			   骨架：12 栏网格，每张卡用自己的 dtu-area-* 认领一格（grid-area 行/列线），
			   断点量的是面板自身的
			   宽度（@container），不是窗口宽度——设置页左边有侧栏，窗口 1440
			   时面板只有 ~1136，旧版用 @media 量窗口会把两栏塞进放不下表格的
			   宽度里。卡片靠 grid-column/grid-row 跨度落位（不是 nth-child），所以往 section
			   里加/减子元素不会再让卡片跑位（旧版靠 nth-child 时踩过）。
			   注意：.dtu-root 自己就是容器，@container 只匹配它的后代，所以落位规则一律
			   写在子元素的跨度上；在 @container 里给 .dtu-root 设 grid-template-areas
			   永远不会命中容器本身（试过的结果是全部卡片叠成一行）。
			   原则：图占高度、表占明细、一屏看完；表格不滚动，靠字号与列宽
			   档位保证任何宽度下都不裁列。
			   ============================================================ */
			'.dtu-root{container:dtu / inline-size;display:grid;grid-template-columns:repeat(12,minmax(0,1fr));grid-auto-rows:min-content;align-content:start;gap:12px;width:94%;margin:0 auto;max-height:100%;overflow:auto;padding:18px 0 22px;box-sizing:border-box;color:var(--dsw-alias-label-primary);animation:dtu-in .26s ease-out both}',
		'@keyframes dtu-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}',
		'@media (prefers-reduced-motion:reduce){.dtu-root{animation:none}}',
		'.dtu-root>*{min-width:0}',
		/* 默认（窄面板）：所有区域各占整行，顺序即阅读顺序 */
		'.dtu-area-head,.dtu-area-stats,.dtu-area-today,.dtu-area-day,.dtu-area-hourmatrix,.dtu-area-daymatrix,.dtu-area-model,.dtu-area-todayhours,.dtu-area-slot,.dtu-area-overview,.dtu-area-hours,.dtu-area-trend,.dtu-area-foot{grid-column:1/-1}',
		/* 宽面板（面板自身宽度 ≥900）：每块各占一整行，顺序是两张图（今日半小时、近 7 天每日）在上，两张表（各时段 × 模型、每日 × 模型）在下，再按模型、总览、各时段 */
				'@container dtu (min-width:900px){.dtu-area-head{grid-area:1/1/2/13}.dtu-area-stats{grid-area:2/1/3/13}.dtu-area-today{grid-area:3/1/4/13}.dtu-area-day{grid-area:4/1/5/13}.dtu-area-hourmatrix{grid-area:5/1/6/13}.dtu-area-daymatrix{grid-area:6/1/7/13}.dtu-area-model{grid-area:7/1/8/13}.dtu-area-overview{grid-area:8/1/9/13}.dtu-area-todayhours{grid-area:9/1/10/13}.dtu-area-slot{grid-area:9/1/10/13}.dtu-area-foot{grid-area:10/1/11/13}.dtu-area-trend{grid-area:10/1/11/13}.dtu-area-hours{grid-area:11/1/12/13}.dtu-root[data-trend="on"] .dtu-area-foot{grid-area:11/1/12/13}.dtu-root[data-hours="on"] .dtu-area-foot{grid-area:12/1/13/13}.dtu-root[data-todayhours="on"] .dtu-area-slot{grid-area:10/1/11/13}.dtu-root[data-todayhours="on"] .dtu-area-trend{grid-area:11/1/12/13}.dtu-root[data-todayhours="on"] .dtu-area-hours{grid-area:12/1/13/13}.dtu-root[data-todayhours="on"] .dtu-area-foot{grid-area:11/1/12/13}.dtu-root[data-todayhours="on"][data-trend="on"] .dtu-area-foot{grid-area:12/1/13/13}.dtu-root[data-todayhours="on"][data-hours="on"] .dtu-area-foot{grid-area:13/1/14/13}}',
			'.dtu-icon{display:block}',
			/* ---- 页头：标题 + 标语 + 分段切换 + 同步按钮，一条分隔线收口 ---- */
			'.dtu-head{display:flex;flex-direction:column;gap:8px;padding-bottom:12px;border-bottom:.5px solid var(--dsw-alias-border-l1)}',
			'.dtu-title{font-size:17px;line-height:24px;font-weight:600;letter-spacing:-.01em}',
			'.dtu-note{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}',
			'.dtu-error{color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:20px}',
			'.dtu-warn{color:var(--dsw-alias-state-warn-primary);font-size:12px;line-height:18px}',
			/* 分段控件：整组一个容器，选中项用反色文字（不是写死的 #fff，深色主题下才看得见） */
			'.dtu-modes{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
			'.dtu-mode{border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border-radius:9px;padding:4px 12px;font-size:12px;line-height:18px;cursor:pointer;font-family:inherit;transition:background .14s ease,color .14s ease,transform .1s ease}',
			'.dtu-mode:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-3)}',
			'.dtu-mode:active{transform:translateY(1px)}',
			'.dtu-mode-on,.dtu-mode-on:hover{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary-invert);font-weight:600}',
			'.dtu-head>.dtu-modes+.dtu-modes{padding-left:12px;border-left:.5px solid var(--dsw-alias-border-l1);border-radius:0;margin-left:2px}',
			'.dtu-mode:focus-visible,.dtu-sync:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
			'.dtu-sync{border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border-radius:9px;padding:4px 12px;font-size:12px;line-height:18px;cursor:pointer;font-family:inherit;white-space:nowrap;transition:background .14s ease,color .14s ease,transform .1s ease}',
			'.dtu-sync:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-3)}',
			'.dtu-sync:active{transform:translateY(1px)}',
			'.dtu-sync:disabled{cursor:default;opacity:.6;transform:none}',
			'.dtu-sync-done{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-border-l2)}',
			'.dtu-sync-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
			/* ---- KPI 摘要条：一条横向轨道，竖线分隔，而不是五个并列的方盒子 ---- */
			'.dtu-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:0;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);overflow:hidden}',
			/* auto-fit 在宽屏下有引擎差异：部分 Chromium 版本把全部余量塞进最后一列
			   （前 4 格停在 168px、第 5 格吃掉整行）。放得下 5 列（≥840px=5×168px）
			   时显式五等分；更窄仍按 auto-fit 换行，行为不变 */
			'@container dtu (min-width:840px){.dtu-stats{grid-template-columns:repeat(5,minmax(0,1fr))}}',
			'.dtu-stat{padding:10px 14px;display:flex;flex-direction:column;gap:1px;min-width:0;border-inline-start:.5px solid var(--dsw-alias-border-l1)}',
			'.dtu-stat:first-child{border-inline-start:0}',
			'.dtu-stat-label{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}',
			'.dtu-stat-value{font-size:20px;line-height:28px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}',
			'@container dtu (min-width:1600px){.dtu-stat-value{font-size:22px;line-height:30px}}',
			'.dtu-stat-detail{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}',
			'.dtu-card .dtu-stats{grid-template-columns:repeat(3,minmax(0,1fr));border:0;background:transparent;overflow:visible}',
			'.dtu-card .dtu-stat{border-inline-start:0;padding:0}',
			/* ---- 卡片：一套描边、一套圆角、一套内边距 ---- */
			'.dtu-card{border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);padding:12px 14px 14px;display:flex;flex-direction:column;gap:8px;min-width:0}',
			'.dtu-card-head{display:flex;flex-direction:column;gap:6px}',
			'.dtu-titles{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}',
			'.dtu-card-title{font-size:13px;line-height:20px;font-weight:600}',
			/* 表格独占一张卡时，表格自己的 caption 就是这张卡的标题：同样式，一句话不重复 */
			'.dtu-card-table .dtu-caption{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary);padding:0 0 2px}',
			'.dtu-legend{display:flex;gap:6px 14px;flex-wrap:wrap;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;padding-top:2px;border-top:.5px solid var(--dsw-alias-border-l1);margin-top:2px}',
			'.dtu-legend-item{display:flex;align-items:center;gap:6px;max-width:210px}',
			'.dtu-legend-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
			'.dtu-legend-swatch{flex:0 0 auto;display:inline-block;width:14px;border-top:2px solid var(--dsw-alias-brand-primary)}',
			'.dtu-legend-swatch-dash{border-top-style:dashed}',
			/* ---- 图表 ---- */
			'.dtu-svg{display:block;width:100%;height:auto}',
			'.dtu-chart{position:relative}',
			'.dtu-chart-fill{flex:1 1 auto;min-height:0;margin-inline:-14px}', // bar chart borrows the card's own side padding; the negative margin lives on the layer ResizeObserver measures, so px-per-unit stays uniform
			'.dtu-chart-fill>.dtu-svg{height:100%}',
			'.dtu-chartcol{display:flex;flex-direction:column;gap:8px;min-height:0}',
			'.dtu-area-today>.dtu-chartcol{flex:1 1 auto}',
	
			'.dtu-area-day>.dtu-chartcol{flex:1 1 auto;min-height:200px;max-height:230px}',
			'.dtu-chart-flat svg{max-height:320px}',
			'.dtu-grid{stroke:var(--dsw-alias-border-l2);stroke-width:1;stroke-dasharray:3 4}',
			'.dtu-grid-v{stroke:var(--dsw-alias-border-l1);stroke-width:1;stroke-dasharray:3 4}',
			'.dtu-tick{fill:var(--dsw-alias-label-tertiary);font-size:11px}',
			'.dtu-line{fill:none;stroke:var(--dsw-alias-brand-primary);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}',
			'.dtu-area{fill:var(--dsw-alias-brand-primary);opacity:.12}',
			'.dtu-dot{fill:var(--dsw-alias-settings-card-fill);stroke:var(--dsw-alias-brand-primary);stroke-width:2}',
			'.dtu-line-multi{fill:none;stroke-linejoin:round;stroke-linecap:round}',
			'.dtu-dot-multi{stroke-width:2}',
			'.dtu-line-cmp{fill:none;stroke:#e5484d;stroke-width:1.4;stroke-dasharray:5 4;opacity:.85}',
			'.dtu-peakmark{fill:#e6c35a;font-size:11px;font-weight:600}',
			'.dtu-bar{fill:var(--dsw-alias-brand-primary);opacity:.82;transition:opacity .12s ease}',
			'.dtu-bar[data-dim="true"]{opacity:.28}',
			'.dtu-bar-label{fill:var(--dsw-alias-label-tertiary);font-size:10px;font-variant-numeric:tabular-nums}',
			'.dtu-avg{stroke:#e5484d;stroke-width:1;stroke-dasharray:4 4;opacity:.9}',
			'.dtu-avg-label{fill:#e5484d;font-size:10px;font-weight:600}',
			'.dtu-avg2{stroke:#b18cf2;stroke-width:1;stroke-dasharray:2 4;opacity:.9}',
			'.dtu-avg2-label{fill:#b18cf2;font-size:10px;font-weight:600}',
			'.dtu-guide{stroke:var(--dsw-alias-border-l2);stroke-width:1;stroke-dasharray:3 3}',
			'.dtu-dot-hover{fill:var(--dsw-alias-brand-primary);stroke:var(--dsw-alias-settings-card-fill);stroke-width:2}',
			'.dtu-tip{position:absolute;pointer-events:none;background:var(--dsw-alias-settings-card-fill);border:.5px solid var(--dsw-alias-border-l2);border-radius:8px;padding:6px 10px;font-size:11px;line-height:16px;box-shadow:0 4px 16px rgba(0,0,0,.28);white-space:nowrap;z-index:10;font-variant-numeric:tabular-nums}',
			'.dtu-tip-label{font-weight:600;margin-bottom:3px;color:var(--dsw-alias-label-primary)}',
			'.dtu-tip-row{display:flex;justify-content:space-between;gap:14px;color:var(--dsw-alias-label-tertiary)}',
			'.dtu-tip-row[data-strong="true"]{color:var(--dsw-alias-label-primary);font-weight:600}',
			/* ---- 表格：一行的信息放成一行（占比/命中率跟数字并排，不再另起一行），
			   高度因此比旧版少一半左右；首列（模型名/时段）是唯一可伸缩的列，
			   其余列按内容取宽，所以任何面板宽度下最后一列都不会被裁掉。 ---- */
			'.dtu-table{width:100%;border-collapse:collapse;font-size:12px;line-height:17px;font-variant-numeric:tabular-nums}',
			'.dtu-caption{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;text-align:left;padding-bottom:3px}',
			'.dtu-table th{font-weight:400;color:var(--dsw-alias-label-tertiary);text-align:right;padding:3px 6px;border-bottom:.5px solid var(--dsw-alias-border-l2);white-space:nowrap}',
			'.dtu-table td{text-align:right;padding:3px 6px;border-bottom:.5px solid var(--dsw-alias-border-l1)}',
			'.dtu-table th:first-child,.dtu-table td:first-child{text-align:left}',
			'.dtu-table tr:last-child td{border-bottom:0}',
			'.dtu-table tbody tr{transition:background .12s ease}',
			'.dtu-table tbody tr:hover{background:var(--dsw-alias-bg-layer-3)}',
			'.dtu-table tfoot td{font-weight:600;border-top:.5px solid var(--dsw-alias-border-l2);border-bottom:0;padding-top:5px}',
			'.dtu-num{font-variant-numeric:tabular-nums}',
			'.dtu-strong{font-weight:600}',
			'.dtu-sum{color:var(--dsw-alias-label-tertiary)}',
			'.dtu-pct{display:inline;margin-left:5px;color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:400}',
			'.dtu-matrix tfoot td{white-space:normal}',
			'.dtu-matrix tfoot .dtu-pct{font-size:10px;margin-left:0}',
			'.dtu-matrix tfoot .dtu-pct::before{content:" "}',
			'.dtu-mh{max-width:132px;font-weight:400}',
			'.dtu-matrix th.dtu-mh{white-space:normal;overflow:hidden;text-overflow:ellipsis;line-height:18px;overflow-wrap:anywhere;word-break:normal}',
			/* 转置矩阵（行=模型）不撑满整卡，列宽按内容收紧，日期之间不留大空隙 */
			/* 转置矩阵（行=模型）：日期列固定 76px 收紧列距，整表仍铺满卡片；
			   模型列放开基础规则钉死的 80px，吃掉其余宽度（模型名不再截断），
			   合计列沿用基础的 112px。table-layout:fixed 保证列宽确定，
			   不靠 auto-fit 那种引擎间有差异的分配 */
			'.dtu-matrix-t{width:100%}',
			'.dtu-hl{display:block}',
			'.dtu-matrix-t thead th:first-child{width:auto}',
			/* 日期列 70px 含内边距（border-box），表头 11px：「12-19 周六」12px 要 ~65px
			   会被省略号截断，11px ≈58px 放得下；数字仍是 12px，列间空隙 ~20px */
			/* 选择器必须压过后面同特异度的基础 .dtu-matrix td/th{padding:5px 6px}，否则内边距被盖回 */
			'.dtu-table.dtu-matrix-t td,.dtu-table.dtu-matrix-t th{padding-left:4px;padding-right:4px;box-sizing:border-box}',
			'.dtu-matrix-t thead th:not(:first-child):not(:last-child){width:70px;font-size:11px}',
			'.dtu-matrix-t td.dtu-mh{max-width:none}',
			'.dtu-matrix{table-layout:fixed}.dtu-matrix td,.dtu-matrix th{white-space:nowrap;padding:5px 6px;line-height:21px;overflow:hidden;text-overflow:ellipsis}.dtu-matrix th:first-child,.dtu-matrix td:first-child{width:80px}.dtu-matrix th:last-child,.dtu-matrix td:last-child{width:112px}',
			'.dtu-scrollx{overflow-x:auto;min-width:0}',
			
			'.dtu-modeltable td:first-child,.dtu-modeltable th:first-child{width:99%;max-width:1px}',
			'@container dtu (min-width:900px){.dtu-modeltable td:first-child,.dtu-modeltable th:first-child{width:34%;max-width:none}}',
			'.dtu-modeltable td,.dtu-modeltable th{padding:6px 8px;white-space:nowrap}',
			'.dtu-model-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
			'.dtu-share{position:relative;height:3px;border-radius:2px;background:var(--dsw-alias-border-l1);overflow:hidden;margin:0 0 3px}',
			'.dtu-share-fill{display:block;height:100%;border-radius:2px;background:var(--dsw-alias-brand-primary);opacity:.7}',
			'.dtu-modeltable .dtu-share{margin:0 0 3px}',
			'.dtu-row-exp{cursor:pointer}',
			'.dtu-caret{display:inline-block;width:14px;color:var(--dsw-alias-label-tertiary);font-size:10px}',
			'.dtu-subrow td{color:var(--dsw-alias-label-tertiary);font-size:11px;padding-top:2px;padding-bottom:3px;border-bottom:.5px solid var(--dsw-alias-border-l1)}',
			'.dtu-subrow td:first-child{padding-left:22px;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
			/* 模型多的宽表在小一点的区域里降一号字，保证不出横向裁切 */
			'@container dtu (max-width:1240px){.dtu-matrix{font-size:11px}.dtu-matrix td,.dtu-matrix th{padding:5px 5px}.dtu-modeltable{font-size:11px}.dtu-modeltable td,.dtu-modeltable th{padding:5px 5px}}',
			'@container dtu (max-width:820px){.dtu-matrix{font-size:10px}.dtu-modeltable{font-size:11px}}',
			/* ---- 页脚：状态行 + 警告，顶部分隔线，不再裸贴在一起 ---- */
			'.dtu-foot{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 18px;padding-top:10px;border-top:.5px solid var(--dsw-alias-border-l1)}',
			'.dtu-foot .dtu-warn{flex:1 1 100%}',
			/* 总账视图的子页切换：一条竖线 + 缩进，表明它是上一层按钮的子页 */
			'.dtu-head>.dtu-modes+.dtu-modes{padding-left:12px;border-left:.5px solid var(--dsw-alias-border-l1);border-radius:0;margin-left:2px}'
		].join('');
		if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css=' + JSON.stringify(CSS_ID) + ']') === null) {
			const tag = document.createElement('style');
			tag.dataset.plugin = '@local/dsh-token-stats';
			tag.dataset.pluginCss = CSS_ID;
			tag.textContent = CSS;
			document.head.appendChild(tag);
		}

		const zh = {
			tab: 'Token 用量',
			'cost.legacy': '费用数据需要重启应用后才会出现（当前运行的 Host 还是旧版本）。请完全退出 DSH（⌘Q）再重新打开。',
			heading: 'Token 用量',
			'heading.cost': '费用',
			subtitle: '统计本机所有会话日志中记录的 token 消耗（本地时区 {zone}）。',
			'subtitle.cost': '按模型价格折算的花费（CNY，高峰/平峰费率）',
			'heading.repo': '所有机器总账',
			'subtitle.repo': '读历史仓库里的 total.json 与 machines/*.json：只有各台电脑点过「同步到仓库」的部分才算得进来，别人今天的用量要等他那边点一次。',
			'repo.loading': '正在读仓库…',
			'repo.tip': '只读仓库文件：不跑 git，也不动本机账本',
			'repo.from': '仓库更新于 {at} · {count} 台机器 · 共 {days} 个有量的日子',
			'repo.missing': '读不到总账：{reason}',
			'repo.stat.allTokens': '全部时间 token',
			'repo.stat.allCost': '全部时间花费',
			'repo.stat.weekTokens': '近 7 天 token',
			'repo.stat.weekCost': '近 7 天花费',
			'repo.range': '{from} → {to}',
			'repo.machineTitle': '每台机器（全部时间）',
			'repo.machineCaption': '一台一份完整账本；重复点同步不会把数字叠两次',
			'repo.modelTitle': '按模型（全部时间）',
			'repo.modelCaption': '所有机器全部历史相加，按 token 降序',
			'repo.dayTitle': '每日（最近 14 天）',
			'repo.dayCaption': '仓库里最后 14 个有量的日子',
			'repo.colMachine': '机器',
			'repo.colSessions': '会话',
			'repo.colRange': '首末',
			'repo.colSynced': '同步于',
			'repo.colTokens': 'token',
			'repo.colCost': '花费',
			'repo.colShare': '占比',
			'repo.colDay': '日期',
			'repo.heading.tokens': '所有机器总账 · Token 用量',
			'repo.heading.cost': '所有机器总账 · 花费',
			'repo.restart': '这个页面要重启 DSH 后才会显示总账（现在运行的 Host 还是旧版本）。',
			'repo.toggleOn': '所有机器总账 ●',
			'repo.toggleTip': '这是数据源开关：开着看仓库总账，再点一次回到本机数据；Token 用量 / 费用 两页照旧',
			'stat.week': '近 7 天',
			'stat.average': '日均（全部时间 {days} 天）',
			'stat.maxday': '单日最多（全部时间）',
			'stat.mindingay': '单日最少（全部时间）',
			'detail.inOut': '输入 {input} · 输出 {output}',
			'detail.inOutCache': '输入 {input} · 缓存 {cache} · 输出 {output}',
			'col.cache': '缓存读取',
			'hint.cache': '下行为命中率 = 缓存读取 ÷（输入＋缓存读取）；「—」= 该模型未返回缓存字段',
			'card.day': '每日 token 用量（近 7 天）',
			'card.day.cost': '每日费用（近 7 天）',
			'card.hour': '今日 token 用量（半小时粒度）',
			'card.hour.cost': '今日费用（半小时粒度）',
			'card.model': '按模型（近 7 天）',
			'table.model.caption': '按模型明细',
			'col.model': '模型',
			'col.share': '占比',
			'empty.model': '还没有按模型记录的用量。',
			'stat.all': '全部时间',
			'card.alltime': '总览（全部时间）',
			'card.alltime.note': '自 {since} 起 · {sessions} 个会话 · 累计 {total} tokens',
			'card.alltime.note.cost': '自 {since} 起 · {sessions} 个会话 · 累计 {total}',
			'table.alltime.caption': '全部时间按模型明细',
			'row.total': '合计',
			'empty.alltime': '还没有任何模型用量记录。',
			'card.day.note': '{from} 至 {to}',
			'card.hour.matrix': '各时段 × 模型（合计）',
			'legend.hourCompare': '全部时间同时段日均',
			'tip.compare': '同时段日均',
			'card.day.matrix': '每日 × 模型（合计）',
			'card.slot': '各时段用量（全部时间）',
			'slot.note': '自 {since} 起 · 共 {days} 天',
			'col.average': '平均（日均）',
			'chart.slot.aria': '按小时的 token 折线图：总量与各模型（全部时间）',
			'table.slot.caption': '按小时明细（全部时间累计 / 日均）',
			'slot.matrix.caption': '时段 × 模型（全部时间累计）',
			'empty.slot': '还没有按小时统计到的用量。',
			'card.trend': '各机器近 7 天用量趋势',
			'card.trend.cost': '各机器近 7 天花费趋势',
			'card.trend.note': '{from} 至 {to} · 一台机器一条线（{count} 台）· 各条线当天相加就是上面柱状图那天的总量',
			'chart.trend.aria': '近 7 天每台机器 token 用量折线图：一台机器一条线',
			'chart.trend.aria.cost': '近 7 天每台机器花费折线图：一台机器一条线',
			'empty.trend': '仓库里近 7 天还没有任何机器的用量。',
			'card.hours': '各机器各小时用量（全部时间）',
			'card.hours.cost': '各机器各小时花费（全部时间）',
			'card.hours.note': '一天 0–23 点累计 · 一台机器一条线（{count} 台）· 各条线逐小时相加就是上面「各时段」那一行',
			'chart.hours.aria': '每台机器 0–23 点的 token 用量折线图：一台机器一条线',
			'chart.hours.aria.cost': '每台机器 0–23 点的花费折线图：一台机器一条线',
			'empty.hours': '仓库里还没有任何机器的分时段用量。',
			'card.todayhours': '今日各来源每小时用量',
			'card.todayhours.cost': '今日各来源每小时花费',
			'card.todayhours.note': '{day} 0–23 点 · 一个来源（机器）一条线（{count} 个）· 各条线逐小时相加就是今日每小时总量',
			'chart.todayhours.aria': '今日每个来源（机器）0–23 点的 token 用量折线图：一个来源一条线',
			'chart.todayhours.aria.cost': '今日每个来源（机器）0–23 点的花费折线图：一个来源一条线',
			'empty.todayhours': '今日还没有任何来源的分时段用量。',
			'avg.label': '日均（全部时间 {days} 天）',
			'avg.week.label': '近 7 天日均',
			'tip.day': '{date}（{dow}）：{total} tokens，输入 {input} / 输出 {output}',
			'table.day.caption': '按天明细（点击行展开分模型用量）',
			'col.date': '日期',
			'col.hour': '时段',
			'col.input': '输入',
			'col.output': '输出',
			'col.total': '合计',
			'empty.day': '近 7 天还没有记录。',
			'empty.hour': '今天还没有记录。',
			'state.loading': '正在读取会话日志…',
			'state.error': '无法读取 token 用量',
			'state.scanning': '正在扫描历史会话：已统计 {done} 个，剩余 {left} 个',
			'state.partial': '{count} 个会话日志读取失败，统计可能不完整',
			'state.problem': '最近一次读取出错：{message}',
			'state.stale': '刷新失败：{message}（显示上次结果）',
			'state.updated': '更新于 {time} · 时区 {zone}',
			'sync.idle': '同步到仓库',
			'sync.busy': '同步中…',
			'sync.scanning': '正在扫描历史',
			'sync.done': '已同步 {commit} · 当天 {cost}',
			'sync.uptodate': '已是最新',
			'sync.retry': '同步失败，重试',
			'sync.tip': '写入 machines/<机器名>.json 与 total.json，提交并推送',
			'chart.day.aria': '近 7 天每日 token 用量柱状图：含全部时间与近 7 天两条日均参考线',
			'chart.hour.aria': '今日每半小时 token 用量折线图：总量与各模型，含全部时间同时段半小时日均对比线与峰值时段标注',
			'dow.0': '周日',
			'dow.1': '周一',
			'dow.2': '周二',
			'dow.3': '周三',
			'dow.4': '周四',
			'dow.5': '周五',
			'dow.6': '周六'
		};

		const en = {
			tab: 'Token usage',
			'cost.legacy': 'Cost data needs the app restarted to appear (the running Host is still the old version). Quit DSH (Cmd+Q) and reopen it.',
			'heading.cost': 'Spending',
			heading: 'Token usage',
			subtitle: 'Tokens recorded in every session log on this machine (local time zone {zone}).',
			'subtitle.cost': 'Cost converted at model list rates (CNY, peak/off-peak)',
			'heading.repo': 'All machines',
			'subtitle.repo': 'Reads total.json and machines/*.json from the history repository: only what a machine has already synced counts, so another machine stays behind until someone clicks sync there.',
			'repo.loading': 'Reading the repository...',
			'repo.tip': 'Reads repository files only: no git call, no change to this machine',
			'repo.from': 'Repository updated {at} · {count} machines · {days} recorded days',
			'repo.missing': 'No ledger available: {reason}',
			'repo.stat.allTokens': 'All-time tokens',
			'repo.stat.allCost': 'All-time cost',
			'repo.stat.weekTokens': 'Last 7 days tokens',
			'repo.stat.weekCost': 'Last 7 days cost',
			'repo.range': '{from} → {to}',
			'repo.machineTitle': 'Per machine (all time)',
			'repo.machineCaption': 'One full ledger per machine; syncing again never double counts',
			'repo.modelTitle': 'By model (all time)',
			'repo.modelCaption': 'Summed over every machine in the repository, by tokens',
			'repo.dayTitle': 'Daily (last 14 days)',
			'repo.dayCaption': 'The last 14 recorded days in the repository',
			'repo.colMachine': 'Machine',
			'repo.colSessions': 'Sessions',
			'repo.colRange': 'First / last',
			'repo.colSynced': 'Synced',
			'repo.colTokens': 'Tokens',
			'repo.colCost': 'Cost',
			'repo.colShare': 'Share',
			'repo.colDay': 'Date',
			'repo.heading.tokens': 'All machines · Token usage',
			'repo.heading.cost': 'All machines · Spending',
			'repo.restart': 'Restart DSH to see the ledger here (the running Host is still the old version).',
			'repo.toggleOn': 'All machines ●',
			'repo.toggleTip': 'This is a data-source switch: on shows the repository ledger, click again for local data; the two pages stay the same',
			'stat.week': 'Last 7 days',
			'stat.average': 'Daily average ({days}-day span)',
			'stat.maxday': 'Max single day (all time)',
			'stat.mindingay': 'Min single day (all time)',
			'detail.inOut': 'input {input} · output {output}',
			'detail.inOutCache': 'input {input} · cache {cache} · output {output}',
			'col.cache': 'Cache read',
			'hint.cache': 'Second line is the hit rate = cache read ÷ (input + cache read); “—” = the model reports no cache field',
			'card.day': 'Tokens per day (last 7 days)',
			'card.day.cost': 'Spend per day (last 7 days)',
			'card.hour': 'Token usage today (30-minute slots)',
			'card.hour.cost': 'Spend today (30-minute slots)',
			'card.model': 'By model (last 7 days)',
			'table.model.caption': 'Per-model breakdown',
			'col.model': 'Model',
			'col.share': 'Share',
			'empty.model': 'No model-level usage recorded yet.',
			'stat.all': 'All time',
			'card.alltime': 'Overview (all time)',
			'card.hour.matrix': 'By hour and model (total)',
			'legend.hourCompare': 'All-time average per hour',
			'tip.compare': 'Hourly avg (all time)',
			'card.day.matrix': 'By day and model (total)',
			'card.slot': 'Usage by hour (all time)',
			'slot.note': 'since {since} · {days} days',
			'col.average': 'Average (per day)',
			'chart.slot.aria': 'Tokens per hour of day over all recorded time: overall total and per-model lines',
			'table.slot.caption': 'Per hour (all-time total / daily average)',
			'slot.matrix.caption': 'Hour × model (all-time total)',
			'empty.slot': 'No hourly usage recorded yet.',
			'card.trend': 'Per-machine trend (last 7 days)',
			'card.trend.cost': 'Per-machine spend trend (last 7 days)',
			'card.trend.note': '{from} to {to} · one line per machine ({count}) · the lines add up to that day bar above',
			'chart.trend.aria': 'Tokens per day over the last 7 days: one line per machine',
			'chart.trend.aria.cost': 'Spend per day over the last 7 days: one line per machine',
			'empty.trend': 'No machine recorded any usage in the last 7 days of the repository.',
			'card.hours': 'Per-machine usage by hour (all time)',
			'card.hours.cost': 'Per-machine spend by hour (all time)',
			'card.hours.note': 'hours 0–23, all time · one line per machine ({count}) · the lines add up hour by hour to the row above',
			'chart.hours.aria': 'Tokens by hour of day, one line per machine',
			'chart.hours.aria.cost': 'Spend by hour of day, one line per machine',
			'empty.hours': 'No machine in the repository recorded any usage by hour yet.',
			'card.todayhours': 'Per-source usage today (by hour)',
			'card.todayhours.cost': 'Per-source spend today (by hour)',
			'card.todayhours.note': '{day}, 0–23 · one line per source (machine), {count} in total · the lines add up to the hourly totals for today',
			'chart.todayhours.aria': 'Tokens by hour of day today, one line per source (machine)',
			'chart.todayhours.aria.cost': 'Spend by hour of day today, one line per source (machine)',
			'empty.todayhours': 'No source recorded any hourly usage today.',
			'avg.label': 'Daily average ({days}-day span)',
			'avg.week.label': '7-day avg',
			'card.alltime.note': 'since {since} · {sessions} sessions · {total} tokens in total',
			'card.alltime.note.cost': 'since {since} · {sessions} sessions · {total} in total',
			'table.alltime.caption': 'Per-model breakdown (all time)',
			'row.total': 'Total',
			'empty.alltime': 'No model usage recorded yet.',
			'card.day.note': '{from} to {to}',
			'tip.day': '{date} ({dow}): {total} tokens, input {input} / output {output}',
			'table.day.caption': 'Per-day detail (click a row to expand per-model usage)',
			'col.date': 'Date',
			'col.hour': 'Hour',
			'col.input': 'Input',
			'col.output': 'Output',
			'col.total': 'Total',
			'empty.day': 'Nothing recorded in the last 7 days yet.',
			'empty.hour': 'Nothing recorded today yet.',
			'state.loading': 'Reading session logs…',
			'state.error': 'Could not read token usage',
			'state.scanning': 'Scanning session history: {done} folded, {left} queued',
			'state.partial': '{count} session log(s) could not be read; totals may be incomplete',
			'state.problem': 'Last read failed: {message}',
			'state.stale': 'Refresh failed: {message} (showing the previous reading)',
			'state.updated': 'Updated {time} · time zone {zone}',
			'sync.idle': 'Sync to repo',
			'sync.busy': 'Syncing…',
			'sync.scanning': 'Scanning history',
			'sync.done': 'Synced {commit} · {cost} today',
			'sync.uptodate': 'Already up to date',
			'sync.retry': 'Sync failed, retry',
			'sync.tip': 'Write machines/<machine>.json and total.json, then commit and push',
			'chart.day.aria': 'Bar chart of daily token usage over the last seven days, with all-time and 7-day average guide lines',
			'chart.hour.aria': 'Line chart of token usage per 30 minutes today: overall total and per-model lines, with an all-time per-slot average line and a peak slot mark',
			'dow.0': 'Sun',
			'dow.1': 'Mon',
			'dow.2': 'Tue',
			'dow.3': 'Wed',
			'dow.4': 'Thu',
			'dow.5': 'Fri',
			'dow.6': 'Sat'
		};

		function pad2(value) {
			return value < 10 ? `0${value}` : String(value);
		}

		function round(value) {
			return Math.round(value * 10) / 10;
		}

		/** Compact token count: 940, 12.3k, 1.24M. */
		function formatTokens(value) {
			if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '0';
			if (value < 1000) return String(Math.round(value));
			if (value < 1000000) {
				const scaled = value / 1000;
				return `${scaled >= 100 ? Math.round(scaled) : scaled.toFixed(1)}k`;
			}
			return `${(value / 1000000).toFixed(2)}M`;
		}

/** CNY amount for the cost tab. */
		function formatCny(value) {
			const num = Number(value);
			if (!Number.isFinite(num) || num === 0) return '¥0';
			const abs = Math.abs(num);
			const digits = abs >= 1000 ? 0 : abs >= 10 ? 1 : 2;
			return '¥' + num.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
		}
		/** Number formatter for the visible tab: tokens by default, CNY in cost mode. */
		const FmtContext = React.createContext(formatTokens);
		const useFmt = () => React.useContext(FmtContext);

		function formatClock(time) {
			const date = new Date(time);
			return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
		}

		function bucketOf(value) {
			const source = value !== null && typeof value === 'object' ? value : {};
			return {
				input: Number(source.input) || 0,
				output: Number(source.output) || 0,
				cache: Number(source.cache) || 0,
				total: Number(source.total) || 0,
				calls: Number(source.calls) || 0
			};
		}

		/**
		 * Hand-rolled SVG line chart: one point per bucket, values on the y axis,
		 * per-point `<title>` tooltips, and a two-line x tick per point.
		 */
		function tipRow(key, label, value, strong) {
			return h('div', { key: key, className: 'dtu-tip-row', 'data-strong': strong ? 'true' : 'false' }, [
				h('span', { key: 'label' }, label),
				h('span', { key: 'value' }, value)
			]);
		}

		/** Weekly bar chart: one rounded bar per day, value labels, average guide, hover tip. */
		function BarChart(props) {
			const fmt = useFmt();
			const rows = props.rows;
			const t = props.t;
			const [hover, setHover] = React.useState(null);
			const fill = props.fill === true;
			const boxRef = React.useRef(null);
			const [box, setBox] = React.useState(null);
			// Fill mode: this card is as tall as the right-hand column, so the chart measures
			// the height left for it and re-derives its viewBox at the same px-per-unit scale
			// (uniform scale: text never stretches, the height:100% svg never feeds back).
			React.useEffect(() => {
				if (!fill) return void 0;
				const el = boxRef.current;
				if (el === null || typeof ResizeObserver === 'undefined') return void 0;
				const read = () => setBox({ w: el.clientWidth, h: el.clientHeight });
				read();
				const ro = new ResizeObserver(read);
				ro.observe(el);
				return () => ro.disconnect();
			}, [fill]);
			// The element is wide and short (card width by ~230px). Fitting a fixed 720-wide
			// viewBox into it makes the browser scale by height only and leaves ~170px of
			// unpainted space on each side, so in fill mode the viewBox widens to the measured
			// aspect instead. px-per-unit stays 210 units to the element height, so text size
			// and bar heights are unchanged: the bars just spread across the whole card.
			const height = 210;
			const width = fill && box !== null && box.w > 60 && box.h > 60
				? Math.max(CHART_WIDTH, Math.round(height * box.w / box.h))
				: CHART_WIDTH;
			// The plot keeps a deliberate 15% margin on each side of the card, and the two average
			// labels sit at the plot's own edges so they read as part of it.
			const sidePad = Math.round(width * 0.15);
			const padLeft = sidePad;
			const padRight = sidePad;
			const padTop = 46;
			const padBottom = 38;
			const innerW = width - padLeft - padRight;
			const innerH = height - padTop - padBottom;
			const count = rows.length;
			let peak = 0;
			let sum = 0;
			for (const row of rows) {
				peak = Math.max(peak, row.total);
				sum += row.total;
			}
			const scale = peak > 0 ? peak : 1;
			const slot = count > 0 ? innerW / count : innerW;
			// Bars are 10% wider on each side than the old half-slot width.
			const barW = Math.min(58, slot * 0.56);
			const barX = (index) => padLeft + slot * index + (slot - barW) / 2;
			const barH = (value) => (peak > 0 ? Math.max(0, (value / scale) * innerH) : 0);
			// Dashed guide: the all-time daily average the caller supplies, so the bars are
			// read against the whole recorded span, not the mean of the visible week.
			const average = typeof props.average === 'number' && Number.isFinite(props.average) && props.average > 0
				? props.average
				: (count > 0 ? sum / count : 0);
			// Second guide: the mean of the visible 7 bars, in its own color (dtu-avg2)
			// so the all-time baseline and the week's own average stay distinguishable.
			// When the two values coincide (short history), the extra line adds nothing.
			const weekAverage = count > 0 ? sum / count : 0;
			const showWeekLine = weekAverage > 0 && (average === 0 || Math.abs(weekAverage - average) >= average * 0.005);
			// Tiered fill by daily volume: cool = light days, hot = heavy days.
			// props.tierScale picks the token (M) or CNY (cost) tier table.
			const tierScale = props.tierScale === 'cost' ? 'cost' : 'tokens';
			const children = [h('title', { key: 'label' }, props.label)];
			if (peak > 0) {
				for (const [index, value] of [peak, peak / 2].entries()) {
					const y = padTop + innerH - barH(value);
					children.push(h('line', {
						key: `guide-${index}`,
						x1: padLeft,
						x2: padLeft + innerW,
						y1: Math.round(y),
						y2: Math.round(y),
						className: 'dtu-grid'
					}));
				}
			}
			rows.forEach((row, index) => {
				const x = barX(index);
				const heightValue = barH(row.total);
				const y = padTop + innerH - heightValue;
				children.push(h('rect', {
					key: `bar-${index}`,
					x: Math.round(x * 10) / 10,
					y: Math.round(y * 10) / 10,
					width: Math.round(barW * 10) / 10,
					height: Math.round(Math.max(heightValue, row.total > 0 ? 2 : 0) * 10) / 10,
					rx: 3,
					className: 'dtu-bar',
					style: { fill: dayTierColor(tierScale, row.total) },
					'data-dim': hover !== null && hover !== index ? 'true' : 'false'
				}));
				const lines = Array.isArray(props.labels[index]) ? props.labels[index] : [];
				lines.forEach((text, lineIndex) => {
					children.push(h('text', {
						key: `label-${index}-${lineIndex}`,
						x: Math.round(x + barW / 2),
						y: height - 22 + lineIndex * 13,
						textAnchor: 'middle',
						className: 'dtu-tick'
					}, text));
				});
				if (row.total > 0) {
					children.push(h('text', {
						key: `value-${index}`,
						x: Math.round(x + barW / 2),
						y: Math.round(y - 6),
						textAnchor: 'middle',
						className: 'dtu-bar-label'
					}, fmt(row.total)));
				}
			});
			if (average > 0) {
				const y = padTop + innerH - barH(average);
				children.push(h('line', { key: 'avg', x1: padLeft, x2: padLeft + innerW, y1: Math.round(y), y2: Math.round(y), className: 'dtu-avg' }));
				// Label lives in the reserved top row (above padTop): no bar can
				// ever reach it, so it never overlaps regardless of day totals.
				children.push(h('text', {
					key: 'avg-label',
					x: padLeft,
					y: 14,
					textAnchor: 'start',
					className: 'dtu-avg-label'
				}, `${typeof props.averageLabel === 'string' && props.averageLabel.length > 0 ? props.averageLabel : t('avg.label')} ${fmt(average)}`));
			}
			if (showWeekLine) {
				const y2 = padTop + innerH - barH(weekAverage);
				children.push(h('line', { key: 'avg2', x1: padLeft, x2: padLeft + innerW, y1: Math.round(y2), y2: Math.round(y2), className: 'dtu-avg2' }));
				// Right side of the same reserved top row, so the two labels never collide.
				children.push(h('text', {
					key: 'avg2-label',
					x: padLeft + innerW,
					y: 14,
					textAnchor: 'end',
					className: 'dtu-avg2-label'
				}, `${t('avg.week.label')} ${fmt(weekAverage)}`));
			}
			const svg = h('svg', {
				key: 'svg',
				className: 'dtu-svg',
				viewBox: `0 0 ${width} ${height}`,
				role: 'img',
				'aria-label': props.label,
				onMouseMove: (event) => {
					if (count === 0) return;
					const rect = event.currentTarget.getBoundingClientRect();
					if (rect.width === 0) return;
					const x = (event.clientX - rect.left) * (width / rect.width);
					let best = 0;
					let bestDistance = Infinity;
					for (let index = 0; index < count; index += 1) {
						const distance = Math.abs(barX(index) + barW / 2 - x);
						if (distance < bestDistance) {
							bestDistance = distance;
							best = index;
						}
					}
					setHover(best);
				},
				onMouseLeave: () => setHover(null)
			}, children);
			let tip = null;
			if (hover !== null && rows[hover] !== void 0 && typeof t === 'function') {
				const row = rows[hover];
				const lines = Array.isArray(props.labels[hover]) ? props.labels[hover] : [];
				const tipX = Math.min(88, Math.max(12, ((barX(hover) + barW / 2) / width) * 100));
				const tipY = ((padTop + innerH - barH(row.total)) / height) * 100;
				tip = h('div', {
					key: 'tip',
					className: 'dtu-tip',
					style: {
						left: tipX + '%',
						top: tipY + '%',
						transform: tipY < 45 ? 'translate(-50%, 16px)' : 'translate(-50%, calc(-100% - 16px))'
					}
				}, [
					h('div', { key: 'label', className: 'dtu-tip-label' }, lines.join(' ')),
					tipRow('input', t('col.input'), fmt(row.input)),
					row.cache > 0 ? tipRow('cache', t('col.cache'), fmt(row.cache)) : null,
					tipRow('output', t('col.output'), fmt(row.output)),
					tipRow('total', t('col.total'), fmt(row.total), true)
				]);
			}
			return h('div', { className: fill ? 'dtu-chart dtu-chart-fill' : 'dtu-chart', ref: fill ? boxRef : void 0 }, [svg, tip]);
		}

		/** Multi-series line chart over the 24 slots of a day: one colored line per series. */
		function SlotLineChart(props) {
			const fmt = useFmt();
			const series = props.series;
			const count = props.count;
			const padLeft = 56;
			const padRight = 12;
			const padTop = 14;
			const padBottom = 30;
			// This card spans the full row: pass a wide, flat viewbox so the
			// aspect-ratio scaling renders a low strip, not a giant chart.
			const chartWidth = typeof props.width === 'number' ? props.width : CHART_WIDTH;
			const chartHeight = typeof props.height === 'number' ? props.height : CHART_HEIGHT;
			const innerWidth = chartWidth - padLeft - padRight;
			const innerHeight = chartHeight - padTop - padBottom;
			const slotLabel = typeof props.slotLabel === 'function' ? props.slotLabel : (index) => `${pad2(index)}:00`;
			const compare = Array.isArray(props.compare) && props.compare.length === count ? props.compare : null;
			let peak = 0;
			for (const entry of series) {
				for (const value of entry.values) peak = Math.max(peak, value);
			}
			if (compare !== null) for (const value of compare) peak = Math.max(peak, value);
			const scale = peak > 0 ? peak : 1;
			const stepX = count > 1 ? innerWidth / (count - 1) : innerWidth;
			const pointX = (index) => padLeft + (count > 1 ? stepX * index : innerWidth / 2);
			const pointY = (value) => padTop + innerHeight - (innerHeight * Math.max(0, Math.min(value, scale))) / scale;
			const curveOf = (values) => values.map((value, index) => `${round(pointX(index))},${round(pointY(value))}`).join(' ');
			const guides = peak > 0 ? [peak, peak / 2, 0] : [0];
			const labelStep = count <= 24 ? 1 : Math.ceil(count / 12);

			// Hover overlay (guide line, per-series dots, tooltip) is moved
			// imperatively with rAF throttling, so sweeping the chart never
			// re-renders the SVG; React state only flips on enter/leave.
			const [hoverOn, setHoverOn] = React.useState(false);
			const guideRef = React.useRef(null);
			const dotRefs = React.useRef([]);
			const tipRef = React.useRef(null);
			const tipLabelRef = React.useRef(null);
			const tipCompareRowRef = React.useRef(null);
			const tipCompareValueRef = React.useRef(null);
			const tipValueRefs = React.useRef([]);
			const rectRef = React.useRef(null);
			const lastRef = React.useRef(-1);
			const rafRef = React.useRef(0);

			const paintHover = (index) => {
				const hx = round(pointX(index));
				const guide = guideRef.current;
				if (guide) {
					guide.setAttribute('x1', hx);
					guide.setAttribute('x2', hx);
				}
				for (let i = 0; i < series.length; i += 1) {
					const dot = dotRefs.current[i];
					if (dot) {
						dot.setAttribute('cx', hx);
						dot.setAttribute('cy', round(pointY(series[i].values[index] || 0)));
					}
				}
				const tip = tipRef.current;
				if (tip) tip.style.left = Math.min(88, Math.max(12, (hx / chartWidth) * 100)) + '%';
				if (tipLabelRef.current) tipLabelRef.current.textContent = slotLabel(index);
				if (compare !== null && tipCompareRowRef.current !== null) {
					tipCompareRowRef.current.style.display = (compare[index] || 0) > 0 ? undefined : 'none';
					if (tipCompareValueRef.current !== null) tipCompareValueRef.current.textContent = fmt(compare[index] || 0);
				}
				for (let i = 0; i < series.length; i += 1) {
					const valueEl = tipValueRefs.current[i];
					if (valueEl) valueEl.textContent = fmt(series[i].values[index] || 0);
				}
			};
			const updateHover = (index) => {
				if (index < 0 || index >= count || index === lastRef.current) return;
				lastRef.current = index;
				paintHover(index);
			};
			// Data refresh re-renders this component; re-sync the imperative
			// overlay to the slot under the pointer.
			React.useEffect(() => {
				if (lastRef.current >= 0 && lastRef.current < count) paintHover(lastRef.current);
			});
			React.useEffect(() => () => {
				if (rafRef.current) cancelAnimationFrame(rafRef.current);
			}, []);

			const onMouseEnter = (event) => {
				if (count === 0) return;
				rectRef.current = event.currentTarget.getBoundingClientRect();
				lastRef.current = -1;
				paintHover(0);
				lastRef.current = 0;
				setHoverOn(true);
			};
			const onMouseMove = (event) => {
				if (count === 0) return;
				const rect = rectRef.current;
				if (!rect || rect.width === 0) return;
				const x = (event.clientX - rect.left) * (chartWidth / rect.width);
				const index = count > 1 ? Math.max(0, Math.min(count - 1, Math.round((x - padLeft) / stepX))) : 0;
				if (rafRef.current) cancelAnimationFrame(rafRef.current);
				rafRef.current = requestAnimationFrame(() => {
					rafRef.current = 0;
					updateHover(index);
				});
			};
			const onMouseLeave = () => {
				if (rafRef.current) {
					cancelAnimationFrame(rafRef.current);
					rafRef.current = 0;
				}
				lastRef.current = -1;
				setHoverOn(false);
			};

			const children = [h('title', { key: 'label' }, props.label)];
			// Vertical dashed grid line at every labelled slot, behind everything else.
			for (let index = 0; index < count; index += labelStep) {
				children.push(h('line', {
					key: `gridv-${index}`,
					x1: round(pointX(index)),
					x2: round(pointX(index)),
					y1: padTop,
					y2: round(padTop + innerHeight),
					className: 'dtu-grid-v'
				}));
			}
			guides.forEach((value, index) => {
				children.push(h('g', { key: `guide-${index}` }, [
					h('line', { key: 'line', x1: padLeft, x2: padLeft + innerWidth, y1: round(pointY(value)), y2: round(pointY(value)), className: 'dtu-grid' }),
					h('text', { key: 'value', x: padLeft - 8, y: round(pointY(value)) + 4, textAnchor: 'end', className: 'dtu-tick' }, fmt(value))
				]));
			});
			if (compare !== null) {
				children.push(h('polyline', {
					key: 'compare',
					points: compare.map((value, index) => `${round(pointX(index))},${round(pointY(value))}`).join(' '),
					className: 'dtu-line-cmp'
				}));
			}
			// Model lines first, so the overall total line renders on top.
			for (let i = series.length - 1; i >= 0; i -= 1) {
				const entry = series[i];
				children.push(h('polyline', {
					key: `line-${entry.key}`,
					points: curveOf(entry.values),
					className: 'dtu-line-multi',
					style: { stroke: entry.color, strokeWidth: entry.width }
				}));
			}
			for (let index = 0; index < count; index += labelStep) {
				// 只有每个点都带标签的图（近 7 天趋势传 edgeLabels）才会把标签画在最右那个点上，
				// 居中锚点会被 viewBox 右边界切掉半截，所以最后那个改成右对齐——和上面峰值标注
				// 同一套靠边换锚点的做法。两张旧图不传这个参数，标签位置一个像素都不动。
				const edge = props.edgeLabels === true && index === count - 1;
				children.push(h('text', {
					key: `tick-${index}`,
					x: round(pointX(index)),
					y: chartHeight - 10,
					textAnchor: edge ? 'end' : 'middle',
					className: 'dtu-tick'
				}, slotLabel(index)));
			}
			if (typeof props.peakLabel === 'string' && props.peakLabel.length > 0 && count > 0) {
				let peakIndex = -1;
				for (let index = 0; index < count; index += 1) {
					const value = series[0].values[index] || 0;
					if (value > 0 && (peakIndex === -1 || value > (series[0].values[peakIndex] || 0))) peakIndex = index;
				}
				if (peakIndex >= 0) {
					const px = pointX(peakIndex);
					const anchor = px < padLeft + 70 ? 'start' : px > padLeft + innerWidth - 70 ? 'end' : 'middle';
					children.push(h('text', {
						key: 'peak-mark',
						x: round(anchor === 'start' ? px - 6 : anchor === 'end' ? px + 6 : px),
						y: round(Math.max(padTop - 2, pointY(series[0].values[peakIndex] || 0) - 10)),
						textAnchor: anchor,
						className: 'dtu-peakmark'
					}, props.peakLabel));
				}
			}
			const overlayVisible = hoverOn && count > 0;
			children.push(h('g', {
				key: 'overlay',
				style: { display: overlayVisible ? undefined : 'none' }
			}, [
				h('line', {
					key: 'guide',
					ref: guideRef,
					x1: round(pointX(0)),
					x2: round(pointX(0)),
					y1: padTop,
					y2: round(padTop + innerHeight),
					className: 'dtu-guide'
				}),
				...series.map((entry, i) => h('circle', {
					key: `dot-${entry.key}`,
					ref: (el) => { dotRefs.current[i] = el; },
					cx: round(pointX(0)),
					cy: round(pointY(entry.values[0] || 0)),
					r: 3.2,
					className: 'dtu-dot-multi',
					style: { stroke: entry.color, fill: 'var(--dsw-alias-settings-card-fill)' }
				}))
			]));
			const svg = h('svg', {
				key: 'svg',
				className: 'dtu-svg',
				viewBox: `0 0 ${chartWidth} ${chartHeight}`,
				role: 'img',
				'aria-label': props.label,
				onMouseEnter: onMouseEnter,
				onMouseMove: onMouseMove,
				onMouseLeave: onMouseLeave
			}, children);
			const tip = h('div', {
				key: 'tip',
				ref: tipRef,
				className: 'dtu-tip',
				style: {
					left: '12%',
					top: '8%',
					transform: 'translate(-50%, 0)',
					display: overlayVisible ? undefined : 'none'
				}
			}, [
				h('div', { key: 'label', className: 'dtu-tip-label', ref: tipLabelRef }, '00:00'),
				...series.map((entry, i) => h('div', {
					key: `row-${entry.key}`,
					className: 'dtu-tip-row',
					'data-strong': entry.key === 'total' ? 'true' : 'false'
				}, [
					h('span', { key: 'label' }, entry.label),
					h('span', { key: 'value', ref: (el) => { tipValueRefs.current[i] = el; } }, fmt(entry.values[0] || 0))
				])),
				compare !== null ? h('div', {
					key: 'compare-row',
					ref: tipCompareRowRef,
					className: 'dtu-tip-row',
					'data-strong': 'false',
					style: { display: 'none' }
				}, [
					h('span', { key: 'label' }, typeof props.compareLabel === 'string' ? props.compareLabel : ''),
					h('span', { key: 'value', ref: tipCompareValueRef }, '0')
				]) : null
			]);
			return h('div', { className: props.wrapperClass || 'dtu-chart' }, [svg, tip]);
		}

		function StatCard(props) {
			return h('div', { className: 'dtu-stat' }, [
				h('div', { key: 'label', className: 'dtu-stat-label' }, props.label),
				h('div', { key: 'value', className: 'dtu-stat-value' }, props.value),
				props.detail === void 0 ? null : h('div', { key: 'detail', className: 'dtu-stat-detail' }, props.detail)
			]);
		}

		/** Plain string table: the 总账 rows mix tokens and CNY, so the fmt context does not apply. */
		function RepoTable(props) {
			return h('table', { className: 'dtu-table' }, [
				h('caption', { key: 'caption', className: 'dtu-caption' }, props.caption),
				h('thead', { key: 'head' }, h('tr', null, props.columns.map((column) => h('th', { key: column, scope: 'col' }, column)))),
				h('tbody', { key: 'body' }, props.rows.map((cells, index) => h('tr', { key: String(index) }, cells.map((cell, column) => h('td', { key: index + '-' + column }, cell)))))
			]);
		}

		function DetailTable(props) {
			const expandable = typeof props.subrowsOf === 'function' && typeof props.onToggle === 'function';
			return h('table', { className: 'dtu-table' }, [
				h('caption', { key: 'caption', className: 'dtu-caption' }, props.caption),
				h('thead', { key: 'head' }, h('tr', null, props.columns.map((column) => h('th', {
					key: column,
					scope: 'col'
				}, column)))),
				h('tbody', { key: 'body' }, props.rows.flatMap((row, index) => {
					const cells = row.map((cell, cellIndex) => h('td', {
						key: `${index}-${cellIndex}`
					}, cell));
					const expandable = typeof props.subrowsOf === 'function' && typeof props.onToggle === 'function';
					if (!expandable) return [h('tr', { key: `r-${index}` }, cells)];
					const open = props.openOf(index) === true;
					cells[0] = h('td', { key: `${index}-0` }, [
						h('span', { key: 'caret', className: 'dtu-caret' }, open ? '▾' : '▸'),
						row[0]
					]);
					const subs = open ? (props.subrowsOf(index) ?? []) : [];
					return [h('tr', {
						key: `r-${index}`,
						className: 'dtu-row-exp',
						onClick: () => props.onToggle(index)
					}, cells)].concat(subs.map((sub, subIndex) => h('tr', {
						key: `${index}-s${subIndex}`,
						className: 'dtu-subrow'
					}, sub.map((cell, cellIndex) => h('td', {
						key: `${index}-s${subIndex}-${cellIndex}`
					}, cell)))));
				}))
			]);
		}

			/** Cache hit rate from a TOKEN row: cache read ÷ (input + cache read); '—' when the model reports no cache read. */
			function hitRateOf(tokenRow) {
				const input = Number(tokenRow && tokenRow.input) || 0;
				const cache = Number(tokenRow && tokenRow.cache) || 0;
				if (cache <= 0) return '—';
				return ((cache / (input + cache)) * 100).toFixed(1) + '%';
			}

			/** Same rate over the models that do report cache reads — footer ignores non-reporting models. */
			function hitRateTotal(tokenRows) {
				let input = 0;
				let cache = 0;
				for (const row of Array.isArray(tokenRows) ? tokenRows : []) {
					const value = Number(row && row.cache) || 0;
					if (value <= 0) continue;
					cache += value;
					input += Number(row && row.input) || 0;
				}
				if (cache <= 0) return '—';
				return ((cache / (input + cache)) * 100).toFixed(1) + '%';
			}

		/** Per-model breakdown table with a share bar in the first cell. */
		function ModelTable(props) {
			const fmt = useFmt();
			const t = props.t;
			const rows = props.rows;
			const total = props.total;
			return h('table', { className: 'dtu-table dtu-modeltable' }, [
				h('caption', { key: 'caption', className: 'dtu-caption' }, props.caption),
				h('thead', { key: 'head' }, h('tr', null, [t('col.model'), t('col.input'), t('col.cache'), t('col.output'), t('col.total'), t('col.share')].map((column) => h('th', {
					title: column === t('col.cache') ? t('hint.cache') : void 0,
					key: column,
					scope: 'col'
				}, column)))),
				h('tbody', { key: 'body' }, rows.map((row, index) => {
					const share = total > 0 ? (row.total / total) * 100 : 0;
					return h('tr', { key: `${index}` }, [
						h('td', { key: `${index}-0` }, [
							h('div', { key: 'bar', className: 'dtu-share' }, h('i', { key: 'fill', className: 'dtu-share-fill', style: { width: share.toFixed(1) + '%' } })),
							h('div', { key: 'name', className: 'dtu-model-name', title: row.model }, row.model)
						]),
						h('td', { key: `${index}-1` }, fmt(row.input)),
						h('td', { key: `${index}-1c` }, [
							fmt(row.cache),
							h('span', { key: 'hit', className: 'dtu-pct' }, hitRateOf(props.hitRows === void 0 ? row : props.hitRows.get(row.model)))
						]),
						h('td', { key: `${index}-2` }, fmt(row.output)),
						h('td', { key: `${index}-3` }, fmt(row.total)),
								h('td', { key: `${index}-5` }, share.toFixed(1) + '%')
					]);
				})),
				props.footer === void 0 ? null : h('tfoot', { key: 'foot' }, h('tr', null, props.footer.map((cell, cellIndex) => h('td', {
					key: `${cellIndex}`
				}, cell))))
			]);
		}

		/**
		 * Slot × model matrix: one row per slot (hour or day), one column per model.
		 * `renderLabel(slot, index)` renders the first column, `firstColHeader` its header.
		 */
		/**
		 * Donut chart of a small number of slices (model-source groups).
		 * Center shows the grand total; hovering a slice pins a tip with the
		 * group's usage, share and member models (same fixed-tip convention
		 * as the line charts).
		 */

		function ModelMatrix(props) {
			const fmt = useFmt();
			const t = props.t;
			const slots = props.slots;
			const models = props.models;
			const grand = slots.reduce((acc, slot) => acc + slot.total, 0);
			const renderLabel = typeof props.renderLabel === 'function' ? props.renderLabel : (slot) => `${pad2(slot.hour)}:00`;
			const keyOf = typeof props.keyOf === 'function' ? props.keyOf : (slot) => String(slot.hour);
			const firstColHeader = props.firstColHeader !== void 0 ? props.firstColHeader : t('col.hour');
			const modelTotals = new Map();
			for (const slot of slots) {
				for (const entry of slot.models) modelTotals.set(entry.model, (modelTotals.get(entry.model) ?? 0) + entry.total);
			}
			// 转置布局：行 = 模型、列 = 时段/日期（每日 × 模型表用），合计逻辑与常规模板互为镜像
			if (props.transposed === true) {
				const slotMaps = slots.map((slot) => new Map(slot.models.map((entry) => [entry.model, entry])));
				return h('table', { className: 'dtu-table dtu-matrix dtu-matrix-t' }, [
					h('caption', { key: 'caption', className: 'dtu-caption' }, props.caption),
					h('thead', { key: 'head' }, h('tr', null, [
						h('th', { key: 'label', scope: 'col' }, firstColHeader),
						...slots.map((slot, index) => h('th', { key: `s-${keyOf(slot, index)}`, scope: 'col' }, renderLabel(slot, index))),
						h('th', { key: 'total', scope: 'col' }, t('col.total'))
				])),
					h('tbody', { key: 'body' }, models.map((model) =>
						h('tr', { key: `r-${model}` }, [
							h('td', { key: 'label', className: 'dtu-mh', title: model }, model),
							...slots.map((slot, index) => {
								const entry = slotMaps[index].get(model);
								return h('td', { key: `c-${keyOf(slot, index)}`, className: 'dtu-num' }, entry === void 0 ? '—' : fmt(entry.total));
							}),
							h('td', { key: 'total', className: 'dtu-num dtu-strong' }, [
								fmt(modelTotals.get(model) ?? 0),
								grand > 0 ? h('span', { key: 'pct', className: 'dtu-pct' }, `${(((modelTotals.get(model) ?? 0) / grand) * 100).toFixed(1)}%`) : null
							])
						])
				)),
					h('tfoot', { key: 'foot' }, h('tr', null, [
						h('td', { key: 'label' }, t('row.total')),
						...slots.map((slot, index) =>
							h('td', { key: `s-${keyOf(slot, index)}`, className: 'dtu-num dtu-sum' }, [
								fmt(slot.total),
								grand > 0 ? h('span', { key: 'pct', className: 'dtu-pct dtu-hl' }, `${((slot.total / grand) * 100).toFixed(1)}%`) : null
							])
						),
						h('td', { key: 'grand', className: 'dtu-num dtu-strong' }, [
							fmt(grand),
							grand > 0 ? h('span', { key: 'pct', className: 'dtu-pct' }, '100%') : null
						])
				]))
				]);
			}
			return h('table', { className: 'dtu-table dtu-matrix' }, [
				h('caption', { key: 'caption', className: 'dtu-caption' }, props.caption),
				h('thead', { key: 'head' }, h('tr', null, [
					h('th', { key: 'label', scope: 'col' }, firstColHeader),
					...models.map((model) => h('th', { key: `m-${model}`, scope: 'col', className: 'dtu-mh', title: model }, model)),
					h('th', { key: 'total', scope: 'col' }, t('col.total'))
				])),
				h('tbody', { key: 'body' }, slots.map((slot, index) => {
					const byModel = new Map(slot.models.map((entry) => [entry.model, entry]));
					return h('tr', { key: `r-${keyOf(slot, index)}` }, [
						h('td', { key: 'label' }, renderLabel(slot, index)),
						...models.map((model) => {
							const entry = byModel.get(model);
							return h('td', { key: `c-${model}`, className: 'dtu-num' }, entry === void 0 ? '—' : fmt(entry.total));
						}),
						h('td', { key: 'total', className: 'dtu-num dtu-strong' }, [
							fmt(slot.total),
							grand > 0 ? h('span', { key: 'pct', className: 'dtu-pct' }, `${((slot.total / grand) * 100).toFixed(1)}%`) : null
						])
					]);
				})),
				h('tfoot', { key: 'foot' }, (() => {
					const grand = slots.reduce((acc, slot) => acc + slot.total, 0);
					return h('tr', null, [
						h('td', { key: 'label' }, t('row.total')),
						...models.map((model) => {
							const total = modelTotals.get(model) ?? 0;
							return h('td', { key: `s-${model}`, className: 'dtu-num dtu-sum' }, [
								fmt(total),
								grand > 0 ? h('span', { key: 'pct', className: 'dtu-pct' }, `${((total / grand) * 100).toFixed(1)}%`) : null
							]);
						}),
						h('td', { key: 'grand', className: 'dtu-num dtu-strong' }, [
							fmt(grand),
							grand > 0 ? h('span', { key: 'pct', className: 'dtu-pct' }, '100%') : null
						])
					]);
				})())
			]);
		}

		/** Sidebar entry icon: axes plus a rising usage line. */
		function TokenIcon(props) {
			const size = typeof props.size === 'number' && props.size > 0 ? props.size : 20;
			return h('svg', {
				className: 'dtu-icon',
				width: size,
				height: size,
				viewBox: '0 0 24 24',
				fill: 'none',
				stroke: 'currentColor',
				strokeWidth: 1.8,
				strokeLinecap: 'round',
				strokeLinejoin: 'round',
				'aria-hidden': 'true',
				'data-active': props.active === true ? 'true' : 'false'
			}, [
				h('path', { key: 'frame', d: 'M4 4v16h16' }),
				h('path', { key: 'line', d: 'M7.5 14.5l3.5-4.5 2.8 2.8 4.7-6' })
			]);
		}

		function TokenUsageTab(props) {
			const request = props.request;
			const [mode, setMode] = React.useState('tokens');
			// scope 只换数据源：本机账本 或 仓库总账；页面永远还是那两页（token / 费用）。
			const [scope, setScope] = React.useState('local');
			const fmt = mode === 'cost' ? formatCny : formatTokens;
			const t = props.t;
			const readLocaleRevision = props.readLocaleRevision;
			const onLocaleChange = props.onLocaleChange;
			const [localeRevision, setLocaleRevision] = React.useState(() => readLocaleRevision());
			const [state, setState] = React.useState({ status: 'loading', data: null, error: null });
			const [sync, setSync] = React.useState({ status: 'idle', text: null, detail: null });
			const requestSync = props.requestSync;
			const syncBusy = sync.status === 'busy';
			const runSync = async () => {
				if (syncBusy) return;
				setSync({ status: 'busy', text: null, detail: null });
				try {
					const value = await requestSync();
					const latest = value !== null && typeof value === 'object' ? value.latest : null;
					const changed = value === null || typeof value !== 'object' || value.changed !== false;
					if (scope === 'repo') setRepo({ status: 'idle', data: null, error: null });
					setSync({
						status: 'done',
						text: changed ? t('sync.done', { commit: String(value?.commit ?? ''), cost: formatCny(latest?.cost ?? 0) }) : t('sync.uptodate'),
						detail: null
					});
				} catch (error) {
					setSync({ status: 'error', text: null, detail: error instanceof Error ? error.message : String(error) });
				}
			};
			const requestRef = React.useRef(request);
			requestRef.current = request;

			React.useEffect(() => onLocaleChange(() => setLocaleRevision(readLocaleRevision())), []);

			React.useEffect(() => {
				let cancelled = false;
				let busy = false;
				const controller = new AbortController();
				const load = async () => {
					if (busy) return;
					busy = true;
					try {
						const result = await requestRef.current(controller.signal);
						if (cancelled) return;
						// directCall already unwraps the {ok, value} envelope, so a
						// successful call hands back the summary value itself.
						if (result === null || result === void 0) {
							throw new Error('empty response');
						}
						setState({ status: 'ready', data: result, error: null });
					} catch (error) {
						if (cancelled || controller.signal.aborted) return;
						const message = error instanceof Error ? error.message : String(error);
						setState((previous) => ({
							status: previous.data === null ? 'error' : 'ready',
							data: previous.data,
							error: message
						}));
					} finally {
						busy = false;
					}
				};
				load();
				const timer = window.setInterval(load, REFRESH_MS);
				return () => {
					cancelled = true;
					controller.abort();
					window.clearInterval(timer);
				};
			}, []);

			// 总账 视图：只在切到这个 tab 时读一次仓库文件，不跟着摘要的轮询跑。
			const [repo, setRepo] = React.useState({ status: 'idle', data: null, error: null });
			const requestRepo = props.requestRepo;
			const loadRepo = async () => {
				setRepo({ status: 'loading', data: null, error: null });
				try {
					setRepo({ status: 'ready', data: await requestRepo(), error: null });
				} catch (error) {
					setRepo({ status: 'error', data: null, error: error instanceof Error ? error.message : String(error) });
				}
			};
			React.useEffect(() => {
				if (scope === 'repo' && repo.status === 'idle') loadRepo();
			}, [scope, mode, repo.status]);

			const syncLabel = state.data?.scanning === true
				? t('sync.scanning')
				: syncBusy
					? t('sync.busy')
					: sync.status === 'error'
						? t('sync.retry')
						: sync.status === 'done' && typeof sync.text === 'string' ? sync.text : t('sync.idle');
			const modeRow = h('div', { key: 'modes', className: 'dtu-modes' }, [
				h('button', {
					key: 'tokens',
					type: 'button',
					className: 'dtu-mode' + (scope === 'local' && mode === 'tokens' ? ' dtu-mode-on' : ''),
					onClick: () => { setScope('local'); setMode('tokens'); }
				}, t('heading')),
				h('button', {
					key: 'cost',
					type: 'button',
					className: 'dtu-mode' + (scope === 'local' && mode === 'cost' ? ' dtu-mode-on' : ''),
					onClick: () => { setScope('local'); setMode('cost'); }
				}, t('heading.cost')),
				h('button', {
					key: 'repo',
					type: 'button',
					className: 'dtu-mode' + (scope === 'repo' ? ' dtu-mode-on' : ''),
					title: t('repo.tip'),
					onClick: () => { if (repo.status !== 'idle') setRepo({ status: 'idle', data: null, error: null }); setScope('repo'); }
				}, t('heading.repo')),
				h('button', {
					key: 'sync',
					type: 'button',
					className: 'dtu-sync' + (sync.status === 'done' ? ' dtu-sync-done' : sync.status === 'error' ? ' dtu-sync-error' : ''),
					style: { marginLeft: 'auto' },
					disabled: syncBusy || state.data?.scanning === true,
					title: t('sync.tip'),
					onClick: runSync
				}, syncLabel)
			]);

			if (scope === 'repo') {
				// 顶部与本机两页逐像素一致：同样的标题、标语、按钮；仓库信息只放在页尾小字。
				const bodyTitle = t(mode === 'cost' ? 'heading.cost' : 'heading');
				const bodySubtitle = (zone) => t(mode === 'cost' ? 'subtitle.cost' : 'subtitle', { zone });
				const zoneName = typeof state.data?.timeZone === 'string' && state.data.timeZone.length > 0 ? state.data.timeZone : 'local';
				const plainHead = h('header', { key: 'head', className: 'dtu-head dtu-area-head' }, [
					h('div', { key: 'title', className: 'dtu-title' }, bodyTitle),
					h('div', { key: 'subtitle', className: 'dtu-note' }, bodySubtitle(zoneName)),
					modeRow
				]);
				if (repo.status === 'idle' || repo.status === 'loading') {
					return h('section', { className: 'dtu-root' }, [plainHead, h('div', { key: 'note', className: 'dtu-note' }, t('repo.loading'))]);
				}
				if (repo.status === 'error') {
					return h('section', { className: 'dtu-root' }, [plainHead, h('div', { key: 'error', className: 'dtu-error' }, repo.error)]);
				}
				const ledger = repo.data;
				if (ledger.available !== true) {
					return h('section', { className: 'dtu-root' }, [plainHead, h('div', { key: 'missing', className: 'dtu-note' }, t('repo.missing', { reason: String(ledger.reason ?? '') }))]);
				}
				if (ledger.tokens === void 0 || ledger.cost === void 0) {
					return h('section', { className: 'dtu-root' }, [plainHead, h('div', { key: 'stale', className: 'dtu-note' }, t('repo.restart'))]);
				}
				const machines = Array.isArray(ledger.machines) ? ledger.machines : [];
				const machineLine = machines.map((machine) => String(machine.machine ?? '') + ' ' + formatTokens(machine.total) + ' / ' + formatCny(machine.cost)).join(' · ');
				const repoNote = t('repo.from', { at: String(ledger.updatedAt ?? ''), count: String(machines.length), days: String(Array.isArray(ledger.tokens.allTimeDays) ? ledger.tokens.allTimeDays.length : 0) }) + (machineLine === '' ? '' : ' · ' + machineLine);
				// 总账是外层页，token 用量 / 花费 是它下面的两个子页，样式与上面那排按钮一致。
				const subRow = h('div', { key: 'submodes', className: 'dtu-modes', style: { marginLeft: '12px', marginBottom: '2px' } }, [
					h('button', { key: 'sub-tokens', type: 'button', className: 'dtu-mode' + (mode === 'tokens' ? ' dtu-mode-on' : ''), onClick: () => setMode('tokens') }, t('heading')),
					h('button', { key: 'sub-cost', type: 'button', className: 'dtu-mode' + (mode === 'cost' ? ' dtu-mode-on' : ''), onClick: () => setMode('cost') }, t('heading.cost'))
				]);
				return renderBody(mode === 'cost' ? ledger.cost : ledger.tokens, mode, bodyTitle, bodySubtitle, [repoNote], subRow, modeRow, ledger.trend, ledger.machineHours, ledger.machineTodayHours);
			}

			if (state.status === 'loading') {
				return h('section', { className: 'dtu-root' }, h('div', { className: 'dtu-note' }, t('state.loading')));
			}
			if (state.data === null) {
				return h('section', { className: 'dtu-root' }, [
					h('div', { key: 'title', className: 'dtu-title' }, t(mode === 'cost' ? 'heading.cost' : 'heading')),
					h('div', { key: 'error', className: 'dtu-error' }, `${t('state.error')}: ${state.error ?? ''}`)
				]);
			}

			// 面板正文只依赖 (data, mode, 标题, 标语)：本机账本与仓库总账共用这一段，
			// 「所有机器总账」页因此和 Token 用量 / 费用两页长得一模一样。
			// bodyTrend / bodyHours：只有总账传得进来（总账的 tokens/cost 必须与本机两页逐字段同形，
			// 所以这两张机器图不塞在那两套数据里，各走一个参数）。本机两页不传，两张卡都不渲染。
			function renderBody(bodyData, bodyMode, bodyTitle, subtitleOf, bodyNotes, bodyExtra, bodyModes, bodyTrend, bodyHours, bodyTodayHours) {
				const mode = bodyMode;
				const fmt = mode === 'cost' ? formatCny : formatTokens;
				const data = bodyData;
			if (mode === 'cost' && data === null) {
				return h('section', { className: 'dtu-root' }, [
					h('div', { key: 'title', className: 'dtu-title' }, t('heading.cost')),
					h('div', { key: 'legacy', className: 'dtu-note' }, t('cost.legacy'))
				]);
			}
			const zone = typeof data.timeZone === 'string' && data.timeZone.length > 0 ? data.timeZone : 'local';
			const dayTierScale = mode === 'cost' ? 'cost' : 'tokens';
			const dayRows = Array.isArray(data.days) ? data.days.map(bucketOf) : [];
			const dayKeys = Array.isArray(data.days) ? data.days.map((row) => String(row.key)) : [];
			// Single-day extremes over the whole recorded history; the minimum skips zero days.
			const allTimeDays = Array.isArray(data.allTimeDays) ? data.allTimeDays : [];
			const allTimeDayRows = allTimeDays.map(bucketOf);
			const dayExtremes = (() => {
				let max = -1;
				let min = -1;
				for (let index = 0; index < allTimeDayRows.length; index += 1) {
					const total = allTimeDayRows[index].total;
					if (total > 0) {
						if (max === -1 || total > allTimeDayRows[max].total) max = index;
						if (min === -1 || total < allTimeDayRows[min].total) min = index;
					}
				}
				return { max, min };
			})();
			const dayLabel = (index) => `${allTimeDays[index].key.slice(5).replace('-', '/')} ${t(WEEKDAYS[Number(allTimeDays[index].dow) || 0])}`;
			const dayDetail = (index) => {
				const counts = allTimeDayRows[index];
				const breakdown = counts.cache > 0
					? t('detail.inOutCache', { input: fmt(counts.input), cache: fmt(counts.cache), output: fmt(counts.output) })
					: t('detail.inOut', { input: fmt(counts.input), output: fmt(counts.output) });
				return `${dayLabel(index)} · ${breakdown}`;
			};
			const week = bucketOf(data.week);
			const allTime = bucketOf(data.allTime);
			const allTimeModels = Array.isArray(data.allTimeByModel) ? data.allTimeByModel : [];
			// Hit rate is a token ratio: in cost mode `data` carries CNY amounts while
			// state.data still holds the token rows, so the rate always reads the token ledger.
			const tokenRowsOf = (key) => new Map((state.data !== null && Array.isArray(state.data[key]) ? state.data[key] : []).map((row) => [row.model, row]));
			const weekTokenRows = tokenRowsOf('byModel');
			const allTokenRows = tokenRowsOf('allTimeByModel');
			// 仓库总账的上限只到某个机器最后一次同步的那天，所以缺 allSince 时退回到第一天。
			const allSince = Number(data.allSince) > 0
				? Number(data.allSince)
				: Array.isArray(data.allTimeDays) && data.allTimeDays.length > 0 ? Date.parse(String(data.allTimeDays[0].key) + 'T00:00:00') : Number.NaN;
			const fmtDate = (time) => {
				const date = new Date(time);
				return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
			};
			const hourSlots = (Array.isArray(data.hours) ? data.hours : []).map((bucket, hour) => {
				const counts = bucketOf(bucket);
				return {
					hour,
					input: counts.input,
					output: counts.output,
					cache: counts.cache,
					total: counts.total,
					calls: counts.calls,
					models: bucket !== null && typeof bucket === 'object' && Array.isArray(bucket.models) ? bucket.models : []
				};
			});
			const hourModelColumns = (() => {
				const totals = new Map();
				for (const slot of hourSlots) {
					for (const entry of slot.models) totals.set(entry.model, (totals.get(entry.model) ?? 0) + entry.total);
				}
				return [...totals.entries()].sort((left, right) => right[1] - left[1]).map(([model]) => model);
			})();
			const dayMatrixSlots = (Array.isArray(data.days) ? data.days : []).map((row) => ({
				total: Number(row.total) || 0,
				models: Array.isArray(row.models) ? row.models : []
			}));
			const dayModelColumns = (() => {
				const totals = new Map();
				for (const slot of dayMatrixSlots) {
					for (const entry of slot.models) totals.set(entry.model, (totals.get(entry.model) ?? 0) + entry.total);
				}
				return [...totals.entries()].sort((left, right) => right[1] - left[1]).map(([model]) => model);
			})();
			// All-time by-slot series: totals plus the per-day average over the covered days
			// (first recorded event through today).
			const daysCovered = (() => {
				if (!(allSince > 0)) return 1;
				const start = new Date(allSince);
				start.setHours(0, 0, 0, 0);
				const now = new Date();
				now.setHours(0, 0, 0, 0);
				return Math.max(1, Math.round((now.getTime() - start.getTime()) / 86_400_000) + 1);
			})();
			const allSlots = Array.isArray(data.hourOfDayAll) ? data.hourOfDayAll : [];
			const allHalfSlots = Array.isArray(data.halfOfDayAll) ? data.halfOfDayAll : [];
			// Today's 30-minute rows feed the today chart: { slot, input, output, cache, total, calls, models[] }.
			const halfSlots = (Array.isArray(data.halfHours) ? data.halfHours : []).map((bucket, slot) => {
				const counts = bucketOf(bucket);
				return {
					slot,
					input: counts.input,
					output: counts.output,
					cache: counts.cache,
					total: counts.total,
					calls: counts.calls,
					models: bucket !== null && typeof bucket === 'object' && Array.isArray(bucket.models) ? bucket.models : []
				};
			});
			// All-time average per 30-min slot (total / covered days): the red dashed comparison line
			// of the today chart, same convention as the daily chart's all-time average.
			const halfCompare = allHalfSlots.length === 48 && daysCovered > 1
				? allHalfSlots.map((slot) => (Number(slot.total) || 0) / daysCovered)
				: null;
			const halfLabel = (slot) => `${pad2(Math.floor(slot / 2))}:${slot % 2 === 1 ? '30' : '00'}`;
			let peakHalf = null;
			for (const slot of halfSlots) {
				if (slot.total > 0 && (peakHalf === null || slot.total > peakHalf.total)) peakHalf = slot;
			}
			// Multi-series for the today chart: overall total plus one line per model active today
			// (top seven by today's total); brand color for the total, the shared palette for the models.
			const todayModelColumns = (() => {
				const totals = new Map();
				for (const slot of halfSlots) {
					for (const entry of slot.models) totals.set(entry.model, (totals.get(entry.model) ?? 0) + entry.total);
				}
				return [...totals.entries()].sort((left, right) => right[1] - left[1]).slice(0, MODEL_COLORS.length).map(([model]) => model);
			})();
			const todaySeries = [{
				key: 'total',
				label: t('col.total'),
				color: 'var(--dsw-alias-brand-primary)',
				width: 2.5,
				values: halfSlots.map((slot) => slot.total)
			}].concat(todayModelColumns.map((model, index) => ({
				key: `m-${model}`,
				label: model,
				color: MODEL_COLORS[index % MODEL_COLORS.length],
				width: 1.6,
				values: halfSlots.map((slot) => {
					const match = slot.models.find((m) => m.model === model);
					return match ? Number(match.total) || 0 : 0;
				})
			})));

			// Multi-series for the by-slot chart (all time): overall total plus one line
			// per model; brand color for the total, a fixed palette for the models.
			const slotSeries = [{
				key: 'total',
				label: t('col.total'),
				color: 'var(--dsw-alias-brand-primary)',
				width: 2.5,
				values: allSlots.map((slot) => Number(slot.total) || 0)
			}].concat(allTimeModels.map((entry, index) => ({
				key: `m-${entry.model}`,
				label: entry.model,
				color: MODEL_COLORS[index % MODEL_COLORS.length],
				width: 1.6,
				values: allSlots.map((slot) => {
					const match = Array.isArray(slot.models) ? slot.models.find((m) => m.model === entry.model) : void 0;
					return match ? Number(match.total) || 0 : 0;
				})
			})));

		// 近 7 天各机器趋势（只有总账把 bodyTrend 传进来，本机两页不传，卡片因此只出现在总账）：
		// 一台机器一条线，日期键就是 Host 传下来的那 7 根柱子的同一天键序列，于是
		// 「各条线某天相加」恒等于柱状图当天的柱子，同一页不会有两套「近 7 天」。
		const trend = bodyTrend !== null && typeof bodyTrend === 'object' ? bodyTrend : null;
		const trendDays = trend !== null && Array.isArray(trend.days) ? trend.days.map(String) : [];
		const trendSeries = (trend !== null && Array.isArray(trend.series) ? trend.series : []).map((entry, index) => {
			const raw = Array.isArray(mode === 'cost' ? entry.cost : entry.tokens) ? (mode === 'cost' ? entry.cost : entry.tokens) : [];
			return {
				key: 'machine-' + String(entry.machine ?? index),
				label: String(entry.machine ?? ''),
				color: MODEL_COLORS[index % MODEL_COLORS.length],
				width: 2,
				// 与 trendDays 逐位对齐：Host 已经补齐过缺的那天，这里只兜个底。
				values: trendDays.map((_, dayIndex) => Number(raw[dayIndex]) || 0)
			};
		});
		// 卡片渲染与否决定页脚要不要让一行（见 CSS 里 data-trend 那条规则），两处必须同一个条件。
		const trendOn = trendDays.length > 1 && trendSeries.length > 0;
		const trendEmpty = trendSeries.every((entry) => entry.values.every((value) => value === 0));
		const trendLabel = (index) => {
			const key = trendDays[index] ?? '';
			const dow = key.length === 10 ? new Date(key + 'T00:00:00').getDay() : 0;
			return key.slice(5).replace('-', '/') + ' ' + t(WEEKDAYS[dow] ?? WEEKDAYS[0]);
		};

		// 各机器各小时（只有总账传 bodyHours）：与上面那张趋势图同一个数据源（machines/<机器>.json），
		// 只是把「日行 × 7 天」换成「时段行 × 24 小时」，所以卡片紧贴在趋势图下面、图例里也带这台机器的
		// 全部时间合计。小时轴由 Host 给（0..23），这里只兜底长度。
		const hours = bodyHours !== null && typeof bodyHours === 'object' ? bodyHours : null;
		const hourAxis = hours !== null && Array.isArray(hours.hours) ? hours.hours.map(Number) : [];
		const hourSeries = (hours !== null && Array.isArray(hours.series) ? hours.series : []).map((entry, index) => {
			const raw = Array.isArray(mode === 'cost' ? entry.cost : entry.tokens) ? (mode === 'cost' ? entry.cost : entry.tokens) : [];
			return {
				key: 'hourmachine-' + String(entry.machine ?? index),
				label: String(entry.machine ?? ''),
				color: MODEL_COLORS[index % MODEL_COLORS.length],
				width: 2,
				values: hourAxis.map((_, hourIndex) => Number(raw[hourIndex]) || 0)
			};
		});
		const hoursOn = hourAxis.length > 1 && hourSeries.length > 0;
		const hoursEmpty = hourSeries.every((entry) => entry.values.every((value) => value === 0));

		// 今日各来源每小时（只有总账传 bodyTodayHours）：同一份 machines/<机器>.json，
		// 但只取今天那一行，把半小时槽归成 24 个小时点。本机两页不传 → 卡片不渲染。
		const todayHours = bodyTodayHours !== null && typeof bodyTodayHours === 'object' ? bodyTodayHours : null;
		const todayHourAxis = todayHours !== null && Array.isArray(todayHours.hours) ? todayHours.hours.map(Number) : [];
		const todayHourDay = todayHours !== null && typeof todayHours.day === 'string' ? todayHours.day : '';
		const todayHourSeries = (todayHours !== null && Array.isArray(todayHours.series) ? todayHours.series : []).map((entry, index) => {
			const raw = Array.isArray(mode === 'cost' ? entry.cost : entry.tokens) ? (mode === 'cost' ? entry.cost : entry.tokens) : [];
			return {
				key: 'todayhourmachine-' + String(entry.machine ?? index),
				label: String(entry.machine ?? ''),
				color: MODEL_COLORS[index % MODEL_COLORS.length],
				width: 2,
				values: todayHourAxis.map((_, hourIndex) => Number(raw[hourIndex]) || 0)
			};
		});
		const todayHoursOn = todayHourDay !== '' && todayHourAxis.length > 1 && todayHourSeries.length > 0;
		const todayHoursEmpty = todayHourSeries.every((entry) => entry.values.every((value) => value === 0));

		const dayTicks = dayRows.map((bucket, index) => [
				t(WEEKDAYS[Array.isArray(data.days) ? Number(data.days[index].dow) || 0 : 0]),
				dayKeys[index].slice(5).replace('-', '/')
			]);

			const activeHours = hourSlots.filter((slot) => slot.calls > 0);
			// Daily average over the WHOLE recorded span — all-time total ÷ covered days
			// (the first recorded event's local day through today), the same denominator
			// the all-time by-slot card uses.
			const allDailyAverage = allTime.total / daysCovered;
			const footnotes = Array.isArray(bodyNotes) ? bodyNotes.slice() : [];
			if (data.scanning === true) {
				footnotes.push(t('state.scanning', { done: Number(data.sessions) || 0, left: Number(data.queued) || 0 }));
			}
			if (Number(data.unreadable) > 0) footnotes.push(t('state.partial', { count: Number(data.unreadable) }));
			if (typeof data.problem === 'string' && data.problem.length > 0) {
				footnotes.push(t('state.problem', { message: data.problem }));
			}
			if (state.error !== null) footnotes.push(t('state.stale', { message: state.error }));
			if (sync.status === 'error' && typeof sync.detail === 'string') footnotes.push(t('sync.retry') + '：' + sync.detail);

			return h(FmtContext.Provider, { value: fmt }, h('section', { className: 'dtu-root', 'data-locale-revision': localeRevision, 'data-trend': trendOn ? 'on' : 'off', 'data-hours': hoursOn ? 'on' : 'off', 'data-todayhours': todayHoursOn ? 'on' : 'off' }, [
				h('header', { key: 'head', className: 'dtu-head dtu-area-head' }, [
					h('div', { key: 'title', className: 'dtu-title' }, bodyTitle),
					h('div', { key: 'subtitle', className: 'dtu-note' }, subtitleOf(zone)),
				bodyModes,
				// 子页切换放进 header 里面：section 直接子元素的个数与顺序必须和本机两页一模一样，
				// 宽屏网格靠 dtu-area-* 认领格子，多一个或少一个子元素都会在网格里留下空行。
				bodyExtra === null || bodyExtra === void 0 ? null : bodyExtra
				]),
				h('div', { key: 'stats', className: 'dtu-stats dtu-area-stats' }, [
					h(StatCard, {
						key: 'week',
						label: t('stat.week'),
						value: fmt(week.total),
						detail: week.cache > 0
							? t('detail.inOutCache', { input: fmt(week.input), cache: fmt(week.cache), output: fmt(week.output) })
							: t('detail.inOut', { input: fmt(week.input), output: fmt(week.output) })
					}),
					h(StatCard, {
						key: 'maxday',
						label: t('stat.maxday'),
						value: dayExtremes.max >= 0 ? fmt(allTimeDayRows[dayExtremes.max].total) : '—',
						detail: dayExtremes.max >= 0 ? dayDetail(dayExtremes.max) : void 0
					}),
					h(StatCard, {
						key: 'mindingay',
						label: t('stat.mindingay'),
						value: dayExtremes.min >= 0 ? fmt(allTimeDayRows[dayExtremes.min].total) : '—',
						detail: dayExtremes.min >= 0 ? dayDetail(dayExtremes.min) : void 0
					}),
					h(StatCard, {
						key: 'all',
						label: t('stat.all'),
						value: fmt(allTime.total),
						detail: allTime.cache > 0
							? t('detail.inOutCache', { input: fmt(allTime.input), cache: fmt(allTime.cache), output: fmt(allTime.output) })
							: t('detail.inOut', { input: fmt(allTime.input), output: fmt(allTime.output) })
					}),
					h(StatCard, {
						key: 'average',
						label: t('stat.average', { days: daysCovered }),
						value: fmt(allDailyAverage),
						detail: allTime.cache > 0
							? t('detail.inOutCache', { input: fmt(allTime.input / daysCovered), cache: fmt(allTime.cache / daysCovered), output: fmt(allTime.output / daysCovered) })
							: t('detail.inOut', { input: fmt(allTime.input / daysCovered), output: fmt(allTime.output / daysCovered) })
					})
				]),
				h('div', { key: 'hour', className: 'dtu-card dtu-area-today' }, [
					h('div', { key: 'head', className: 'dtu-card-head' }, [
						h('div', { key: 'title', className: 'dtu-card-title' }, t(mode === 'cost' ? 'card.hour.cost' : 'card.hour'))
					]),
					h('div', { key: 'legend', className: 'dtu-legend' }, [
						...todaySeries.map((entry) => h('span', {
							key: entry.key,
							className: 'dtu-legend-item',
							title: entry.label
						}, [
							h('i', { key: 'swatch', className: 'dtu-legend-swatch', style: { borderTopColor: entry.color } }),
							h('span', { key: 'label', className: 'dtu-legend-label' }, entry.label)
						])) ,
						halfCompare !== null
							? h('span', { key: 'compare', className: 'dtu-legend-item' }, [
								h('i', { key: 'swatch', className: 'dtu-legend-swatch dtu-legend-swatch-dash', style: { borderTopColor: '#e5484d' } }),
								h('span', { key: 'label', className: 'dtu-legend-label' }, t('legend.hourCompare'))
							])
							: null
					]),
					h('div', { key: 'chartcol', className: 'dtu-chartcol' }, [
						todaySeries[0].values.every((value) => value === 0)
							? h('div', { key: 'empty', className: 'dtu-note' }, t('empty.hour'))
							: h(SlotLineChart, {
								key: 'chart',
								series: todaySeries,
								count: todaySeries[0].values.length,
								width: 1540,
								height: 320,
								wrapperClass: 'dtu-chart dtu-chart-flat',
								compare: halfCompare,
								compareLabel: t('legend.hourCompare'),
								peakLabel: peakHalf !== null ? `${halfLabel(peakHalf.slot)} · ${fmt(peakHalf.total)}` : null,
								slotLabel: halfLabel,
								t: t,
								label: t('chart.hour.aria')
							})
					])
				]),
				h('div', { key: 'day', className: 'dtu-card dtu-area-day' }, [
					h('div', { key: 'head', className: 'dtu-card-head' }, [
						h('div', { key: 'title', className: 'dtu-card-title' }, t(mode === 'cost' ? 'card.day.cost' : 'card.day')),
						h('div', { key: 'note', className: 'dtu-note' }, dayKeys.length > 0 ? t('card.day.note', {
							from: dayKeys[0],
							to: dayKeys[dayKeys.length - 1]
						}) : ''),
						h('div', { key: 'legend', className: 'dtu-legend' },
							dayTierList(dayTierScale).map((tier) => h('span', { key: tier.label, className: 'dtu-legend-item' }, [
								h('i', { key: 'swatch', className: 'dtu-legend-swatch', style: { borderTopColor: tier.color } }),
								tier.label
							])))
					]),
					h('div', { key: 'chartcol', className: 'dtu-chartcol' }, [
						h(BarChart, {
							key: 'chart',
							tierScale: dayTierScale,
							rows: dayRows,
							fill: true,
							labels: dayTicks,
							average: allDailyAverage,
							averageLabel: t('avg.label', { days: daysCovered }),
							t: t,
							label: t('chart.day.aria')
						}),
					])
				]),
				h('div', { key: 'hourMatrix', className: 'dtu-card dtu-card-table dtu-area-hourmatrix' }, [
					activeHours.length === 0
						? h('div', { key: 'empty-matrix', className: 'dtu-note' }, t('empty.hour'))
						: h(ModelMatrix, {
							key: 'matrix',
							caption: t('card.hour.matrix'),
							slots: activeHours,
							models: hourModelColumns,
							emptyText: t('empty.hour'),
							t: t
						})
				]),
				h('div', { key: 'dayMatrix', className: 'dtu-card dtu-card-table dtu-area-daymatrix' }, [
					h('div', { key: 'matrixwrap', className: 'dtu-scrollx' }, [
						dayRows.every((bucket) => bucket.calls === 0)
							? h('div', { key: 'empty', className: 'dtu-note' }, t('empty.day'))
							: h(ModelMatrix, {
								key: 'matrix',
								caption: t('card.day.matrix'),
								slots: dayMatrixSlots,
								models: dayModelColumns,
								transposed: true,
								firstColHeader: t('col.model'),
								renderLabel: (row, index) => `${dayKeys[index].slice(5)} ${t(WEEKDAYS[Array.isArray(data.days) ? Number(data.days[index].dow) || 0 : 0])}`,
								keyOf: (row, index) => dayKeys[index],
								emptyText: t('empty.day'),
								t: t
							})
					])
				]),
				h('div', { key: 'model', className: 'dtu-card dtu-card-center dtu-area-model' }, [
					h('div', { key: 'head', className: 'dtu-card-head' }, [
						h('div', { key: 'title', className: 'dtu-card-title' }, t('card.model'))
					]),
					!Array.isArray(data.byModel) || data.byModel.length === 0
						? h('div', { key: 'empty', className: 'dtu-note' }, t('empty.model'))
						: h(ModelTable, {
							key: 'table',
							caption: t('table.model.caption'),
							rows: data.byModel,
							hitRows: weekTokenRows,
							total: week.total,
							t: t
						})
				]),
				// 所有机器总账：「各时段用量（全部时间）」上面新增的今日各来源折线图。
				// 本机两页不传 bodyTodayHours → null，DOM 与网格格子都和改动前一字不差。
				todayHoursOn ? h('div', { key: 'todayhours', className: 'dtu-card dtu-area-todayhours' }, [
					h('div', { key: 'head', className: 'dtu-card-head' }, [
						h('div', { key: 'titles', className: 'dtu-titles' }, [
							h('div', { key: 'title', className: 'dtu-card-title' }, t(mode === 'cost' ? 'card.todayhours.cost' : 'card.todayhours')),
							h('div', { key: 'note', className: 'dtu-note' }, t('card.todayhours.note', { day: todayHourDay, count: String(todayHourSeries.length) }))
						]),
						h('div', { key: 'legend', className: 'dtu-legend' }, todayHourSeries.map((entry) => h('span', {
							key: entry.key,
							className: 'dtu-legend-item',
							title: entry.label
						}, [
							h('i', { key: 'swatch', className: 'dtu-legend-swatch', style: { borderTopColor: entry.color } }),
							h('span', { key: 'label', className: 'dtu-legend-label' }, entry.label),
							h('span', { key: 'sum', className: 'dtu-sum' }, fmt(entry.values.reduce((acc, value) => acc + value, 0)))
						])))
					]),
					h('div', { key: 'chartcol', className: 'dtu-chartcol' }, [
						todayHoursEmpty
							? h('div', { key: 'empty', className: 'dtu-note' }, t('empty.todayhours'))
							: h(SlotLineChart, {
								key: 'chart',
								series: todayHourSeries,
								count: todayHourAxis.length,
								width: 1540,
								height: 320,
								wrapperClass: 'dtu-chart dtu-chart-flat',
								edgeLabels: true,
								t: t,
								label: t(mode === 'cost' ? 'chart.todayhours.aria.cost' : 'chart.todayhours.aria')
							})
					])
				]) : null,
				h('div', { key: 'slot', className: 'dtu-card dtu-area-slot' }, [
					h('div', { key: 'head', className: 'dtu-card-head' }, [
						h('div', { key: 'titles', className: 'dtu-titles' }, [
							h('div', { key: 'title', className: 'dtu-card-title' }, t('card.slot')),
							allSince > 0 ? h('div', { key: 'note', className: 'dtu-note' }, t('slot.note', {
								since: fmtDate(allSince),
								days: daysCovered
							})) : null
						]),
						h('div', { key: 'legend', className: 'dtu-legend' }, slotSeries.map((entry) => h('span', {
							key: entry.key,
							className: 'dtu-legend-item',
							title: entry.label
						}, [
							h('i', { key: 'swatch', className: 'dtu-legend-swatch', style: { borderTopColor: entry.color } }),
							h('span', { key: 'label', className: 'dtu-legend-label' }, entry.label)
						])))
					]),
					slotSeries[0].values.every((value) => value === 0)
						? h('div', { key: 'empty', className: 'dtu-note' }, t('empty.slot'))
						: h(SlotLineChart, {
							key: 'chart',
							series: slotSeries,
							count: slotSeries[0].values.length,
							width: 1540,
							height: 320,
							wrapperClass: 'dtu-chart dtu-chart-flat',
							t: t,
							label: t('chart.slot.aria')
						})
				]),
				h('div', { key: 'overview', className: 'dtu-card dtu-card-center dtu-area-overview' }, [
					h('div', { key: 'head', className: 'dtu-card-head' }, [
						h('div', { key: 'title', className: 'dtu-card-title' }, t('card.alltime')),
						h('div', { key: 'note', className: 'dtu-note' }, allSince > 0 ? t(mode === 'cost' ? 'card.alltime.note.cost' : 'card.alltime.note', {
							since: fmtDate(allSince),
							sessions: Number(data.sessions) || 0,
							total: fmt(allTime.total)
						}) : '')
					]),
					allTimeModels.length === 0
						? h('div', { key: 'empty', className: 'dtu-note' }, t('empty.alltime'))
						: h(ModelTable, {
							key: 'table',
							caption: t('table.alltime.caption'),
							rows: allTimeModels,
							hitRows: allTokenRows,
							total: allTime.total,
							t: t,
							footer: [
								t('row.total'),
								fmt(allTime.input),
								[fmt(allTime.cache), h('span', { key: 'hit', className: 'dtu-pct' }, hitRateTotal([...allTokenRows.values()]))],
								fmt(allTime.output),
								fmt(allTime.total),
								allTime.total > 0 ? '100%' : '—'
							]
						})
				]),
				// 总账页最后一张卡：近 7 天一台机器一条线。本机两页没有 data.trend，
				// 这里就是 null，DOM 与网格格子都和改动前一字不差。
				trendOn ? h('div', { key: 'trend', className: 'dtu-card dtu-area-trend' }, [
					h('div', { key: 'head', className: 'dtu-card-head' }, [
						h('div', { key: 'titles', className: 'dtu-titles' }, [
							h('div', { key: 'title', className: 'dtu-card-title' }, t(mode === 'cost' ? 'card.trend.cost' : 'card.trend')),
							h('div', { key: 'note', className: 'dtu-note' }, t('card.trend.note', {
								from: trendDays[0],
								to: trendDays[trendDays.length - 1],
								count: String(trendSeries.length)
							}))
						]),
						// 图例按 series 顺序（Host 已按 7 天合计降序），色与线一一对应；
						// 灰字那一段是这台机器这 7 天的合计，不用悬停也能比大小。
						h('div', { key: 'legend', className: 'dtu-legend' }, trendSeries.map((entry) => h('span', {
							key: entry.key,
							className: 'dtu-legend-item',
							title: entry.label
						}, [
							h('i', { key: 'swatch', className: 'dtu-legend-swatch', style: { borderTopColor: entry.color } }),
							h('span', { key: 'label', className: 'dtu-legend-label' }, entry.label),
							h('span', { key: 'sum', className: 'dtu-sum' }, fmt(entry.values.reduce((acc, value) => acc + value, 0)))
						])))
					]),
					h('div', { key: 'chartcol', className: 'dtu-chartcol' }, [
						trendEmpty
							? h('div', { key: 'empty', className: 'dtu-note' }, t('empty.trend'))
							: h(SlotLineChart, {
								key: 'chart',
								series: trendSeries,
								count: trendDays.length,
								width: 1540,
								height: 320,
								wrapperClass: 'dtu-chart dtu-chart-flat',
								slotLabel: trendLabel,
								edgeLabels: true,
								t: t,
								label: t(mode === 'cost' ? 'chart.trend.aria.cost' : 'chart.trend.aria')
							})
					])
				]) : null,
				// 总账页第二张机器图：0–23 点，一台机器一条线，紧贴在趋势图下面。
				// 本机两页不传 bodyHours，这里就是 null，DOM 与网格格子都和改动前一字不差。
				hoursOn ? h('div', { key: 'hours', className: 'dtu-card dtu-area-hours' }, [
					h('div', { key: 'head', className: 'dtu-card-head' }, [
						h('div', { key: 'titles', className: 'dtu-titles' }, [
							h('div', { key: 'title', className: 'dtu-card-title' }, t(mode === 'cost' ? 'card.hours.cost' : 'card.hours')),
							h('div', { key: 'note', className: 'dtu-note' }, t('card.hours.note', { count: String(hourSeries.length) }))
						]),
						// 图例顺序就是 Host 给的顺序（全部时间 token 合计降序，与页脚那行机器同序），
						// 灰字那一段是这台机器一天 0–23 点的合计，不用悬停也能比大小。
						h('div', { key: 'legend', className: 'dtu-legend' }, hourSeries.map((entry) => h('span', {
							key: entry.key,
							className: 'dtu-legend-item',
							title: entry.label
						}, [
							h('i', { key: 'swatch', className: 'dtu-legend-swatch', style: { borderTopColor: entry.color } }),
							h('span', { key: 'label', className: 'dtu-legend-label' }, entry.label),
							h('span', { key: 'sum', className: 'dtu-sum' }, fmt(entry.values.reduce((acc, value) => acc + value, 0)))
						])))
					]),
					h('div', { key: 'chartcol', className: 'dtu-chartcol' }, [
						hoursEmpty
							? h('div', { key: 'empty', className: 'dtu-note' }, t('empty.hours'))
							: h(SlotLineChart, {
								key: 'chart',
								series: hourSeries,
								count: hourAxis.length,
								width: 1540,
								height: 320,
								wrapperClass: 'dtu-chart dtu-chart-flat',
								// 每小时一个点（count 24 时 labelStep=1），最右那个标签要右对齐才不被 viewBox 切掉。
								edgeLabels: true,
								t: t,
								label: t(mode === 'cost' ? 'chart.hours.aria.cost' : 'chart.hours.aria')
							})
					])
				]) : null,
				h('div', { key: 'foot', className: 'dtu-foot dtu-area-foot' }, [
					h('div', { key: 'updated', className: 'dtu-note' }, t('state.updated', {
						time: formatClock(Number(data.updatedAt) || Date.now()),
						zone
					})),
					...footnotes.map((text, index) => h('div', {
						key: `note-${index}`,
						className: 'dtu-warn'
					}, text))
				])
			]));
			}
			return renderBody(
				state.data === null ? null : mode === 'cost' ? (state.data.cost !== void 0 ? state.data.cost : null) : state.data,
				mode,
				t(mode === 'cost' ? 'heading.cost' : 'heading'),
				(zone) => t(mode === 'cost' ? 'subtitle.cost' : 'subtitle', { zone }),
				null,
				null,
				modeRow
			);
		}

		/**
		 * The Host half publishes the summary as an exact Fetch route under /api, so this
		 * plain same-origin POST rides the Host/Origin fence and browser authentication
		 * of that transport instead of a dedicated RPC channel.
		 */
		/** One same-origin POST to a Host endpoint; the {ok, value} envelope is unwrapped. */
		async function directPost(endpoint, signal) {
			const response = await fetch(`/api${CHANNEL}/${endpoint}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: '{}',
				signal
			});
			let envelope;
			try {
				envelope = await response.json();
			} catch {
				throw new Error(`transport failure for ${CHANNEL}/${endpoint}: HTTP ${response.status}`);
			}
			if (envelope === null || typeof envelope !== 'object') {
				throw new Error(`unexpected response for ${CHANNEL}/${endpoint}`);
			}
			if (envelope.ok !== true) {
				const detail = envelope.error !== null && typeof envelope.error === 'object' ? envelope.error.message : void 0;
				throw new Error(typeof detail === 'string' ? detail : `transport failure for ${CHANNEL}/${endpoint}: HTTP ${response.status}`);
			}
			return envelope.value;
		}

		/** Manual sync: one shot, no RPC fallback — a failure shows on the panel verbatim. */
		async function requestSync(signal) {
			return await directPost('sync', signal);
		}

		/** 总账：读仓库文件，失败原因原样显示；和摘要一样留一条 RPC 退路。 */
		async function requestRepo(ctx, signal) {
			try {
				return await directPost('repo', signal);
			} catch (error) {
				const connection = ctx.get('connection');
				const rpc = connection === null || connection === void 0 ? void 0 : connection.rpc;
				if (rpc !== null && rpc !== void 0 && typeof rpc.call === 'function') {
					return rpc.call(CHANNEL, 'repo', {}, signal);
				}
				throw error;
			}
		}

		async function requestSummary(ctx, signal) {
			try {
				return await directPost(ENDPOINT, signal);
			} catch (error) {
				const connection = ctx.get('connection');
				const rpc = connection === null || connection === void 0 ? void 0 : connection.rpc;
				if (rpc !== null && rpc !== void 0 && typeof rpc.call === 'function') {
					return rpc.call(CHANNEL, ENDPOINT, {}, signal);
				}
				throw error;
			}
		}

		const inject = ['slots', 'locale'];

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-token-usage: dictionaries');
			const t = ctx.locale.bind(NS);
			const injected = () => ({
				request: (signal) => requestSummary(ctx, signal),
				requestSync: (signal) => requestSync(signal),
				requestRepo: (signal) => requestRepo(ctx, signal),
				readLocaleRevision: () => ctx.locale.getSnapshot().revision,
				onLocaleChange: (listener) => ctx.locale.subscribe(listener)
			});
			// First-class sidebar entry (like the shipped Plugins / Schedules panels):
			// the panellist id addresses the matching main panel by the same id.
			ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
				name: 'sidebar.panellist',
				id: 'token-usage',
				order: 30,
				label: () => t('tab'),
				locale: NS,
				inject: injected
			}, TokenIcon));
			ctx.slots.inject('main', () => ctx.slots.register({
				name: 'main',
				key: 'token-usage',
				locale: NS,
				inject: injected
			}, TokenUsageTab));
		}

		return { inject, apply };
	}
});
