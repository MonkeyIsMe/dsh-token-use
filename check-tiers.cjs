// Self-check for the day-bar colour tiers in client.js:  node check-tiers.cjs
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/client.js', 'utf8');
const start = src.indexOf('const DAY_TIERS = {');
const end = src.indexOf('const WEEKDAYS = [');
if (start < 0 || end <= start) throw new Error('tier block not found in client.js');
const { dayTierIndex, dayTierList } = new Function(src.slice(start, end) + '\nreturn { dayTierIndex, dayTierList };')();
const cases = [
	['tokens', 0, -1], ['tokens', 49e6, 0], ['tokens', 50e6, 1], ['tokens', 100e6, 2], ['tokens', 150e6, 3],
	['tokens', 200e6, 4], ['tokens', 250e6, 5], ['tokens', 300e6, 6], ['tokens', 999e6, 6],
	['cost', 0, -1], ['cost', 299.99, 0], ['cost', 300, 1], ['cost', 500, 2], ['cost', 800, 3],
	['cost', 1000, 4], ['cost', 1500, 5], ['cost', 2000, 6], ['cost', 99999, 6]
];
for (const [scale, value, want] of cases) {
	const got = dayTierIndex(scale, value);
	if (got !== want) throw new Error(scale + ' ' + value + ': index ' + got + ', want ' + want);
}
for (const scale of ['tokens', 'cost']) {
	const list = dayTierList(scale);
	if (list.length !== 7) throw new Error(scale + ': ' + list.length + ' tiers, want 7');
	if (new Set(list.map((tier) => tier.color)).size !== 7) throw new Error(scale + ': tier colours are not distinct');
}
console.log('ok ' + cases.length + ' boundaries; 7 distinct colours per scale');
console.log('tokens:', dayTierList('tokens').map((t) => t.label + '=' + t.color).join(' '));
console.log('cost:  ', dayTierList('cost').map((t) => t.label + '=' + t.color).join(' '));
