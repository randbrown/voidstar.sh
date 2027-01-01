// Shade — how large a pasted fragment is drawn.
//
// Nobody knows what a pasted fragment costs: the same paste box takes a
// two-line plasma and a hundred-step raymarcher. So the fragment is drawn
// into a target a fraction of the canvas's size and stretched over it, and the
// governor finds the fraction this machine can afford at the target frame rate.
//
// Pure (no GL, no DOM), allocation-free per frame. It is handed the browser's
// own frame intervals, and whether the stage was drawn in each:
//
//   · A frame that was drawn makes the next frame late if the GPU is short of
//     time. A frame that was NOT drawn says nothing about the fragment: the
//     viz is capped to 15 fps while an editor is open, and a performer may cap
//     it lower still. Only the intervals around a drawn frame are looked at,
//     so a cap is never mistaken for a slow GPU.
//   · One late frame is a stall (a compile, a collection, a tab switch). The
//     verdict is the MEDIAN of a second or so of frames.
//   · A page busy elsewhere is late too, and no resolution cures that. If a
//     step down buys nothing, it is taken back and the level is left alone
//     for a while.
//   · A step up is tried only where there is clearly room, and a step up that
//     had to be taken back is not tried again for a while (longer each time).

/** The fractions to choose from, each about three quarters of the pixels before it. */
export const LEVELS = [1, 0.85, 0.72, 0.6, 0.5, 0.42, 0.34, 0.25];
/** Where a fragment nobody has measured starts. */
export const START_LEVEL = 4;

/** What the `detail` setting stands for (auto: the governor's own level). */
export const DETAILS = ['auto', 'full', 'balanced', 'light', 'tiny'];
const PINNED = { full: 0, balanced: 2, light: 4, tiny: 7 };

const WINDOW = 48;

export function makeGovernor({ target = 30, level = START_LEVEL, now = 0 } = {}) {
  const budget = 1000 / target;
  const buf = new Float32Array(WINDOW);
  const sorted = new Float32Array(WINDOW);
  let n = 0, span = 0;
  let lvl = clampLevel(level);
  let pinned = -1;
  let clock = now;              // ms, advanced by the intervals it is handed
  let settleUntil = 0;          // no verdicts until then (targets were just rebuilt)
  let holdUntil = 0;            // no step UP until then
  let frozenUntil = 0;          // no step at all until then (resolution was not the trouble)
  let upFails = 0;
  let lastMove = 0;             // +1 up, −1 down, 0 none since the last verdict
  let before = 0;               // the median before that move
  let heavy = 0;                // drawn frames in a row that took longer than a stall should
  let prevDt = 0, prevDrew = false;
  let changed = false;

  function clampLevel(i) { return Math.max(0, Math.min(LEVELS.length - 1, i | 0)); }

  function clear(settle) {
    n = 0; span = 0;
    settleUntil = clock + settle;
  }

  function moveTo(i, dir) {
    i = clampLevel(i);
    if (i === lvl) return false;
    lastMove = dir;
    lvl = i;
    changed = true;
    clear(400);
    return true;
  }

  function median() {
    for (let i = 0; i < n; i++) sorted[i] = buf[i];
    const view = sorted.subarray(0, n);       // (a view, not a copy; made only at a verdict)
    view.sort();
    return view[n >> 1];
  }

  function judge() {
    const med = median();
    const was = lastMove, prior = before;
    lastMove = 0;
    before = med;
    n = 0; span = 0;
    if (clock < frozenUntil) return;

    if (was < 0 && med > budget * 1.06 && med > prior * 0.9) {
      // The step down bought nothing: something else is late. Give it back.
      moveTo(lvl - 1, 0);
      frozenUntil = clock + 20000;
      return;
    }
    if (med > budget * 1.06) {
      if (was > 0) {
        // The step up was one too many.
        upFails++;
        holdUntil = clock + Math.min(240000, 15000 * 2 ** upFails);
      }
      moveTo(lvl + (med > budget * 2 ? 2 : 1), -1);
      return;
    }
    if (was > 0) upFails = Math.max(0, upFails - 1);
    // Room to spare: the next level costs about a third more.
    if (lvl > 0 && clock >= holdUntil && med * 1.45 < budget) moveTo(lvl - 1, 1);
  }

  function sample(ms) {
    if (ms > 250) {
      // Three in a row are no stall: the fragment is far beyond this machine.
      if (++heavy >= 3 && pinned < 0) { heavy = 0; moveTo(LEVELS.length - 1, 0); holdUntil = clock + 30000; }
      return;
    }
    heavy = 0;
    if (clock < settleUntil) return;
    if (n < WINDOW) buf[n++] = ms;
    span += ms;
    if (n >= WINDOW || (n >= 8 && span >= 1200)) judge();
  }

  return {
    /**
     * One frame of the browser's. `dtMs`: since the frame before. `drew`: the
     * stage was drawn since then. `idle`: the page is hidden or the picture is
     * not being shown, so nothing is to be learnt. Returns true when the level
     * changed (the render target is to be made again).
     */
    frame(dtMs, drew, idle = false) {
      changed = false;
      if (!(dtMs > 0)) return false;
      clock += dtMs;
      if (idle || pinned >= 0) { prevDrew = false; prevDt = dtMs; n = 0; span = 0; return false; }
      // The draw's cost lands in this interval or the next, by the order the
      // page's frame callbacks ran in: the longer of the two is its frame.
      if (prevDrew) sample(Math.max(prevDt, dtMs));
      prevDrew = !!drew;
      prevDt = dtMs;
      return changed;
    },
    /** Hold a level the performer chose (`detail` other than auto), or let go of it (null / 'auto'). */
    pin(detail) {
      const i = Object.prototype.hasOwnProperty.call(PINNED, detail) ? PINNED[detail] : -1;
      if (i === pinned) return false;
      pinned = i;
      n = 0; span = 0; lastMove = 0;
      return true;
    },
    /** Start over for another fragment, at the level it is known to hold (or the cautious one). */
    reset(level = START_LEVEL) {
      lvl = clampLevel(level);
      upFails = 0; lastMove = 0; before = 0; heavy = 0;
      holdUntil = 0; frozenUntil = 0;
      clear(600);
    },
    /** The governor's own level (what to remember for a fragment). */
    get level() { return lvl; },
    /** The fraction to draw at now. */
    get scale() { return LEVELS[pinned >= 0 ? pinned : lvl]; },
    get pinned() { return pinned >= 0; },
  };
}
