// Checks for the Guardian quale's detail governor (src/lib/qualia/fx/guardian/governor.js):
// it is run for hours at a time against venues of every kind (displays, GPUs, busy pages,
// pauses), and has to end where the picture is sharpest at the display's pace, without hunting.
import assert from 'node:assert/strict';
import { rng } from '../src/lib/qualia/fx/guardian/util.js';
import { makeGovernor, sizing, DETAILS, LEVELS } from '../src/lib/qualia/fx/guardian/governor.js';
import { LIFE, FALL } from '../src/lib/qualia/fx/guardian/director.js';
import { WORLDS } from '../src/lib/qualia/fx/guardian/worlds.js';

const BOTTOM = LEVELS[LEVELS.length - 1];
// The journey at pace 1: how long the opening takes, a world with the dive out of it, and when it is `s` seconds since the
// n-th world landed (the first is 0): what a venue meets, and when, is set by these.
const DOOR = WORLDS.sigil.lifeSec + WORLDS.sigil.diveSec, LAP = LIFE + FALL;
const world = (n, s) => DOOR + n * LAP + s;

// what `detail` comes to, in pixels, on the screens it is used on
{
  const at = (W, H, density) => { const z = sizing(W, H, density), px = (k) => `${Math.round(W * k)}x${Math.round(H * k)}`; return { ...Object.fromEntries(DETAILS.map((d) => [d, px(d === 'auto' ? z.full : z[d])])), finest: px(z.full * z.finest) }; };
  const all = (full, more) => ({ auto: full, full, finest: full, ...more });
  assert.deepEqual(at(1920, 1080, 1), all('1920x1080', { ultra: '2880x1620', balanced: '1440x810', light: '1024x576' }), 'a 1080p output');
  assert.deepEqual(at(3840, 2160, 1), all('1920x1080', { ultra: '3840x2160', balanced: '1440x810', light: '1024x576' }), 'a 4K one');
  assert.deepEqual(at(2160, 1350, 1.5), all('1920x1200', { ultra: '2880x1800', balanced: '1440x900', light: '1024x640' }), 'a laptop with a dense screen: its canvas is a big one, and auto stays at full detail');
  assert.deepEqual(at(864, 1605, 2.25), all('576x1070', { ultra: '864x1605', balanced: '576x1070', light: '551x1024', finest: '864x1605' }), 'a phone: a finer canvas than full detail, and auto may go as far');
  assert.deepEqual(at(576, 1070, 1.5), all('576x1070', { ultra: '864x1605', balanced: '576x1070', light: '551x1024' }), 'the same with the canvas held to the app\'s default');
  assert.equal(at(1536, 2048, 2).finest, '1247x1663', 'a small tablet: auto goes to 1080p\'s worth of pixels');
  for (const density of [undefined, 0, NaN]) assert.equal(sizing(800, 600, density).full, 1, 'a density not told is a plain screen');
  for (const [W, H] of [[1, 1], [1, 4000], [9000, 2]]) for (const d of [0.5, 1, 2.25]) for (const v of Object.values(sizing(W, H, d))) assert.ok(v > 0 && Number.isFinite(v), `${W}x${H} at ${d}: every size is one`);
}

// A venue: a display of `hz`, a GPU that needs `full` ms for a heavy world at
// full detail (the part that goes with the pixels) and `fixed` ms whatever the
// pixels, frames landing on the display's refresh; and around the governor,
// what guardian.js does with it. px: the canvas's pixels at full detail; finest:
// how much finer than that the canvas is, each way (a phone's). The journey is the director's at pace 1: the
// sigil (cheap), the opening's dive into the first world, and then worlds with a dive at the end of each
// (world: seconds of world between two dives, where they come thick).
// hidden: the page is hidden (no frames of its own; update() goes on).
// covered: the frames stop without the page being called hidden. hold: detail
// is set by hand. again: the times at which the quale is disposed and made anew.
// away: [at, seconds] pairs, the page hidden with nothing to drive it (no frames
// and no update(), as in a tab left with no output window open).
function venue(v) {
  const rnd = rng(v.seed || 5), val = (x, ...a) => (typeof x === 'function' ? x(...a) : x);
  const mem = v.mem || {}, changes = [], lives = (v.again || []).slice(), away = (v.away || []).slice();
  let t = 0, g, scale, px, clock, drew, plain, busy, last, upd, ta, dive0, born, debt = 0, n = 0, first = -1, tailMs = 0, tailN = 0;
  const make = () => {
    g = makeGovernor(undefined, mem);
    px = val(v.px, t) || 1920 * 1080;
    scale = g.canvas(px, v.finest);
    clock = 0; drew = plain = busy = false; last = 0; upd = born = t; ta = 0; dive0 = -1;
  };
  make();
  while (t < v.seconds) {
    if (lives.length && t >= lives[0]) { lives.shift(); t += 2; make(); }
    if (away.length && t >= away[0][0]) t += away.shift()[1];
    const hidden = !!val(v.hidden, t), still = hidden || !!val(v.covered, t), hold = !!val(v.hold, t);
    const D = 1000 / val(v.hz, t);
    const p = val(v.px, t) || 1920 * 1080;
    if (p !== px) { px = p; const s = g.canvas(p, v.finest); if (s !== scale) { changes.push({ t, from: scale, to: s, canvas: true }); scale = s; } }
    // update(): the journey moves on, and the governor block
    let did = false, heavy = 0, nth = 0;
    if (!v.cap || t - upd >= 1 / v.cap - 0.002) {
      const gap = t - upd, dt = Math.min(0.1, Math.max(1 / 240, gap));
      upd = t; did = true; ta += dt;
      if (dive0 < 0 && ta >= WORLDS.sigil.lifeSec) dive0 = ta;
      const life = v.world || LIFE, opening = WORLDS.sigil.diveSec, u = ta - dive0, w = (u - opening) % (life + FALL);
      const diving = dive0 >= 0 && (u < opening || w >= life);
      heavy = dive0 < 0 ? 0 : u < opening ? (u / opening) ** 2 : 1;
      nth = Math.max(0, Math.floor((u - opening) / (life + FALL)));
      if (first < 0 && dive0 >= 0 && u >= opening) first = t;
      clock += dt; drew = true; plain = dive0 < 0; busy = diving || t - born < 0.6;
      if (clock >= 0.5) {
        const s = g.step(clock, diving, hold || hidden, gap, diving ? 0 : dive0 < 0 ? WORLDS.sigil.lifeSec - ta : life - w);
        clock = 0;
        if (s !== scale) {
          assert.ok(!diving, 'nothing changes in the middle of a dive');
          changes.push({ t, from: scale, to: s, still });
          scale = s;
        }
      }
    }
    // the frame watcher (the page's other frame callback, after the app's own)
    if (!still) { if (last) g.frame(t * 1000 - last, plain, busy, !drew); drew = false; last = t * 1000; }
    // the frame: its cost, as the display lets it through
    let ms = 1000 / 60;
    if (!still) {
      const sh = (hold ? 1 : scale * scale) * px / (1920 * 1080);
      const cost = did ? (1 - heavy) * (0.8 + 1.2 * sh) + heavy * ((val(v.fixed, t) || 0) + val(v.full, t, nth) * sh) : 0.3;
      if (v.free) { debt += Math.max(D, cost); ms = Math.max(1, Math.floor(debt / D + 1e-9)) * D; debt -= ms; }
      else ms = Math.max(1, Math.ceil(cost / D - 1e-9)) * D;
      ms += (rnd() * 2 - 1) * (v.jitter ?? 0.3);
      if (v.timing) ms = v.timing(n, ms, t);
      if (v.stall) ms += v.stall(t) || 0;
      if (did && heavy === 1 && t > v.seconds - 60) { tailMs += ms; tailN++; }
    }
    n++; t += ms / 1000;
  }
  const at = (x) => changes.reduce((s, c) => (c.t <= x ? c.to : s), 1);
  // (under: the seconds between a and b spent below scale x)
  const under = (x, a = 0, b = v.seconds) => changes.concat({ t: b }).reduce((s, c, i, all) => {
    const from = Math.max(a, i ? all[i - 1].t : 0), to = Math.min(b, c.t);
    return s + (to > from && (i ? all[i - 1].to : 1) < x ? to - from : 0);
  }, 0);
  return { changes, scale, mem, first, frameMs: tailMs / tailN, at, under, yard: Math.max(20, mem.disp, mem.own) };
}
{
  const HOUR = 3600;
  const quiet = (v, why) => { const r = venue(v); assert.equal(r.changes.length, 0, `${why} (${r.changes.map((c) => `${c.t.toFixed(0)}s:${c.to}`)})`); return r; };
  const told = (r) => r.changes.map((c) => `${c.t.toFixed(0)}s:${c.to}`).join(' ');

  // a GPU with time to spare, on any display: nothing, ever
  quiet({ hz: 60, full: 6, seconds: 900 }, 'a GPU with time to spare keeps full detail');
  quiet({ hz: 144, full: 11.1, free: true, seconds: 300 }, 'ninety frames a second on a 144 Hz display are enough');
  quiet({ hz: 50, full: 8, seconds: 300 }, 'a 50 Hz output is not a slow GPU');
  // (an opening slower than forty frames a second may be a slow output or a page still loading: one look at the bottom tells)
  for (const hz of [30, 25, 24]) {
    const r = venue({ hz, full: 8, seconds: 4 * HOUR });
    assert.ok(r.changes.length === 2 && r.scale === 1 && r.under(1) < 5, `a ${hz} Hz output is not a slow GPU: one short look down in four hours (${told(r)})`);
  }

  // the display's pace not known (the opening was not seen): one look at the bottom and back, once
  const unseen = venue({ hz: 30, full: 8, seconds: 4 * HOUR, hidden: (t) => t < 4 });
  assert.deepEqual(unseen.changes.filter((c) => c.t < 60).map((c) => c.to), [BOTTOM, 1], `a slow output of unknown pace is looked at once, at the bottom, and never walked down (${told(unseen)})`);
  assert.equal(unseen.changes.length, 2, `and that look is not taken again in four hours (${told(unseen)})`);
  for (let at = world(0, 0.5); at < world(0, 6.5); at += 0.25) {
    const r = venue({ hz: 30, full: 8, seconds: world(0, 36), hidden: (t) => t < 4, stall: (t) => (Math.abs(t - at) < 0.017 ? 300 : 0) });
    assert.ok(r.scale === 1 && r.changes.length <= 2, `a stall among the frames it compares does not leave it at the bottom (stall at ${at} s: ${told(r)})`);
  }
  const lives = venue({ hz: 30, full: 8, seconds: 600, hidden: (t) => t % 150 < 6, again: [148, 298, 448] });
  assert.equal(lives.changes.length, 2, `made again on the same slow output, it does not look again (${told(lives)})`);

  // a weak GPU on 60 Hz: the highest level that holds, soon, then left alone
  const weak = venue({ hz: 60, full: 25, seconds: 4 * HOUR });
  const down = weak.changes[0], ups = weak.changes.filter((c) => c.to > c.from && c.t > 60).map((c) => c.t);
  assert.ok(down && down.to === 0.72 && down.t < weak.first + 15, `a weak GPU is at the level that holds within 15 s of its first heavy world (${told(weak)})`);
  assert.ok(weak.changes.filter((c) => c.t < 60).length <= 5, 'with a handful of changes on the way');
  assert.ok(weak.scale === 0.72 && weak.frameMs < 17.5, `and it holds the display's pace there (${weak.frameMs.toFixed(1)} ms a frame at ${weak.scale})`);
  assert.ok(ups.length >= 2 && ups.every((t, i) => !i || t - ups[i - 1] > 590) && ups.every((t, i) => i < 2 || t - ups[i - 1] >= (ups[i - 1] - ups[i - 2]) * 0.9),
    `it tries the level above ten minutes apart at first, then more rarely (${ups.map((t) => (t / 60).toFixed(0) + ' min')})`);
  assert.ok(weak.changes.length <= 12 && weak.changes.filter((c) => c.t > HOUR).length <= 2, `never hunting (${weak.changes.length} changes in four hours)`);
  const made = venue({ hz: 60, full: 25, seconds: 400, again: [120, 240] });
  assert.ok(made.at(119) === 0.72 && made.changes.every((c) => c.t < 120) && made.scale === 0.72, `made again, it starts from the level it had found (${told(made)})`);
  const mixed = venue({ hz: 60, full: (t, w) => (w % 2 ? 25 : 8), seconds: HOUR });
  assert.ok(mixed.scale === 0.72 && mixed.changes.length <= 7, `worlds of unequal weight: the level that holds the heaviest, not a change with every world (${told(mixed)})`);
  const thick = venue({ hz: 60, full: 25, seconds: 10 * LAP, world: 0.7 });
  assert.ok(thick.scale === 0.72 && thick.changes.length === 1, `dives with hardly a second between them: a look carries across them, and a weak GPU is still found (${told(thick)})`);
  const small = venue({ hz: 60, px: 618 * 1372, full: 200, seconds: 600 });
  assert.ok(small.scale === 0.42 && small.changes[0].t < small.first + 15 && small.frameMs < 17.5, `a phone's GPU, on a small canvas of fine pixels: far down, as soon, and it holds the pace there (${told(small)})`);
  // a page still busy loading while the opening plays: its frames come slowly, and are not the display's pace
  for (const load of [17, 30]) for (const secs of [2, world(0, -1.5), world(0, 0.5), world(0, 3.5), world(0, 8.5)]) for (const full of [6, 25, 36, 80]) {
    const v = { hz: 60, full, seconds: 300 }, calm = venue(v), r = venue({ ...v, stall: (t) => (t < secs ? load : 0) });
    assert.ok(r.frameMs < calm.frameMs * 1.05 && r.scale === calm.scale, `a start on a page that is busy for ${secs} s ends where a quiet one does (world ${full} ms, ${load} ms more a frame: ${r.frameMs.toFixed(1)} ms at ${r.scale}, not ${calm.frameMs.toFixed(1)} at ${calm.scale}; ${told(r)})`);
    if (full === 6) assert.ok(r.under(0.7) < 5 && r.under(1) < 2.2 * LAP, `and a GPU with time to spare hardly notices (${told(r)})`);
  }
  const g30 = venue({ hz: 30, full: 47, seconds: 600 });
  assert.ok(g30.under(0.72) < 9, `it is there at once, not level by level, and looks at the bottom once more (${told(g30)})`);
  assert.ok(g30.scale === 0.72 && g30.frameMs < 34, `a weak GPU on a 30 Hz output gives up detail and holds the 30 (${g30.frameMs.toFixed(1)} ms at ${g30.scale})`);

  // a phone: a small canvas, and a screen that shows half as much again each way. (full: ms for 1080p's pixels; this
  // canvas has three tenths of them at full detail, two thirds at its finest.) The finer picture is a luxury: it
  // comes by one step at a time after the dives, and stays only while frames come at sixty
  const half = Math.sqrt(1.5), phone = (v) => venue({ hz: 120, px: 576 * 1070, finest: 1.5, ...v });
  const roomy = phone({ full: 12, seconds: 900 });
  assert.ok(roomy.changes.length === 2 && roomy.at(roomy.first + 10) === half && roomy.at(roomy.first + 20) === 1.5 && roomy.scale === 1.5 && roomy.frameMs < 9,
    `a phone with time to spare: a finer picture within ten seconds of the first world, the screen's own within twenty, at the display's pace (${told(roomy)}; ${roomy.frameMs.toFixed(1)} ms)`);
  const some = phone({ full: 30, seconds: 4 * HOUR });
  assert.ok(some.scale === half && some.frameMs < 17.5 && some.under(half, 60) < 60 && some.changes.length <= 14, `one with some: the step that still comes at sixty (${told(some)}; ${some.frameMs.toFixed(1)} ms)`);
  const none = phone({ full: 47, seconds: 4 * HOUR });
  assert.ok(none.scale === 1 && none.under(1) === 0 && none.changes.length <= 14, `one with none: full detail, and a try now and then (${told(none)})`);
  quiet({ hz: 120, px: 576 * 1070, finest: 1.5, full: 64, free: true, seconds: HOUR }, 'where full detail comes at fifty, that is fast enough, and nothing finer is tried');
  quiet({ hz: 60, full: 6, finest: 1.05, seconds: 300 }, 'a canvas hardly finer than full detail is not worth a change');
  const coarse = venue({ hz: 60, px: 618 * 1372, finest: 1.5, full: 200, seconds: 600 });
  assert.ok(coarse.scale === 0.42 && coarse.changes.every((c) => c.to <= 1) && told(coarse) === told(small), `a weak phone is found as soon as ever, and spared the finer levels (${told(coarse)})`);
  const slowOut = phone({ hz: 30, full: 12, seconds: 300 });
  assert.ok(slowOut.scale === 1.5 && slowOut.frameMs < 34, `a 30 Hz output: finer where frames come as they did (${told(slowOut)})`);
  // it warms up in the hand, and its GPU slows down: back to full detail within seconds, then the step that holds
  const warm = phone({ full: (t) => (t < world(4, 10) ? 12 : 30), seconds: HOUR });
  assert.ok(warm.at(world(4, 9)) === 1.5 && warm.at(world(4, 15)) === 1 && warm.scale === half && warm.under(1) === 0 && warm.changes.length <= 14, `a phone that throttles gives the luxury up at once, and no more than that (${told(warm)})`);
  const hot = phone({ full: (t) => (t < world(4, 10) ? 12 : 120), seconds: HOUR });
  assert.ok(hot.at(world(4, 25)) < 1 && hot.scale === 0.6 && hot.frameMs < 17.5, `one that throttles badly goes on down from there, as any slow GPU does (${told(hot)}; ${hot.frameMs.toFixed(1)} ms)`);
  // something else slows the page for a while: the finer picture goes, and comes back
  const load = phone({ full: 12, seconds: 3000, stall: (t) => (t >= world(4, 5) && t < world(4, 35) ? 25 : 0) });
  assert.ok(load.at(world(4, 4)) === 1.5 && load.scale === 1.5 && load.under(1) < 60, `half a minute of load costs it the finer picture for a while (${told(load)})`);
  const kept = phone({ full: 12, seconds: 400, again: [120, 240] });
  assert.ok(kept.at(119) === 1.5 && kept.changes.every((c) => c.t < 120) && kept.scale === 1.5, `made again, it starts as fine as it was (${told(kept)})`);
  const turned = phone({ full: 12, seconds: 400, px: (t) => (t < 200 ? 576 * 1070 : t < 300 ? 576 * 1010 : 960 * 1070) });
  assert.ok(turned.at(299) === 1.5 && turned.changes.some((c) => c.canvas && c.to === 1 && c.t >= 300) && turned.scale > 1, `a little taller or shorter is the same canvas; a much bigger one starts at full detail and finds its own (${told(turned)})`);

  // fewer pixels buy nothing: back at full detail
  const hopeless = venue({ hz: 60, full: 0.5, fixed: 40, seconds: 2 * HOUR });
  assert.ok(hopeless.scale === 1 && hopeless.changes.length <= 5 && hopeless.changes.every((c) => c.t < 600), `where pixels are not the cost it looks, checks once, and stays at full detail (${told(hopeless)})`);

  // hitches are not a slow GPU
  for (const ms of [100, 250, 1600, 5000]) for (const at of [1, 5.3, world(0, -1), world(0, 1), world(0, 4.7), world(0, 12.4), world(0, LIFE + 3)]) quiet({ hz: 60, full: 6, seconds: world(1, 10), stall: (t) => (Math.abs(t - at) < 0.009 ? ms : 0) }, `a stall of ${ms} ms at ${at} s costs no detail`);
  for (const at of [3, world(0, 1), world(0, 9), world(0, 22)]) quiet({ hz: 60, full: 6, seconds: world(0, 40), timing: (i, ms, t) => (t >= at && t < at + 0.6 ? ms * 2 : ms) }, `doubled frames for 0.6 s at ${at} s cost no detail`);
  const passing = venue({ hz: 60, full: 6, seconds: world(3, 0), timing: (i, ms, t) => (t >= world(0, 4) && t < world(0, 10) ? ms * 2 : ms) });
  assert.ok(passing.scale === 1 && passing.at(world(0, 130)) === 1 && passing.changes.length > 1, `a step taken for a passing load (six seconds of doubled frames) is undone within two minutes (${told(passing)})`);

  // irregular timing, the app's own frame cap: a GPU with headroom keeps full detail
  quiet({ hz: 60, full: 6, seconds: 300, jitter: 3 }, 'jitter is not slowness');
  quiet({ hz: 60, full: 6, seconds: 300, timing: (i, ms) => (i % 2 ? 25 : 8) + ms - 16.67 }, 'frames in pairs of 8 and 25 ms are 60 a second');
  quiet({ hz: 60, full: 6, seconds: 300, cap: 15 }, 'the app drawing 15 frames a second by its own choice is not a slow GPU');
  quiet({ hz: 60, full: 45, seconds: 300, cap: 15 }, 'nor is a GPU that keeps up with what the app asks of it: frames the app did not draw in are not its doing');

  // the display changes under it
  const slower = venue({ hz: (t) => (t < world(1, 5) ? 60 : 30), full: 6, seconds: world(2, 0) });
  assert.ok(Math.abs(slower.yard - 33.3) < 2 && slower.scale === 1, `a display that slows down: within the minute the yardstick is its pace (${slower.yard.toFixed(1)} ms; ${told(slower)})`);
  const slowerOn = venue({ hz: (t) => (t < world(1, 5) ? 60 : 30), full: 6, seconds: 900 });
  assert.ok(slowerOn.scale === 1 && slowerOn.changes.length <= 5 && slowerOn.changes.every((c) => c.t < 300), `one look, checked once, and no more (${told(slowerOn)})`);
  const faster = venue({ hz: (t) => (t < world(1, 5) ? 30 : 60), full: 6, seconds: world(2, 0) });
  assert.ok(faster.scale === 1 && faster.changes.every((c) => c.t < world(0, 10)), `a display that speeds up changes nothing (${told(faster)})`);
  assert.ok(faster.mem.disp < 18, `and the yardstick follows it (${faster.mem.disp.toFixed(1)} ms)`);
  const ratchet = venue({ hz: (t) => (t < DOOR ? 60 : 50), full: (t) => (t > world(9, 2) && t < world(9, 38) ? 45 : 8), seconds: 1500 });
  assert.ok(ratchet.at(world(9, 1)) === 1 && ratchet.at(world(9, 38)) < 1 && ratchet.at(world(14, 10)) === 1 && ratchet.scale === 1, `after a moment on a faster display, detail given up for a heavy passage still comes back (${told(ratchet)})`);

  // no frames, no verdict
  const look = down.t + 1, tryAt = weak.changes[1].t + 1;      // in the middle of its first look down; of its first try up
  for (const [at, stood] of [[look, 1], [tryAt, 0.72], [120, 0.72]]) {
    const r = venue({ hz: 60, full: 25, seconds: at + 720, hidden: (t) => t >= at && t < at + 600 });
    const away = r.changes.filter((c) => c.still);
    assert.ok(away.length <= 1 && r.at(at + 3) === stood && r.at(at + 599) === stood, `hidden at ${at.toFixed(0)} s: it stands where it last stood, and moves no more until frames return (${told(r)})`);
    assert.equal(r.scale, 0.72, 'and carries on when they do');
  }
  const covered = venue({ hz: 60, full: 25, seconds: look + HOUR + 60, covered: (t) => t >= look && t < look + HOUR });
  assert.ok(covered.at(look + 3.5) === 1 && covered.at(look + HOUR - 1) === 1 && covered.scale === 0.72, `the frames stop in the middle of a look: it is given up within seconds, not left at a level nothing has proved (${told(covered)})`);
  // slow frames seen while a dive was under way wait for it to land; if the frames stop first, they say nothing
  const stale = (silence, landed) => {
    const g = makeGovernor();
    let low = 1;
    const step = (sec, diving) => { low = Math.min(low, g.step(sec, diving)); };
    const run = (sec, ms, diving) => { for (let t = 0, c = 0; t < sec; t += ms / 1000) { g.frame(ms); if ((c += ms / 1000) >= 0.5) { step(c, diving); c = 0; } } };
    run(6, 16.7, false);
    run(8, 45, true);
    assert.equal(low, 1, 'nothing moves during a dive');
    for (let i = 0; i < silence * 2; i++) step(0.5, true);
    if (landed) run(4, 45, false); else for (let i = 0; i < 2 * HOUR * 2; i++) step(0.5, false);
    return low;
  };
  assert.ok(stale(1, true) < 1, 'slow frames before and after a dive: it acts when the dive has landed');
  assert.equal(stale(1, false), 1, 'no verdict at a step that saw no frame, not even for a moment');
  assert.equal(stale(3, false), 1, 'slow frames from before the frames stopped say nothing seconds later, or two hours later');

  // the detail param; the canvas
  const held = venue({ hz: 60, full: 25, seconds: 900, hold: (t) => t >= 200 && t < 500 });
  assert.ok(held.changes.every((c) => c.t < 200 || c.t > 560) && held.at(560) === 0.72 && held.scale === 0.72, `detail set by hand: the governor waits, and auto resumes where it stood, without a burst (${told(held)})`);
  const grown = venue({ hz: 60, full: 45, seconds: 700, px: (t) => (t < 300 ? 1280 * 720 : 1920 * 1080) });
  const jump = grown.changes.find((c) => c.canvas);
  assert.ok(grown.at(299) === 0.85 && jump && jump.to === 0.5 && grown.scale === 0.6 && grown.frameMs < 17.5, `a bigger canvas starts from the level that asks no more of the GPU, and finds its own (${told(grown)})`);
  // a busy page: a share of the frames comes a refresh late, in runs. Looks then differ among themselves, and
  // no single one of them is a verdict: a GPU with time to spare keeps full detail (one look down and its check
  // are what the unevenness may cost), and a weak one still ends where it holds the pace
  const F = 1000 / 60;
  const late = (share, run, seed) => {
    const r = rng(seed);
    let left = 0;
    return (i, ms) => { if (left > 0) left--; else if (r() < share / (run * (1 - share) + share)) left = run - 1; else return ms; return ms + F; };
  };
  for (const [share, run, seed] of [[0.3, 6, 1], [0.4, 6, 2], [0.46, 6, 2], [0.46, 1, 1]]) {
    const r = venue({ hz: 60, full: 6, seconds: HOUR, timing: late(share, run, seed) });
    assert.ok(r.scale === 1 && r.under(1) < 60 && r.changes.length <= 6,
      `${share * 100} % of the frames late, ${run} at a time: full detail, but for a look down and its check (${r.under(1).toFixed(0)} s below it; ${told(r)})`);
  }
  for (const seed of [1, 2]) {
    const r = venue({ hz: 60, full: 25, seconds: HOUR, timing: late(0.3, 6, seed) });
    assert.ok(r.scale === 0.72 && r.under(0.72) < 120 && r.under(0.73) > HOUR - 120, `a weak GPU on a busy page is still found, and not walked down past the level that holds (${told(r)})`);
  }

  // short of the pace at every level: its own best stands, and the levels above it are tried as any others are
  const best = venue({ hz: 60, fixed: (t) => (t < 60 ? 40 : 20), full: (t) => (t < 60 ? 0.5 : 20), seconds: HOUR });
  assert.ok(best.scale === 0.72 && best.under(0.72) < 4.5 * LAP, `a look that ends at the bottom with its own best does not leave it there (${told(best)})`);
  // ...and where the display is known to be faster, it is looked at again: an hour on, then two (what holds a
  // machine to its own pace can pass, and nothing shows it from where it stands)
  const eased = venue({ hz: 60, full: 27, fixed: (t) => (t < 600 ? 13.6 : 0), seconds: 1.1 * HOUR });
  assert.ok(eased.at(HOUR - 5) === 1 && eased.scale === 0.72 && eased.frameMs < 17.5, `its own best is looked at again an hour on, and the level that now holds the display's pace is found (${told(eased)})`);
  const own = venue({ hz: 60, full: 27, fixed: 13.6, seconds: 4 * HOUR });
  const again = own.changes.filter((c) => c.to === BOTTOM && c.t > 600).map((c) => c.t);
  assert.ok(again.length === 2 && Math.abs(again[0] - HOUR) < 120 && Math.abs(again[1] - 3 * HOUR) < 240 && own.scale === 0.85,
    `where it is still its best, such looks come an hour on, then two hours after that (${again.map((t) => (t / 60).toFixed(0) + ' min')}; ${told(own)})`);

  // a passing stutter costs the same every time: the levels it was taken down past are not held against it
  for (const [every, most] of [[2400, 150], [1200, 150]]) {
    const r = venue({ hz: 60, full: 6, seconds: 4 * HOUR, timing: (i, ms, t) => (t >= 1200 && (t - 1200) % every < 5 ? ms * 2 : ms) });
    const worst = Math.max(...Array.from({ length: Math.floor((4 * HOUR - 1200) / every) }, (_, k) => r.under(1, 1200 + k * every, 1200 + (k + 1) * every)));
    assert.ok(r.scale === 1 && worst < most, `five seconds of doubled frames every ${every / 60} minutes: full detail again within minutes, each time (${worst.toFixed(0)} s below it at the worst; ${told(r)})`);
  }

  // busy twice, the second time before it is back up from the first: a look that is due just as the page is free again
  // compares good frames with good ones, and must not take the display's own pace for the best it can do
  for (const from of [world(0, 14), world(0, LIFE + 6), world(1, -8), world(1, 9), world(1, LIFE - 2)]) for (const len of [58, 82, 106, 131]) {
    const r = venue({ hz: 60, full: 9, seconds: from + len + 900, seed: 3, timing: (i, ms, t) => ((t >= world(0, 4) && t < world(0, 10)) || (t >= from && t < from + len) ? ms * 2 : ms) });
    assert.ok(r.scale === 1, `doubled frames for six seconds, and for ${len} s from ${from} s: full detail again a quarter of an hour on (${told(r)})`);
  }

  // made again while the page is busy: the opening's frames come slower than the display shows them, and what was known
  // of it stands. The load is like any that passes: a step down at the most, undone a level a world
  const busyAgain = venue({ hz: 60, full: 25, seconds: HOUR, again: [300], stall: (t) => (t >= 302 && t < 302 + world(0, 4.3) ? F : 0) });
  assert.ok(busyAgain.at(302 + world(2, 10)) === 0.72 && busyAgain.under(0.5, 300) === 0 && busyAgain.scale === 0.72 && busyAgain.frameMs < 17.5, `made again under load, a weak GPU has the level that holds two worlds on (${told(busyAgain)})`);
  assert.ok(busyAgain.mem.disp < 17.5, `and the display's pace is what it was (${busyAgain.mem.disp.toFixed(1)} ms)`);

  // a look down that found nothing does not make it deaf for an hour: a GPU that runs short later is heard
  for (const [why, v] of [['a busy page', { hz: 60, stall: (t) => (t >= 60 && t < 300 ? 25 : 0) }], ['a slower display', { hz: (t) => (t >= 60 && t < 300 ? 30 : 60) }]]) {
    const r = venue({ ...v, full: (t) => (t >= 600 ? 25 : 12), seconds: 1500 });
    const heard = r.changes.find((c) => c.t > 600 && c.to === 0.72);
    assert.ok(heard && heard.t < 600 + 300 && r.scale === 0.72, `${why} for four minutes, then a GPU short of time: the level that holds within five minutes (${told(r)})`);
  }
  const cpu = venue({ hz: 60, full: 6, seconds: 4 * HOUR, stall: (t) => (t >= 300 && t % 600 < 300 ? 25 : 0) });
  const looks = cpu.changes.filter((c) => c.to < c.from).map((c) => c.t);
  assert.ok(cpu.scale === 1 && looks.length <= 7 && looks.every((t, i) => i < 3 || t - looks[i - 1] >= (looks[i - 1] - looks[i - 2]) * 1.5),
    `a page that is busy every other five minutes: the looks that find nothing come ever further apart (${looks.map((t) => (t / 60).toFixed(0) + ' min')})`);

  // the display's pace unseen, a look to the bottom, a jump back up that fails: the levels between have their turn, one with every world
  const between = venue({ hz: 60, full: 20, fixed: 8, seconds: 600, hidden: (t) => t < 10 });
  assert.ok(between.at(150) === 0.6 && between.under(0.6, 0, 600) < 150, `a jump back up that fails does not leave it at the bottom for ten minutes (${told(between)})`);

  // back from a minute away (no frames and no update()): a look finished before it is not judged after it
  for (let at = world(0, 20); at < world(0, 22); at += 0.05) {
    const r = venue({ hz: 60, full: 6, seconds: at + 70, timing: (i, ms, t) => (t >= at - 4.6 && t < at ? ms * 2 : ms), away: [[at, 60]] });
    assert.ok(!r.changes.some((c) => c.t > at + 60 && c.t < at + 63), `slow frames, then a minute away from ${at.toFixed(2)} s: nothing changes on coming back (${told(r)})`);
  }
}

console.log('check-qualia-guardian-governor: all good');
