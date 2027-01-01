// Smoke tests for the stage console's formatting (stage-print.js):
//   node scripts/check-qualia-stage-print.mjs
//
// formatValue / formatPrint are pure: top-level strings print bare, nested
// ones quoted; numbers round to 4 decimals; arrays/objects/Maps/Sets read as
// you'd type them; cycles don't hang; a Strudel-ish pattern prints its first
// cycle's values; one print is capped. The DOM panel (createStagePrint) and
// the qlog()/qualia.log()/pat.qlog() wiring run in the browser.

const { formatValue, formatPrint, isPatternLike } = await import('../src/lib/qualia/stage-print.js');

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (name, got, want) => check(name, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

console.log('\nscalars');
eq('bare string', formatValue('hello'), 'hello');
eq('integer', formatValue(42), '42');
eq('float rounds', formatValue(0.123456789), '0.1235');
eq('NaN', formatValue(NaN), 'NaN');
eq('undefined', formatValue(undefined), 'undefined');
eq('null', formatValue(null), 'null');
eq('bool', formatValue(false), 'false');
eq('function', formatValue(function shades() {}), 'ƒ shades()');
eq('error', formatValue(new TypeError('boom')), 'TypeError: boom');

console.log('\ncontainers');
eq('string array (shades)', formatValue(['supernova', '8k_intro_sk8']), "['supernova', '8k_intro_sk8']");
eq('mixed array', formatValue([1, 'a', null, [2.5]]), "[1, 'a', null, [2.5]]");
eq('object', formatValue({ s: 'bd', n: 0.5, 'a-b': true }), "{s: 'bd', n: 0.5, 'a-b': true}");
eq('map + set', formatValue([new Map([['k', 1]]), new Set([2])]), "[Map{'k' => 1}, Set{2}]");
const cyc = { name: 'loop' }; cyc.self = cyc;
eq('cycle guarded', formatValue(cyc), "{name: 'loop', self: [circular]}");
const throwing = { get bad() { throw new Error('x'); } };
eq('throwing getter', formatValue(throwing), "{bad: '?'}");

console.log('\npatterns');
const fakePat = (vals) => ({
  queryArc: () => vals.map((value) => ({ value })),
  onTrigger: () => null,
  firstCycleValues: vals,
});
check('duck-typed pattern', isPatternLike(fakePat(['a'])) && !isPatternLike({ queryArc() {} }));
eq('"hello" mini-notated', formatValue(fakePat(['hello'])), 'hello');
eq('"a b c" mini-notated', formatValue(fakePat(['a', 'b', 'c'])), 'a b c');
eq('nested pattern', formatValue({ p: fakePat(['x']) }), '{p: [pattern]}');

console.log('\nformatPrint');
eq('console.log-style join', formatPrint(['cps', 0.5, ['a']]), "cps 0.5 ['a']");
eq('no args', formatPrint([]), '');
const big = formatPrint(['x'.repeat(5000)]);
check('capped', big.length === 2001 && big.endsWith('…'), `len ${big.length}`);

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
