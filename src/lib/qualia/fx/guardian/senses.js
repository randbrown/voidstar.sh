// Guardian — its senses: the one place where the outside world comes into the
// quale. take(field), once a frame, turns everything the app hands over (the
// sliders, the frame's step and clock, the music, the performer in the camera)
// into plain finite numbers in range; nothing downstream reads the field
// itself. Pure (no GL, no DOM), so it can be checked in node, and it makes no
// object, array or string per frame.
//
// One rule guards every number, num() in ./util.js: a finite number, or a
// string that spells one, held to its range; anything else gives the last good
// value. In the same way a select keeps to its options, and a toggle to on and
// off (true, false, or a number: on unless it is 0). So a bad value (NaN out
// of a modulator, a word from a pattern, a slider that is missing) costs the
// frame it arrives in at most: nothing that is eased or accumulated further on
// ever sees it, and nothing stays poisoned. (The audio frame is read in one
// place too, the input stage of ./brain.js, by the same rule: a level that is
// no number is silence for that frame.)
//
// take() returns one object, updated in place:
//   params   the quale's sliders, selects and toggles, clean. A param this
//            file has not been told of is passed on as it came, with one care:
//            if it was a number when it first came, it is held to numbers from
//            then on (anything else in its place gives the last one). Its range
//            is not known here: a new slider wants its line in take().
//   dt       the frame's step in seconds as the app gives it, 0..2: the same
//            step for the ears, the journey and the trails. (One longer than
//            that is no step, whatever made it: the last good one stands.)
//   gap      seconds since the app last drew, by the clock (after a pause dt stops short of it)
//   o        what the picture hears (below)
//   seen     1 while the camera sees the performer, else 0
//   headX, headY   their head, -1..1 from its resting place, times `poseReactivity`
//
// ── what the picture hears (o) ───────────────────────────────────────────────
// Two brains run side by side. One is played the music. The other is played
// nothing, ever, so it is at every moment exactly what there is with the audio
// off: the idle clock, with its slow breathing bands, its soft kicks at 80 bpm
// and a swell now and then. `reactivity` (0..2) says how much the picture
// listens:
//   0      the idle clock alone, whatever is playing
//   0..1   a straight mix of the two
//   1      what was heard, as it was heard
//   1..2   what was heard counts for more: levels and the kick's envelope are
//          lifted along a curve that stays inside 0..1 (a full kick is still a
//          full kick, a soft one comes closer to it)
// The listening brain always gets the sound as it came, so its tempo, its
// sense of whether anything is playing and its beat grid do not know the
// slider exists. And the slider is eased here (twice over, so that it sets
// off gently too): a jump of it never lands as a step. What no easing can
// take away altogether is a slider written end to end on every single frame:
// of that swing some 4% is left at 60 frames a second (less at more, 14% at
// 30), and the levels shiver by as much.
//
// Sound that is barely there is not a picture: an open line with nothing
// playing on it, a room. What was heard takes the picture over as it grows
// as loud as the idle clock is itself, and until then the idle clock makes up
// the rest, as it makes up all of it in silence. So a faint source does not
// leave the picture with next to nothing in it (three quarters of the idle
// clock's own level at the least), and nothing steps when sound comes up out
// of silence. A beat that is trusted carries the picture whatever its level.
//
// Levels (energy, the bands, the spectrum) are taken relative to how loud this
// source usually is while its beat is going: that average, over the last half
// minute of beat, is brought to the level the worlds are drawn for. A quiet
// input and a hot one then give the same picture, while a quiet passage still
// stands below a loud one: a breakdown moves the average very little, and
// music without a beat does not move it at all for as long as the grid is
// trusted, nor for half a minute after (so the beat is not blown up when it
// comes back). Left without a beat for longer than that, what the beat taught
// is let go, over another half minute: what plays by then may be another
// source or another piece, and is taken at the level it comes in at.
//
//   on        0..1  how much of the picture is music (sound is present, loud enough to be one, and listened to)
//   energy    0..1  overall level, fast
//   bass mids highs 0..1
//   kick      bool  one frame: a kick that sends a wave has landed (the newest of `kicks`, below)
//   kickEnv   0..1  set by a kick, decaying
//   beatConf  0..1  how far the beat grid may be trusted (0.5 and up: locked): the listening
//                   brain's own confidence, except that it is not let fall while a strong
//                   build is on. The brain's fades once the kicks stop, and would drop the
//                   grid three bars into a breakdown, a beat or two before the drop that
//                   lands on it. (When a groove simply ends there is no such build, and the
//                   grid is let go as the brain lets it go.) Below half listening it fades to
//                   0: a picture that does not listen keeps its own time.
//   period, beatCount, bar, barPhase   the listening brain's beat grid, untouched
//   build     0..1  tension: the kick is gone while the highs climb
//   drop      bool  one frame: the kick is back (at reactivity 0: the idle clock's own soft one)
//   dropEnv   0..1  set by a drop, decaying
//   drops, phrases   int   how many of each there have been: drops as above, and phrases of 16 beats,
//                   told by whichever of the two brains is the louder in the mix
//   calm      0..1  a quiet or beatless passage
//   spec      Float32Array(NSPEC) 0..1
//   kicks     Float32Array(4) seconds since each of the last four kicks that send a wave
//             through the picture, newest first (30: long ago). A wave is drawn at full
//             strength whatever its kick's own, so only kicks of some strength are let in:
//             every real one, and of the idle clock's soft ones the first and third of a
//             bar. They come from whichever of the two brains is the louder in the mix.
//             The seconds are the ears' own (the brains' dt: the frame's step, or what the
//             clock says where that was cut short or missing), as the kicks' are.
//   kickAmps  Float32Array(4) their strengths as the picture hears them

import { NSPEC } from './kit.js';
import { makeBrain, BUILD_ON } from './brain.js';
import { ease, num } from './util.js';

const DT_MAX = 2;            // s: the longest step there is (the app's own longest, under a frame cap of 1 fps, is 1.5)
const CLOCK_MAX = 1e9;       // s: longer than any clock has been running
const SLIDER_RATE = 12;      // 1/s: how fast the picture follows `reactivity` (as it follows the other sliders)
const USUAL = 0.32;          // the average energy of a beat at the level the worlds are drawn for
const USUAL_T = 30;          // s of beat over which "how loud it usually is" is taken…
const USUAL_T0 = 2;          // …starting, at the first beat, from USUAL as if it had been heard for this long
const USUAL_KEPT = 30;       // s without a trusted beat for which that is kept as it is (the longest breakdowns), before it is let go
const GAIN_MAX = 3;          // the most a quiet source is brought up: noise is not music
const WAVE_MIN = 0.2;        // the least strength of a kick that sends a wave
const LONG_AGO = 30;         // s: a kick this old has left the picture
const NONE = Object.freeze({});

// A toggle: true or false, or a number (a pattern writes 0 and 1): on unless it is 0.
function flag(v, was) {
  if (v === true || v === false) return v;
  const n = num(v, -1, 1, NaN);
  return n === n ? n !== 0 : was;
}

/**
 * @param {Record<string, string[]>} selects  the options each select may take; the first is where it starts
 */
export function makeSenses(selects = {}) {
  const hear = makeBrain();          // is played the music
  const alone = makeBrain();         // is played nothing: the idle clock
  const a = hear.o, b = alone.o;
  const SELECT_IDS = Object.keys(selects);

  // the sliders and toggles, each where it starts (take() has their ranges), then the selects
  const params = {
    pace: 1, wrath: 1, glow: 1, trails: 0.3, echo: 0, trip: 0.5, seed: 0, reactivity: 1, poseReactivity: 1,
    dive: false, auto: true,
  };
  for (const k of SELECT_IDS) params[k] = selects[k][0];
  const known = new Set(Object.keys(params));
  const numbers = new Set();         // params this file was not told of that were numbers when they first came

  const o = {
    on: 0, energy: 0, bass: 0, mids: 0, highs: 0, kick: false, kickEnv: 0,
    beatConf: 0, period: a.period, beatCount: 0, bar: 0, barPhase: 0,
    build: 0, drop: false, dropEnv: 0, drops: 0, phrases: 0, calm: 1,
    spec: new Float32Array(NSPEC), kicks: new Float32Array(4).fill(LONG_AGO), kickAmps: new Float32Array(4),
  };
  const out = { params, dt: 0, gap: 0, o, seen: 0, headX: 0, headY: 0 };

  // What is kept from one frame to the next. (In an object, as the output is: a number
  // written to a variable of makeSenses() itself is allocated anew at each writing.)
  const mem = {
    listen: -1, aim: 0,              // `reactivity` as the picture follows it (-1: not heard of yet), and half-way there
    usual: USUAL, heardFor: 0,       // how loud the source usually is, and for how many seconds its beat has been heard
    beatless: 0,                     // seconds since a beat was last trusted (up to USUAL_KEPT)
    gain: 1,                         // what that makes of its levels
    trust: 0,                        // the beat grid's, as the picture has it
    time: NaN,                       // the frame's clock, for the ears (NaN: there is none)
    phraseA: 0, phraseB: 0,          // the two brains' own counts of phrases, as they last stood
    conf: 0, headX: 0, headY: 0,     // the performer, as last seen
  };

  // The music: both brains take the frame's step (out.dt, with the clock in mem.time), and
  // what the picture is driven by is made of the two.
  function hearing(audio) {
    hear.step(audio, out.dt, mem.time);
    alone.step(null, out.dt, mem.time);
    // From here on time is the ears': the step as the brains took it (the frame's, or the clock's where
    // that was cut short or missing). It is the time their kicks are told in.
    const dt = a.dt, on = a.on;

    // `reactivity` as the picture follows it: eased twice, each at twice the rate (as quick as once at the
    // rate, and less is left of a slider that is thrown about on every frame)
    const r = params.reactivity;
    if (mem.listen < 0) mem.aim = mem.listen = r;
    else {
      const k = ease(dt, 2 * SLIDER_RATE);
      mem.aim += (r - mem.aim) * k;
      mem.listen += (mem.aim - mem.listen) * k;
      // (it arrives: at 0 the picture is the idle clock, at 1 what was heard, to the last bit)
      if (Math.abs(r - mem.aim) < 1e-4 && Math.abs(r - mem.listen) < 1e-4) mem.aim = mem.listen = r;
    }
    const listen = mem.listen;

    // the beat grid's trust, as the picture has it: the brain's own, not let fall while a strong build is on
    if (!(a.build * on > BUILD_ON && a.beatConf < mem.trust)) mem.trust = a.beatConf;

    // how loud the source usually is: learnt while it sounds and its beat is trusted…
    const heard = dt * on * a.beatConf;
    if (heard > 0) {
      mem.heardFor += heard;
      const k = Math.max(1 - Math.exp(-heard / USUAL_T), heard / (mem.heardFor + USUAL_T0));
      mem.usual += (a.energy - mem.usual) * k;
    }
    // …kept while the ears trust their grid and for a while after, then let go
    if (a.beatConf * on >= 0.5) mem.beatless = 0;
    else if (mem.beatless < USUAL_KEPT) mem.beatless += dt;
    else {
      const k = ease(dt, 1 / USUAL_T);
      mem.usual += (USUAL - mem.usual) * k;
      mem.heardFor -= mem.heardFor * k;
    }
    let gain = USUAL / mem.usual;
    if (gain > GAIN_MAX) gain = GAIN_MAX;
    mem.gain = gain;
    const g = 1 + (gain - 1) * on;                       // (the idle clock's own levels are what they are)
    const lift = listen > 1 ? 1 + (listen - 1) * on : 1;

    // how much of a picture there is in what is heard: all of one if its beat is trusted, or if it is as
    // loud (now, or over the last seconds) as the idle clock is; less than that, and the idle clock makes
    // up the rest
    let there = (a.level > a.energy ? a.level : a.energy) * g;
    there = there < b.energy ? there / b.energy : 1;
    if (there < 2 * mem.trust) there = 2 * mem.trust;
    if (there > 1) there = 1;
    const w = (listen < 1 ? listen : 1) * (1 - on + on * there);

    // a level: what was heard, at this source's gain, lifted, then mixed with the idle clock's
    let y = a.energy * g; if (y > 1) y = 1; if (lift > 1) y = 1 - Math.pow(1 - y, lift);
    o.energy = w < 1 ? b.energy + (y - b.energy) * w : y;
    y = a.bass * g; if (y > 1) y = 1; if (lift > 1) y = 1 - Math.pow(1 - y, lift);
    o.bass = w < 1 ? b.bass + (y - b.bass) * w : y;
    y = a.mids * g; if (y > 1) y = 1; if (lift > 1) y = 1 - Math.pow(1 - y, lift);
    o.mids = w < 1 ? b.mids + (y - b.mids) * w : y;
    y = a.highs * g; if (y > 1) y = 1; if (lift > 1) y = 1 - Math.pow(1 - y, lift);
    o.highs = w < 1 ? b.highs + (y - b.highs) * w : y;
    for (let i = 0; i < NSPEC; i++) {
      y = a.spec[i] * g; if (y > 1) y = 1; if (lift > 1) y = 1 - Math.pow(1 - y, lift);
      o.spec[i] = w < 1 ? b.spec[i] + (y - b.spec[i]) * w : y;
    }
    y = a.kickEnv; if (lift > 1) y = 1 - Math.pow(1 - y, lift);
    o.kickEnv = w < 1 ? b.kickEnv + (y - b.kickEnv) * w : y;

    o.on = on * w;
    o.build = w < 1 ? b.build + (a.build - b.build) * w : a.build;
    o.dropEnv = w < 1 ? b.dropEnv + (a.dropEnv - b.dropEnv) * w : a.dropEnv;
    o.calm = w < 1 ? b.calm + (a.calm - b.calm) * w : a.calm;
    o.drop = w > 0 ? a.drop : b.drop;
    if (o.drop) o.drops += 1;
    if (w < 0.5 ? b.phrase > mem.phraseB : a.phrase > mem.phraseA) o.phrases += 1;
    mem.phraseA = a.phrase; mem.phraseB = b.phrase;
    o.beatConf = w < 0.5 ? mem.trust * 2 * w : mem.trust;
    o.period = a.period; o.beatCount = a.beatCount; o.bar = a.bar; o.barPhase = a.barPhase;

    // the kicks that send a wave: the ones in the picture grow older, a new one joins them
    for (let i = 0; i < 4; i++) { const age = o.kicks[i] + dt; o.kicks[i] = age < LONG_AGO ? age : LONG_AGO; }
    const src = w < 0.5 ? b : a;
    o.kick = src.kick && src.kickAmp >= WAVE_MIN;
    if (o.kick) {
      for (let i = 3; i > 0; i--) { o.kicks[i] = o.kicks[i - 1]; o.kickAmps[i] = o.kickAmps[i - 1]; }
      o.kicks[0] = src.kicks[0];
      o.kickAmps[0] = src.kickAmp * (w < 0.5 ? 1 - w : w);
    }
  }

  function take(field) {
    const f = field !== null && typeof field === 'object' ? field : NONE;
    // the frame's step: a time, 0 or more. One longer than any there is (a clock that leapt, a unit
    // mistaken) is not cut down to the longest: it is no step, and the last good one stands.
    const dt = num(f.dt, 0, Infinity, out.dt);
    if (dt <= DT_MAX) out.dt = dt;
    out.gap = num(f.renderDt, 0, CLOCK_MAX, out.dt);

    // ── the sliders (each with its least and its most), the toggles, the selects ──
    // (a new slider is cleaned once it has its line here and its start in `params` above)
    const raw = f.params !== null && typeof f.params === 'object' ? f.params : NONE;
    params.pace = num(raw.pace, 0.2, 4, params.pace);
    params.wrath = num(raw.wrath, 0, 2, params.wrath);
    params.glow = num(raw.glow, 0, 2, params.glow);
    params.trails = num(raw.trails, 0, 1, params.trails);
    params.echo = num(raw.echo, 0, 1, params.echo);
    params.trip = num(raw.trip, 0, 1, params.trip);
    params.seed = num(raw.seed, 0, 999, params.seed);
    params.reactivity = num(raw.reactivity, 0, 2, params.reactivity);
    params.poseReactivity = num(raw.poseReactivity, 0, 2, params.poseReactivity);
    params.dive = flag(raw.dive, params.dive);
    params.auto = flag(raw.auto, params.auto);
    for (let i = 0; i < SELECT_IDS.length; i++) {
      const k = SELECT_IDS[i], v = raw[k];
      if (typeof v === 'string' && selects[k].includes(v)) params[k] = v;
    }
    for (const k in raw) {
      if (known.has(k)) continue;
      const v = raw[k];
      if (numbers.has(k)) params[k] = num(v, -Infinity, Infinity, params[k]);
      else if (typeof v !== 'number') params[k] = v;
      else if (v - v === 0) { if (params[k] == null) numbers.add(k); params[k] = v; }
    }

    // ── the music ── (a clock that cannot be read is no clock: the ears then go by dt alone)
    mem.time = num(f.time, -CLOCK_MAX, CLOCK_MAX, NaN);
    hearing(f.audio);

    // ── the performer ──
    const pose = f.pose, person = pose && pose.people && pose.people[0];
    mem.conf = person ? num(person.confidence, 0, 1, mem.conf) : 0;
    out.seen = mem.conf > 0.25 ? 1 : 0;
    const ch = f.channels;
    mem.headX = ch ? num(ch['pose.rel.head.x'], -1, 1, mem.headX) : 0;
    mem.headY = ch ? num(ch['pose.rel.head.y'], -1, 1, mem.headY) : 0;
    out.headX = mem.headX * params.poseReactivity;
    out.headY = mem.headY * params.poseReactivity;
    return out;
  }

  return {
    o, take,
    /** For the debug line: the listening brain's own output, the eased `reactivity`, the gain levels are taken at. */
    hear: a,
    get listen() { return mem.listen < 0 ? params.reactivity : mem.listen; },
    get gain() { return mem.gain; },
  };
}
