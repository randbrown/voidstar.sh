// Guardian — how finely the worlds are drawn: what the `detail` setting stands
// for, and the detail governor, which finds how much resolution the picture can afford.
// Pure (no GL, no DOM) and allocation-free per frame: it is handed frame
// times and answers with a scale, so it can be run against any display, GPU
// and busy page in node (scripts/check-qualia-guardian-governor.mjs does).

/** What the `detail` setting can be. */
export const DETAILS = ['auto', 'ultra', 'full', 'balanced', 'light'];
const LONGEST = { ultra: 3840, full: 1920, balanced: 1440, light: 1024 };      // the longest side the worlds are drawn at…
const DENSITY = 1.5;                  // …and how many pixels they get to a CSS pixel, at the most
const ULTRA = 1.5;                    // ultra: this much finer than full, each way
const FINE = 1920 * 1080;             // how many pixels auto goes to on a screen finer than full detail

/**
 * The sizes a canvas of W x H stands for (density: its pixels to a CSS pixel; a small dense screen's canvas
 * is finer than full detail), each as a scale to the canvas's own pixels:
 *   full, balanced, light
 *   ultra    half as fine again as full, whatever it costs. (Finer than the canvas, the picture is scaled
 *            down to it: every pixel then has more than one look at the relief.)
 * and for auto, which starts at full: `pixels`, what full detail comes to, and `finest`, how much finer
 * than that the picture could be (1: not at all).
 */
export function sizing(W, H, density = 1) {
  const longest = Math.max(W, H, 1), most = Math.min(1, DENSITY / (density > 0 ? density : 1));
  const to = (side) => Math.min(most, side / longest), full = to(LONGEST.full), pixels = W * H * full * full;
  return {
    full, balanced: to(LONGEST.balanced), light: to(LONGEST.light),
    ultra: Math.min(LONGEST.ultra / longest, Math.max(1, ULTRA * full)),
    pixels, finest: Math.max(1, Math.min(1 / full, Math.sqrt(FINE / pixels))),
  };
}

/** The scales the governor chooses from: each takes about three quarters of the pixels of the one before it, the last a ninth of the first. */
export const LEVELS = [1, 0.85, 0.72, 0.6, 0.5, 0.42, 0.34];
// Where the canvas is finer than full detail (a phone's dense screen), two levels more lie
// above it: half way there, and the canvas's own pixels.
const FULL = 2;

/**
 * The detail governor. With "detail" on auto the worlds are drawn at full
 * internal resolution, and resolution is given up only while that is what
 * keeps the frame rate. Every change makes the render targets again, a small
 * event on screen, so changes have to be rare and each one worth it.
 *
 * It is fed the browser's own frame intervals and judges them a look at a
 * time: two seconds of frames (those of a dive left out), their mean without
 * the stalls among them. No fresh frames, no verdict; and where the app itself
 * holds the pace back (frames it did not draw in), the GPU is not what is short.
 * Looks at one level differ among themselves, on a busy page by a good deal.
 * How much is kept count of, and one frame time is taken for shorter or longer
 * than another only where they are three times that apart: a look that happens
 * to come out well, or badly, decides nothing.
 *
 * A frame interval does not say why it is long: a GPU short of time, a display
 * that is simply slower and a page busy elsewhere all look alike. So the
 * governor keeps a yardstick, the pace this output is known to keep:
 *   - the display's: the opening sigil costs next to nothing, so its frames
 *     show it (but for an opening slower than forty frames a second: that may
 *     be a slow display, or a page still busy loading, and says nothing); and
 *     no twelve frames come faster than the display shows them, so faster
 *     frames at any time bring it down;
 *   - fifty frames a second is fast enough on any display;
 *   - the machine's own, where a look down bought nothing: pixels are not the
 *     cost, the level is put back, and that frame time is the yardstick until
 *     frames have come faster for a minute.
 * Frames are slow from 1.25 times the yardstick.
 *
 * Down, after two slow looks: as far as the frame times say is needed if cost
 * goes with the pixels, never less than a level, with a look at each stop; it
 * ends at the first level that keeps the pace and is a gain. What a stop has
 * to beat is the pace the level it left usually kept, where the slow looks
 * were within that level's unevenness, and else the slow pace itself. Where
 * the display's pace is not known, or pixels were found not to help before,
 * the look goes straight to the bottom, where a GPU short of time cannot fail
 * to show it, and comes back up to where the pace should hold. A GPU that
 * reaches the pace at no level keeps its own best, at the highest level that
 * gives it, and where the display is known to be faster than that it looks
 * again an hour on, then two, then four. A verdict that pixels are not the
 * cost is checked once, two minutes on (a look can fall into a passing load),
 * unless nothing has shown the display to be any faster; after that such a
 * look waits ten minutes, and three times longer each time it finds nothing
 * again (three hours at the most).
 *
 * Up, one level at a time, once a dive has landed: the level stays unless
 * frames come slower there than they usually did below. The first try follows
 * a descent within the minute (a step taken for a passing load is undone); a
 * level that fails is then left alone for ten minutes, and three times longer
 * each time it fails again, until the level it fell back to has held for as
 * long as it would itself be left alone next (half an hour where it has not
 * failed, or has failed a try): then that level and those below it start
 * afresh. Slow frames at a level it has climbed to send it straight back to
 * the level it last needed. While the machine's own pace is the yardstick no
 * level is tried: under a load that hides what pixels cost, every level looks
 * the same.
 *
 * Finer than full detail, where the canvas has the pixels, is a luxury: tried
 * like any level up, but only where full detail comes at sixty frames a second,
 * and kept only while the finer picture does too (or comes no slower than the
 * display lets full detail come). Two slow looks and it is given up, straight
 * back to full detail with nothing to prove, and left alone for ten minutes. As
 * little hangs on it, both of its levels may be climbed within one world.
 *
 * What it learns goes into `mem`, a plain object the caller keeps, so that a
 * later governor starts from it. It is kept by pixel count and by the display's
 * pace: on another canvas it starts from the level that fits, and on another
 * canvas or another display it forgets what it had proved and finds its level
 * again by looks and tries (a display's pace read while the page is busy is
 * not to be trusted with more).
 *
 *   frame(ms, plain, busy, free)   one browser frame took ms. plain: the opening sigil is all there
 *                                  is to draw; busy: not a frame to judge (shaders building, a dive);
 *                                  free: the quale was not asked to draw in it
 *   step(sec, diving, hold, gap, left)   seconds since the last step(); returns the scale to render at.
 *                                  Nothing moves during a dive. hold: detail is set by hand, or the
 *                                  page is hidden. gap: seconds since the app last drew, by the
 *                                  clock (after a pause, a look finished before it is not judged).
 *                                  left: seconds until the next dive: what is begun has to be over by then
 *   canvas(px, finest)             the canvas's pixels at full detail, and how much finer than that the
 *                                  canvas is (1: not at all); returns the scale
 */
export function makeGovernor(levels = LEVELS, mem = {}) {
  const scales = Float64Array.of(1, 1, ...levels), last = scales.length - 1;
  let top = FULL, fine = 1;                          // the finest level this canvas has a use for; how much finer than full detail that is
  const NB = 146;                                    // frame intervals: 1 ms bins to 100 ms, 20 ms bins from there to a second
  const cnt = new Uint16Array(NB), sum = new Float64Array(NB);
  // (what every frame adds to is kept in arrays: a fraction kept in a variable is allocated anew each time it changes)
  const span = new Float64Array(1);                  // the length of the look being gathered, ms
  const win = new Float64Array(4);                   // twelve frames at a time: their sum, and the three longest of them
  const seen = new Float64Array(scales.length);      // the frame time each level showed in the descent under way
  if (!mem.bar || mem.bar.length !== scales.length) {
    mem.level = FULL; mem.deep = FULL; mem.px = 0;   // the level it is settled at; the lowest it has needed of late; the pixel count they were found on
    mem.disp = 0; mem.own = 0;                       // the yardstick: the display's pace; this machine's own, where that is slower
    mem.blind = false; mem.again = false;            // pixels were found not to be the cost; and that is still to be checked once
    mem.futile = 0; mem.futWait = 120;               // no such look before `futile`
    mem.reWait = 3600;                               // how long until its own best is looked at again
    mem.noise = 2;                                   // how much two looks at one level differ, ms (taken for uneven until looks show otherwise)
    mem.clock = 0; mem.next = 0;                     // its clock; when it may next try a level up
    mem.bar = new Float64Array(scales.length);       // when each level may be tried again,
    mem.wait = new Float64Array(scales.length);      // and for how long it is left alone the next time it fails (0: not failed of late)
  }
  let level = mem.level, deep = Math.max(mem.deep, level), px = 0;
  let n = 0, spare = 0, skip = 0, long = 0;                               // the look being gathered
  let ready = false, T = 0, W = 0, lax = false;                           // a finished look
  let cn = 0, cplain = true, fast = 0, cal = 0, calReady = false, tuned = false;    // the display's pace: the fastest twelve frames; the opening's
  let slowRun = 0, okRun = 0, lastT = 0, prevT = 0, held = 0, easy = 0;
  let usual = 0;                                     // the pace this level usually keeps: its looks that were not slow, the later ones counting for more
  let got = 0, idle = 0, stopped = false, halted = false, wasDiving = false, landed = 100;
  // 1: a descent under way (from: where it began, home: where it stays if it cannot go on, ref: the frame time
  // its stops have to beat); 2: a try at the level above home
  let mode = 0, from = 0, home = 0, ref = 0, best = 0, dry = 0, base = 0, blindLook = false, relook = false;

  const share = (i) => scales[i] * scales[i];        // of full detail's pixels
  function empty() { cnt.fill(0); sum.fill(0); n = 0; span[0] = 0; spare = 0; }
  function wipe(ms) { empty(); skip = ms; ready = false; slowRun = 0; okRun = 0; }
  function move(to) { level = to; held = 0; wipe(700); }       // (the frames around a change are not its pace)
  function keep() { mem.level = level; mem.deep = deep; mem.px = px; }
  // What was proved belonged to another display, or to a canvas of another size.
  function forget() {
    mem.own = 0; mem.blind = mem.again = false; mem.futile = 0; mem.futWait = 120; mem.reWait = 3600;
    mem.bar.fill(0); mem.wait.fill(0); mem.next = mem.clock + 60;
  }
  // The look's frame time: the mean of its frames, without the stalls among them (frames two and a half
  // times the median or longer; a tenth of the look at the most, or they are its pace).
  function pace() {
    let b = 0, c = cnt[0];
    while (c * 2 <= n) c += cnt[++b];
    const lim = 2.5 * (b < 100 ? b + 1 : 20 * b - 1880);
    let out = 0;
    for (let i = NB - 1; (i < 100 ? i : 20 * i - 1900) >= lim; i--) out += cnt[i];
    const keep = n - Math.min(out, n / 10 | 0);
    let s = 0, left = keep;
    for (b = 0; b < NB && left > 0; b++) {
      c = cnt[b];
      if (c > left) { s += sum[b] * left / c; left = 0; } else if (c) { s += sum[b]; left -= c; }
    }
    return s / keep;
  }
  const other = (was, to) => was > 0 && (to > was * 1.1 || to * 1.1 < was);       // another canvas (not the same one a little taller)
  // The level that asks no more of the GPU on a canvas of `to` pixels than level k did on one of `was`
  // (what is finer than full detail is found anew on another canvas).
  function fit(k, was, to) {
    if (k <= FULL) return k < top || other(was, to) ? FULL : k;
    if (!(was > 0) || !(to > 0)) return k;
    const room = share(k) * was / to * 1.1;
    let i = FULL;
    while (i < last && share(i) > room) i++;
    return i;
  }
  // Level i did not hold: it is left alone for a while (`first`, if it has not failed of late), ten
  // minutes when it fails again, and three times longer each time after that.
  function leave(i, first) {
    const w = mem.wait[i];
    mem.bar[i] = mem.clock + (w || first);
    mem.wait[i] = w ? Math.min(10800, w * 3) : first < 600 ? 600 : 1800;
  }
  // Where to look below level i: the highest level whose frames should keep the pace, if a frame's cost
  // goes with its pixels (all: the cost of every one of them). A display takes whole refresh intervals:
  // keeping the pace is then the longest run of them that is not slow.
  function aim(i, all, yard) {
    const q = mem.disp || yard;
    const goal = q * Math.max(1, Math.floor(1.15 * yard / q));
    i++;
    while (i < last && share(i) * all > goal) i++;
    return i;
  }
  // A look down begins (to the bottom, where the frame times cannot say how far is needed). What its stops
  // have to beat: the pace this level usually keeps, if the last looks are within its unevenness (two slow
  // looks in a row are then no more than the slower of its looks: measured against them, any look would be
  // a gain); else frames have got slower, and it is the slow pace.
  function descend(to, blind) {
    mode = 1; from = home = level; dry = 0; blindLook = blind; relook = false;
    ref = best = usual && Math.min(lastT, prevT) <= usual + 3 * mem.noise ? usual : lastT;
    seen.fill(0); seen[level] = ref;
    mem.next = mem.clock + 20;
    move(to);
  }
  // The opening has shown the display's pace, if it was a fast one: slower than forty frames a second it may be
  // a slow display, or a page still busy loading, and what was known before stands. Another display: what was
  // proved is void, but the level stays where it is and is tried up from there (detail handed back on the word
  // of one opening may be frames lost for good).
  function tune(c) {
    if (c > 25) return;
    const before = mem.disp;
    mem.disp = c;
    if (before && !(c > before * 0.87 && c < before * 1.15)) forget();
  }

  return {
    get scale() { return scales[level]; },
    /** 0: settled; 1: on its way down; 2: trying the level above. */
    get looking() { return mode; },
    canvas(p, finest = 1) {
      if (p > 0 && (p !== px || finest !== fine)) {
        px = p; fine = finest;
        // (a tenth finer is not worth a change)
        top = fine > 1.1 ? 0 : FULL;
        scales[0] = top ? 1 : fine; scales[1] = Math.sqrt(scales[0]);
        if (other(mem.px, p)) forget();
        mode = 0; level = fit(mem.level, mem.px, p); deep = Math.max(level, fit(mem.deep, mem.px, p)); held = 0; wipe(700);
      }
      return scales[level];
    },
    frame(ms, plain = false, busy = false, free = false) {
      if (!(ms > 0)) return;
      got++;
      if (ms <= 1000) {
        // twelve frames are not shown in less than twelve of the display's intervals
        if (!cn) { win.fill(0); cplain = true; }
        win[0] += ms; cn++;
        if (ms > win[1]) { win[3] = win[2]; win[2] = win[1]; win[1] = ms; }
        else if (ms > win[2]) { win[3] = win[2]; win[2] = ms; }
        else if (ms > win[3]) win[3] = ms;
        if (!plain) { cplain = false; if (cal && !tuned) calReady = true; }
        if (cn === 12) {
          cn = 0;
          if (!fast || win[0] < fast * 12) fast = win[0] / 12;
          // the opening: the sigil's frames are the display's pace, but for the slowest of them (shaders are building)
          if (cplain && (!cal || win[0] - win[1] - win[2] - win[3] < cal * 9)) cal = (win[0] - win[1] - win[2] - win[3]) / 9;
        }
      }
      if (halted) return;
      if (stopped) { stopped = false; wipe(1000); }
      if (plain) return;
      if (ms > 1000) {
        // an interruption, not a frame time (unless they keep coming: then it is that slow)
        if (++long < 3) { wipe(500); return; }
        ms = 1000;
      } else long = 0;
      if (skip > 0) { skip -= ms; return; }
      if (busy) return;                              // (the look goes on afterwards with what it had)
      const b = ms < 100 ? ms | 0 : Math.min(NB - 1, 100 + ((ms - 100) / 20 | 0));
      cnt[b]++; sum[b] += ms; n++; span[0] += ms; if (free) spare++;
      if (n >= 12 && span[0] >= 2000) {
        // (frames the app chose not to draw in: it is the app that holds the pace back, not the GPU)
        T = pace(); W = span[0] / 1000; lax = spare * 3 >= n; ready = true; empty();
      }
    },
    step(sec, diving = false, hold = false, gap = 0, left = Infinity) {
      const now = mem.clock += sec;
      if (diving) wasDiving = true; else if (wasDiving) { wasDiving = false; landed = 0; okRun = 0; } else landed += sec;
      const fresh = got > 0;
      got = 0;
      // the app has not drawn for a while: an interruption (as in frame()), and a look that was finished
      // before it is not what the frames are now
      if (gap > 1 && ++long < 3) wipe(500);
      if (fresh) idle = 0; else if ((idle += sec) >= 2 && !stopped) { stopped = true; wipe(0); }
      if (hold !== halted) { halted = hold; wipe(700); }
      if (fresh) {
        if (calReady && !diving) { calReady = false; tuned = true; tune(Math.min(cal, fast)); }
        // the display is at least as fast as the frames it shows (and a pace that was taken for the
        // output's own, for want of knowing the display's, was not that)
        if (fast && !(cal && !tuned) && (mem.disp ? fast < mem.disp * 0.9 : fast <= 25)) {
          if (mem.own && mem.own <= mem.disp * 1.25) { mem.own = 0; mem.blind = mem.again = false; mem.futile = 0; mem.futWait = 120; }
          mem.disp = fast;
        }
      }
      if (halted || stopped) {
        // nothing to go by: a look that cannot be finished is given up, back to where it last stood
        if (mode && !diving) { mode = 0; level = home; held = 0; }
        return scales[level];
      }
      if (!fresh) return scales[level];
      const yard = Math.max(20, mem.disp, mem.own);

      if (ready && !(mode && diving)) {
        ready = false;
        const t = T, slow = !lax && t > (level < FULL ? Math.max(20, 1.15 * mem.disp, 1.15 * mem.own) : 1.25 * yard);
        // what this machine was found to manage is forgotten once it has done better for a minute
        if (lax) ; else if (mem.own && t < mem.own * 0.87) { if ((easy += W) >= 60) { mem.own = 0; mem.again = false; } } else easy = 0;

        if (mode === 1) {
          seen[level] = t;
          if (t < best) best = t;
          if (!mem.disp && !slow) mem.disp = t;
          const p = Math.max(20, mem.disp, mem.own);
          const sure = ref - 3 * mem.noise;           // shorter than this is shorter for sure
          if (lax || t <= 1.15 * p && t <= sure) {
            // it holds here (the levels it passed are tried again within the minute, unless they have failed of late)
            mode = 0; mem.blind = mem.again = false; deep = level; keep(); lastT = prevT = usual = t;
            for (let i = from; i < level; i++) leave(i, 20);
            if (blindLook) {
              // the look went straight to the bottom: one try back up, at the level the frame times say should still hold
              const to = aim(from, (ref - mem.disp / 2) / share(from), p);
              if (to < level) { mode = 2; home = level; base = t; move(to); }
            }
          } else if (level === last || t <= 1.15 * p || (t > 0.9 * ref || t > sure) && ++dry >= 2) {
            // (a stop that keeps the pace without being a gain ends the look too: the pace was kept before)
            mode = 0;
            if (best > 0.9 * ref || best > sure) {
              // nothing gained: it is not the pixels. Back, and this is the machine's pace for now
              // (or the display's, where nothing has said that it is any faster)
              if (!mem.disp) mem.disp = ref;
              else if (relook) {
                // its own best, looked at again and found as it was: the next such look is further off
                mem.own = ref; mem.again = true; mem.futile = now + mem.reWait; mem.reWait = Math.min(14400, mem.reWait * 2);
              } else {
                mem.own = ref; mem.blind = true;
                if (mem.futWait < 600) mem.again = true;
                mem.futile = now + mem.futWait; mem.futWait = mem.futWait < 600 ? 600 : Math.min(10800, mem.futWait * 3);
              }
              move(from);
            } else {
              // short of the pace at every level: its own best stands, at the highest level that gave it
              // (pixels are the cost here: the levels above are tried like any others)
              mem.own = best; mem.blind = false;
              let i = from;
              while (i < last && !(seen[i] > 0 && seen[i] <= best * 1.1)) i++;
              if (i !== level) move(i);
              deep = level; keep();
              for (i = from; i < level; i++) leave(i, 20);
              // a look that went straight to the bottom passed all the others by: one try back up, as above
              const to = blindLook ? aim(from, (ref - best / 2) / share(from), best) : level;
              // the display is known to be faster than this: what holds the machine back may pass (a load on
              // top of the pixels), and nothing would show it here, so it looks again an hour on, two, four
              // (its pace not known: once, two minutes on, and this is then taken for it)
              if (!relook) mem.reWait = 3600;
              else if (!mem.disp) mem.disp = best;
              if (to < last && best > 1.25 * Math.max(20, mem.disp)) {
                mem.again = true; mem.futile = now + (mem.disp ? mem.reWait : 120);
                if (mem.disp) mem.reWait = Math.min(14400, mem.reWait * 2);
              }
              if (to < level) { mode = 2; home = level; base = best; move(to); }
            }
          } else {
            // on down (a gain so far is kept, should the descent be cut short)
            if (t <= 0.9 * ref) { home = deep = level; keep(); }
            let all = Infinity;
            for (let i = from; i <= level; i++) if (seen[i] > 0 && seen[i] / share(i) < all) all = seen[i] / share(i);
            move(aim(level, all, p));
          }
        } else if (mode === 2) {
          mode = 0;
          const room = 3 * mem.noise, most = Math.max(base * 1.08, 17.5);
          if (level < FULL ? t <= most : lax || t <= 1.25 * yard + room && t <= most + room) {
            // not slower here than below: it stays, and the next level may have its turn
            // (a try that came up from the bottom in one go passed levels by that nothing has shown it to need)
            if (home > level + 1) deep = level;
            keep(); lastT = prevT = usual = t; mem.next = now + (level < FULL ? 8 : 20);
          } else {
            // (it is this level that is left alone: one between here and a level jumped to has its turn in the minute)
            leave(level, 600);
            mem.next = now + 20;
            move(home);
          }
        } else if (lax) {
          slowRun = 0; okRun = 0;       // nothing to go by, either way
        } else {
          // (a look far from the last is frames that changed, not unevenness: it counts for 15 % of the frame time at the most)
          if (lastT) mem.noise += (Math.min(Math.abs(t - lastT), 0.15 * lastT) - mem.noise) * 0.2;
          prevT = lastT; lastT = t;
          if (slow) { slowRun++; okRun = 0; }
          else {
            usual = usual ? usual + (t - usual) * 0.25 : t;
            slowRun = 0; okRun++;
            // it has held for as long as it would be left alone the next time (half an hour, or ten minutes where
            // it was only passed on the way down and held when tried): this is its level, and what drove it lower is gone
            if ((held += W) >= Math.min(1800, mem.wait[level] || 1800)) { mem.wait.fill(0, level); deep = level; }
          }
          keep();
        }
      }

      if (!mode && !diving) {
        // (a level is changed at the beginning of a world, or in one that is held; a try takes four seconds, a look
        // to the bottom and back twice that, and a dive that came in between would be drawn at what is being tried)
        const early = landed < 8 || landed > 60, look = early && left > 8;
        if (slowRun >= 2 && level < FULL) {
          leave(level, 600); usual = lastT = 0; move(FULL); keep();
        } else if (slowRun >= 2) {
          if (level === last) { mem.own = lastT; slowRun = 0; }     // nothing lower to try: this is its pace
          else if (now >= mem.futile && (!mem.blind || look)) {
            // back to the level it last needed, if it has climbed since; else as far as the frame times say
            const blind = deep <= level && (!mem.disp || mem.blind);
            mem.again = false;
            descend(deep > level ? deep : blind ? last : aim(level, (lastT - mem.disp / 2) / share(level), yard), blind);
          }
        } else if (okRun >= 2 && left > 4 && (early || level <= FULL)) {       // (a finer picture may come at any time in a world)
          // (not while frames come faster than the pace it goes by: that is about to be forgotten, and a look now would
          // compare good frames with good ones, and take the display's own pace for the best it can do)
          if (mem.again && !easy && now >= mem.futile && level < last && look) {
            // (pixels were found to be the cost: it is its own best that is looked at again)
            mem.again = false; mem.own = 0; descend(last, true); relook = !mem.blind;
          }
          else if (level > top && !(mem.blind && mem.own) && now >= mem.next && now >= mem.bar[level - 1]
            && (level > FULL || usual <= Math.max(17.5, 1.08 * mem.disp))) {
            mode = 2; home = level; base = usual; move(level - 1);
          }
        }
      }
      return scales[level];
    },
  };
}
