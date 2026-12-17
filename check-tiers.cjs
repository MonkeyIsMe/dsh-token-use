// Self-check for the day-bar colour tiers in client.js:  node check-tiers.cjs
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/client.js', 'utf8');
const start = src.indexOf('const DAY_TIERS = {');
const end = src.indexOf('const WEEKDAYS = [');
if (start < 0 || end <= start) throw new Error('tier block not found in client.js');
const { dayTierIndex, dayTierList } = new Function(src.slice(start, end) + '\nreturn { dayTierIndex, dayTierList };')();
const cases = [
	['tokens', 0, -1], ['tokens', 49e6, 0], ['tokens', 50e6, 1], ['tokens', 100e6, 2], ['tokens', 150e6, 3],
	['tokens', 200e6, 4], ['tokens', 250e6, 5], ['tokens', 300e6, 6], ['tokens', 349e6, 6],
	['tokens', 350e6, 7], ['tokens', 400e6, 8], ['tokens', 450e6, 9], ['tokens', 499e6, 9],
	['tokens', 500e6, 10], ['tokens', 999e6, 10],
	['tokens', 1000e6, 11], ['tokens', 1499e6, 11], ['tokens', 1500e6, 12], ['tokens', 1999e6, 12], ['tokens', 2000e6, 13], ['tokens', 99999e6, 13],
	['cost', 0, -1], ['cost', 299.99, 0], ['cost', 300, 1], ['cost', 500, 2], ['cost', 800, 3],
	['cost', 1000, 4], ['cost', 1500, 5], ['cost', 2000, 6], ['cost', 99999, 6]
];
for (const [scale, value, want] of cases) {
	const got = dayTierIndex(scale, value);
	if (got !== want) throw new Error(scale + ' ' + value + ': index ' + got + ', want ' + want);
}
const wantTiers = { tokens: 14, cost: 7 };
for (const scale of ['tokens', 'cost']) {
	const list = dayTierList(scale);
	if (list.length !== wantTiers[scale]) throw new Error(scale + ': ' + list.length + ' tiers, want ' + wantTiers[scale]);
	const colours = list.map((tier) => tier.color);
	if (new Set(colours).size !== colours.length) throw new Error(scale + ': tier colours are not distinct');
	if (colours.some((c) => typeof c !== 'string' || c.charAt(0) !== '#')) throw new Error(scale + ': a tier has no colour of its own');
	// Adjacent bands must be tellable apart by eye: CIELAB distance of every neighbour pair.
	const lab = (hex) => {
		const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((s) => (s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)));
		const x = (0.4124 * rgb[0] + 0.3576 * rgb[1] + 0.1805 * rgb[2]) / 0.95047;
		const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
		const z = (0.0193 * rgb[0] + 0.1192 * rgb[1] + 0.9505 * rgb[2]) / 1.08883;
		const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
		return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
	};
	let worst = Infinity;
	for (let i = 0; i < colours.length - 1; i += 1) {
		const a = lab(colours[i]), b = lab(colours[i + 1]);
		worst = Math.min(worst, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
	}
	if (worst < 18) throw new Error(scale + ': two neighbouring bands are too close (min ΔE ' + worst.toFixed(1) + ')');
	console.log('ok ' + scale + ': ' + colours.length + ' bands, 相邻最小 ΔE = ' + worst.toFixed(1));
}
console.log('ok ' + cases.length + ' boundaries; every scale has one colour per band, neighbours distinguishable');
console.log('tokens:', dayTierList('tokens').map((t) => t.label + '=' + t.color).join(' '));
console.log('cost:  ', dayTierList('cost').map((t) => t.label + '=' + t.color).join(' '));
