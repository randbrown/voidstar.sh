// What the controls on an audience phone show, and what a tap on them does:
//   node scripts/check-qualia-entangle-values.mjs
//
// The real host (entangle.js) and the real phone page (entangle-client.js) talk
// over a stand-in for the relay, on a clock this script turns by hand, with just
// enough of a page for the phone's controls. The stage has the last word: what
// it does to a param shows on every phone, also when it happens right after the
// participant's own change. And a key that the quale puts back by itself (a
// "dive now") does its thing on every tap, not on every second one.

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(t) { console.log(`\n${t}`); }

// ── A clock turned by hand ──────────────────────────────────────────────────
let now = 0, jobId = 0;
const jobs = new Map();
const timer = (repeat) => (fn, ms = 0, ...args) => {
  jobs.set(++jobId, { at: now + Math.max(0, ms), every: repeat ? Math.max(1, ms) : 0, run: () => fn(...args) });
  return jobId;
};
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
define('setTimeout', timer(false));
define('setInterval', timer(true));
define('clearTimeout', (id) => { jobs.delete(id); });
define('clearInterval', (id) => { jobs.delete(id); });
define('performance', { now: () => now });
async function pass(ms, look = null) {
  const end = now + ms;
  for (;;) {
    let id = 0, job = null;
    for (const [i, j] of jobs) if (j.at <= end && (!job || j.at < job.at)) { id = i; job = j; }
    if (!job) break;
    now = Math.max(now, job.at);
    if (job.every) job.at += job.every; else jobs.delete(id);
    job.run();
    for (let i = 0; i < 6; i++) await null;      // whatever hangs on a promise
    look?.();
  }
  now = end;
}

// ── The relay: a participant's messages reach the host, the host's everybody ─
const LAG = 60;                                    // ms, one way
let hold = 0;                                      // … and what the network adds to it at the moment
const sockets = new Set();
define('WebSocket', class {
  constructor(url) {
    const q = new URL(url).searchParams;
    this.id = q.get('id'); this.role = q.get('role'); this.readyState = 0;
    setTimeout(() => {
      const others = [...sockets].filter((s) => s.role !== this.role);
      sockets.add(this); this.readyState = 1; this.onopen?.();
      this.receive({ t: 'welcome', self: this.id, peers: others.map((s) => s.id) });
      for (const s of others) s.receive({ t: 'peer', id: this.id });
    }, LAG);
  }
  receive(m) { const data = JSON.stringify(m); setTimeout(() => this.onmessage?.({ data }), LAG + hold); }
  send(text) {
    const m = JSON.parse(text);
    for (const s of sockets) {
      if (m.target ? s.id === m.target : s.role !== this.role) s.receive({ t: 'msg', topic: m.topic, data: m.data, from: this.id });
    }
  }
  close() { sockets.delete(this); }
});

// ── Just enough of a page ───────────────────────────────────────────────────
class El {
  constructor(tag) { this.tag = tag; this.children = []; this.on = {}; this.dataset = {}; this.style = {}; this.value = ''; this.checked = false; this.classList = { add() {}, remove() {}, toggle() {} }; }
  append(...c) { this.children.push(...c); }
  appendChild(c) { this.children.push(c); return c; }
  prepend(c) { this.children.unshift(c); }
  set innerHTML(_html) { this.children = []; }
  addEventListener(ev, fn) { (this.on[ev] ||= []).push(fn); }
  fire(type) { for (const fn of this.on[type] || []) fn({ type, target: this }); }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
}
const stored = new Map();
define('localStorage', { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => { stored.set(k, String(v)); }, removeItem: (k) => { stored.delete(k); } });
define('location', { hostname: 'localhost', origin: 'http://localhost', search: '?room=check', hash: '#r=check' });
define('window', new El('window'));
define('document', { activeElement: null, createElement: (tag) => new El(tag) });

const { createEntangle } = await import('../src/lib/qualia/entangle.js');
const { initEntangleClient } = await import('../src/lib/qualia/entangle-client.js');

// ── The stage: a quale that puts two of its params back by itself ───────────
const SPECS = [
  { id: 'dive', label: 'dive now', type: 'toggle', momentary: true, default: false },
  { id: 'spark', label: 'spark', type: 'toggle', default: false },       // the same, not declared as one
  { id: 'auto', label: 'auto dive', type: 'toggle', default: true },
  { id: 'trip', label: 'trip', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'look', label: 'look', type: 'select', options: ['drift', 'candy', 'neon'], default: 'drift' },
];
const stage = Object.fromEntries(SPECS.map((s) => [s.id, s.default]));
const pressed = { dive: 0, spark: 0 };
let asked = 0;                                     // changes the host has asked it for
let putBack = 250;                                 // ms until such a one is off again
const core = {
  activeId: () => 'guardian',
  getBaseParams: () => stage,
  setActive: async () => {},
  setParam(_fx, id, v) {
    asked++;
    if (id in pressed && v && !stage[id]) { pressed[id]++; setTimeout(() => { stage[id] = false; }, putBack); }
    stage[id] = v;
    return true;
  },
};
const quales = [{ id: 'guardian', name: 'Guardian', params: SPECS }, { id: 'fire', name: 'Fire', params: [] }];
const host = createEntangle({ core, mesh: { get: (id) => quales.find((m) => m.id === id) || null, list: () => quales } });
host.setAutoVote(false);
host.setMode('pose', false);
for (const s of SPECS) host.toggleWhitelist(s.id);
await host.open();
for (const id of host.getWhitelist()) if (!SPECS.some((s) => s.id === id)) host.toggleWhitelist(id);

async function join() {
  const status = new El('p'), controls = new El('div');
  await initEntangleClient({ querySelector: (q) => (q === '[data-status]' ? status : controls) });
  await pass(1000);
  const row = (label) => controls.children.flatMap((s) => s.children).find((r) => r.className === 'ent-param' && r.all().some((e) => e.textContent === label));
  const input = (label) => row(label)?.all().find((e) => e.tag === 'input' || e.tag === 'select');
  const button = (label) => row(label)?.all().find((e) => e.tag === 'button');
  let dragged = null;                              // the slider under the finger, and where it was dragged to
  return {
    input, button,
    // As on Android: what was tapped keeps the focus.
    tap(label) { const i = input(label); document.activeElement = i; i.checked = !i.checked; i.fire('change'); },
    pick(label, v) { const i = input(label); document.activeElement = i; i.fire('pointerdown'); i.value = v; i.fire('change'); },
    touch(label) { const i = input(label); document.activeElement = i; dragged = { i, to: null }; i.fire('pointerdown'); },
    slide(label, v) { const i = input(label); i.value = v; if (dragged?.i === i) dragged.to = v; i.fire('input'); },
    lift() {
      window.fire('pointerup');
      // As in Firefox: a drag ends with the slider put where the finger was once more.
      if (dragged && dragged.to !== null && dragged.i.value !== dragged.to) { dragged.i.value = dragged.to; dragged.i.fire('input'); }
      dragged = null;
    },
    scroll() { window.fire('pointercancel'); },            // (the finger goes on to move the page)
    vote(name) { controls.all().find((e) => e.tag === 'button' && e.textContent === name).fire('click'); },
  };
}
const a = await join(), b = await join();

section('the phone page shows what the host opened');
check('a button for the key, inputs for the rest', !!a.button('dive now') && !a.input('dive now') && SPECS.slice(1).every((s) => a.input(s.label) && !a.button(s.label)));
check('with the values of the stage', a.input('spark')?.checked === false && a.input('auto dive')?.checked === true && a.input('trip')?.value === 0.5 && a.input('look')?.value === 'drift');

section('a key does its thing on every tap');
for (const [back, every, what] of [[250, 417, 'tapped fast'], [900, 1100, 'on a stage that takes its time'], [30, 417, 'back before the next value-sync']]) {
  putBack = back; pressed.dive = 0;
  for (let i = 0; i < 9; i++) { a.button('dive now').fire('click'); await pass(every); }
  check(`${what}: 9 taps, 9 dives`, pressed.dive === 9, String(pressed.dive));
  await pass(1000);
}

{
  stage.dive = true;
  const late = await join();
  stage.dive = false; pressed.dive = 0; putBack = 250;
  late.button('dive now').fire('click');
  await pass(300);
  check('also on a phone that came while the key was on', pressed.dive === 1, String(pressed.dive));
  await pass(1000);
}

section('a switch the quale turns off again is off on the phone');
for (const [back, what] of [[250, 'after 250 ms'], [30, 'before the next value-sync']]) {
  putBack = back; pressed.spark = 0;
  let stuck = 0, seenOnB = 0;
  for (let i = 0; i < 9; i++) {
    if (a.input('spark').checked) stuck++;
    a.tap('spark');
    let on = false;
    await pass(1423, () => { if (b.input('spark').checked) on = true; });      // (never in step with the sync)
    if (on) seenOnB++;
  }
  check(`${what}: 9 taps, 9 sparks`, pressed.spark === 9, `${pressed.spark}, still on ahead of ${stuck} taps`);
  if (back > 200) check(`${what}: another phone sees it go on and off`, seenOnB === 9 && !b.input('spark').checked, `${seenOnB} of 9`);
}

section('a tap does not flicker');
{
  // The value-sync after a manifest sends every value again. One tap right behind
  // it: the older "off" arrives while the tap is still on its way to the stage.
  putBack = 250; pressed.spark = 0;
  host.broadcastManifest();
  await pass(201 - now % 200);
  a.tap('spark');
  let early = false;
  await pass(1400, () => { if (!pressed.spark && !a.input('spark').checked) early = true; });
  check('an older value does not switch it back', !early && pressed.spark === 1, String(pressed.spark));
  a.tap('auto dive');
  let bounced = 0;
  await pass(3000, () => { if (a.input('auto dive').checked) bounced++; });
  check('a switch that stays, stays', stage.auto === false && bounced === 0, `stage ${stage.auto}, back on ${bounced}×`);
}

section('the stage has the last word');
{
  a.slide('trip', 0.8);
  await pass(300);
  check('the slider drives the stage', stage.trip === 0.8, String(stage.trip));
  stage.trip = 0.3;                                  // auto-phase, a pattern, the performer
  await pass(1500);
  check('moved right after the participant did: shown', a.input('trip').value === 0.3, String(a.input('trip').value));
  a.pick('look', 'neon');
  await pass(300);
  check('the menu drives the stage', stage.look === 'neon', stage.look);
  stage.look = 'candy';
  await pass(1500);
  check('a menu that kept the focus follows', a.input('look').value === 'candy', a.input('look').value);
  stage.trip = 0.12;
  await pass(500);
  a.vote('Fire');
  check('controls drawn again after a vote start from the newest value', a.input('trip').value === 0.12 && a.input('look').value === 'candy', `${a.input('trip').value}, ${a.input('look').value}`);
  a.slide('trip', 0.66);
  a.vote('Fire');
  check('… which may be the participant\'s own, a moment old', a.input('trip').value === 0.66, String(a.input('trip').value));
  await pass(1500);
}

section('but not while the participant has hold of it');
{
  a.touch('trip');
  a.slide('trip', 0.7);
  await pass(300);
  stage.trip = 0.2;
  await pass(3000);
  check('a slider does not move under a finger', a.input('trip').value === 0.7, String(a.input('trip').value));
  a.lift();
  await pass(1300);
  check('and shows the newest value once it is lifted', a.input('trip').value === 0.2 && stage.trip === 0.2, `phone ${a.input('trip').value}, stage ${stage.trip}`);
  a.touch('trip');
  stage.trip = 0.4;
  await pass(9000);
  check('a lift that never came does not hold it for good', a.input('trip').value === 0.4, String(a.input('trip').value));
  a.touch('look'); a.lift();                         // (a tap: the menu opens as the finger leaves)
  stage.look = 'drift';
  await pass(1500);
  check('an open menu is left alone', a.input('look').value === 'candy', a.input('look').value);
  await pass(8000);
  check('and follows when nothing was picked', a.input('look').value === 'drift', a.input('look').value);
  a.touch('look'); a.scroll();
  stage.look = 'candy';
  await pass(400);
  check('a scroll that starts on a menu does not hold it', a.input('look').value === 'candy', a.input('look').value);
}

section('what comes too fast for the host');
{
  // It takes one change per phone and 40 ms. The phone keeps to that, the network
  // does not: every second message arrives 16 ms after the one before, the last too.
  for (let i = 1; i <= 8; i++) { hold = i % 2 ? 25 : 0; a.slide('trip', i / 10); await pass(41); }
  hold = 0;
  await pass(1500);
  check('a drag ends where the finger left it', stage.trip === 0.8 && a.input('trip').value === 0.8, `stage ${stage.trip}, phone ${a.input('trip').value}`);
  stage.trip = 0.25;
  await pass(1500);
  check('what had to wait is taken once: the stage can move it again', stage.trip === 0.25 && a.input('trip').value === 0.25, `stage ${stage.trip}, phone ${a.input('trip').value}`);
  // Three between two value-syncs: the first is taken, the second waits, the third is taken.
  await pass(201 - now % 200);
  for (let i = 1; i <= 3; i++) { hold = i === 1 ? 25 : 0; a.slide('trip', i / 10); await pass(41); }
  await pass(1500);
  check('and never on top of a newer one', stage.trip === 0.3 && a.input('trip').value === 0.3, `stage ${stage.trip}, phone ${a.input('trip').value}`);
  const other = !stage.auto;
  a.slide('trip', 0.9);
  await pass(5);
  a.tap('auto dive'); a.pick('look', 'neon');
  await pass(1500);
  check('three controls at the same moment: all count', stage.trip === 0.9 && stage.auto === other && stage.look === 'neon', `${stage.trip}, ${stage.auto}, ${stage.look}`);
  a.pick('look', 'gone');                            // (no such option on the stage)
  await pass(1500);
  check('a change the host refused is not left standing', stage.look === 'neon' && a.input('look').value === 'neon', `phone ${a.input('look').value}, stage ${stage.look}`);
}

section('what the phone page never sends');
{
  const socket = new WebSocket('ws://localhost/?id=somebody&role=participant');
  await pass(200);
  const say = (id, value) => socket.send(JSON.stringify({ t: 'msg', topic: 'param', data: { id, value } }));
  asked = 0;
  for (let i = 1; i <= 50; i++) say('trip', i / 100);
  await pass(1500);
  check('a flood costs the stage two changes and ends on the last', asked === 2 && stage.trip === 0.5, `${asked} changes, stage ${stage.trip}`);
  // One that cannot be read, right behind another: it is looked at in the value-sync.
  const report = console.error; let told = 0, behind = 0;
  console.error = () => { told++; };
  for (let i = 0; i < 20; i++) {
    say('auto', stage.auto); say('trip', { valueOf: 1, toString: 1 });
    if (i === 3) stage.look = 'drift';
    await pass(150);
    if (i > 6 && b.input('look').value !== 'drift') behind++;
  }
  await pass(400);
  console.error = report;
  check('a value nobody can read does not hold up what the stage sends', told > 0 && behind === 0, `${told} reported, the phones behind at ${behind} of 13 looks`);
  await pass(201 - now % 200);
  say('auto', stage.auto); say('look', 'candy');
  await pass(LAG + 1);
  host.toggleWhitelist('look');
  await pass(1500);
  check('a change that waits for a control just taken away does nothing', stage.look === 'drift', stage.look);
  host.toggleWhitelist('look');
  await pass(500);
  socket.close();
}

section('a control the performer takes away');
{
  a.pick('look', 'neon');
  host.toggleWhitelist('look');
  await pass(1500);
  check('is gone from the phone, and a change on its way does nothing', !a.input('look') && stage.look === 'drift', stage.look);
}

section('more phones than the host has places for');
{
  const crowd = Array.from({ length: 45 }, (_, i) => new WebSocket(`ws://localhost/?id=seat${i}&role=participant`));
  await pass(200);
  for (const s of crowd) s.send(JSON.stringify({ t: 'msg', topic: 'hello', data: {} }));
  await pass(200);
  const last = await join(), was = stage.auto;
  last.tap('auto dive');
  await pass(2500);
  check('one without a place still shows what the stage has', stage.auto === was && last.input('auto dive').checked === was, `stage ${stage.auto}, phone ${last.input('auto dive').checked}`);
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
