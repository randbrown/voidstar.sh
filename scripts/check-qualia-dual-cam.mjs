// Smoke tests for the dual-camera geometry (src/lib/qualia/dual-cam-layout.js):
//   node scripts/check-qualia-dual-cam.mjs
//
// The pure half of dual camera: where each camera's panel sits in the
// composite frame, how its feed is fitted and framed (pan / zoom) inside that
// panel, and where a raw-feed landmark lands. One fit drives both the drawn
// picture and the pose landmarks, so these checks are also what keeps
// skeletons on the bodies when a panel is reframed.

import {
  OUT_W, OUT_H, BLEND_MODES, BLEND_OPS, PIP_MARGIN,
  SPLIT_MIN, SPLIT_MAX, PIP_SIZE_MIN, PIP_SIZE_MAX, ZOOM_MAX, ZOOM_MIN_BLEND, ZOOM_MIN_FIT, fitZoom,
  cleanSplit, cleanPipSize, cleanMix, cleanBlendMode, cleanFrame,
  layoutRects, makeFit, fitFeed, mapPoint, unmapPoint, visibleCrop,
} from '../src/lib/qualia/dual-cam-layout.js';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(title) { console.log(`\n${title}`); }
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const rectEq = (r, x, y, w, h) => near(r.x, x) && near(r.y, y) && near(r.w, w) && near(r.h, h);

// Where the drawn feed's edges land in composite px (axis-aligned rotations).
function drawnBox(f) {
  const side = Math.abs(Math.sin(f.th)) > 0.5;
  const w = (side ? f.vh : f.vw) * f.s, h = (side ? f.vw : f.vh) * f.s;
  return { l: f.cx - w / 2, r: f.cx + w / 2, t: f.cy - h / 2, b: f.cy + h / 2 };
}
const panelBox = (r) => ({ l: r.x * OUT_W, r: (r.x + r.w) * OUT_W, t: r.y * OUT_H, b: (r.y + r.h) * OUT_H });
const covers = (d, p, e = 1e-6) => d.l <= p.l + e && d.r >= p.r - e && d.t <= p.t + e && d.b >= p.b - e;
const CENTRED = { x: 0, y: 0, zoom: 1 };

section('untouched settings are the layout it always was');
{
  let [a, b] = layoutRects('side', false, 'br');
  check('side by side: two halves', rectEq(a, 0, 0, 0.5, 1) && rectEq(b, 0.5, 0, 0.5, 1));
  [a, b] = layoutRects('side', true, 'br');
  check('side by side, swapped: the cameras trade places', rectEq(a, 0.5, 0, 0.5, 1) && rectEq(b, 0, 0, 0.5, 1));
  [a, b] = layoutRects('stack', false, 'br');
  check('stacked: two halves', rectEq(a, 0, 0, 1, 0.5) && rectEq(b, 0, 0.5, 1, 0.5));
  [a, b] = layoutRects('blend', false, 'br');
  check('blend: both fill the frame', rectEq(a, 0, 0, 1, 1) && rectEq(b, 0, 0, 1, 1));
  [a, b] = layoutRects('pip', false, 'br');
  const my = PIP_MARGIN * (OUT_W / OUT_H);
  check('pip: camera 2 is a 32 % inset, bottom right', rectEq(a, 0, 0, 1, 1) && rectEq(b, 1 - 0.32 - PIP_MARGIN, 1 - 0.32 - my, 0.32, 0.32));
  [a, b] = layoutRects('pip', true, 'br');
  check('pip, swapped: camera 1 is the inset', rectEq(b, 0, 0, 1, 1) && near(a.w, 0.32));
  {
    // Preview rotated a quarter turn clockwise: the composite's top-right
    // corner shows at the bottom right, so "top right" must use top-left.
    const tr90 = layoutRects('pip', false, 'tr', { rotation: 90 })[1];
    check('pip: a rotated preview keeps the inset in the corner asked for (90°)', tr90.x === PIP_MARGIN && tr90.y === my, JSON.stringify(tr90));
    const tr270 = layoutRects('pip', false, 'tr', { rotation: 270 })[1];
    check('pip: … and at 270°', tr270.x > 0.5 && tr270.y > 0.5, JSON.stringify(tr270));
    const tr180 = layoutRects('pip', false, 'tr', { rotation: 180 })[1];
    check('pip: … and at 180°', tr180.x === PIP_MARGIN && tr180.y > 0.5, JSON.stringify(tr180));
  }
  check('pip: the corner is as seen on screen (mirror flips the side)',
    layoutRects('pip', false, 'br', { mirror: true })[1].x === PIP_MARGIN && layoutRects('pip', false, 'tl', { mirror: true })[1].y === my);

  // A 16:9 camera into a half-width panel: centred cover-fit, as before.
  const f = fitFeed(makeFit(), OUT_W, OUT_H, { x: 0, y: 0, w: 0.5, h: 1 }, 0, CENTRED, 'side');
  check('unframed feed: centred cover-fit', near(f.s, 1) && near(f.cx, OUT_W / 4) && near(f.cy, OUT_H / 2));
  const fn = fitFeed(makeFit(), OUT_W, OUT_H, { x: 0, y: 0, w: 0.5, h: 1 }, 0, null, 'side');
  check('no frame given is the same as centred', near(fn.s, f.s) && near(fn.cx, f.cx) && near(fn.cy, f.cy));
}

section('the seam — camera 1\'s share of the frame');
{
  let [a, b] = layoutRects('side', false, 'br', { split: 0.3 });
  check('side by side 30 / 70', rectEq(a, 0, 0, 0.3, 1) && rectEq(b, 0.3, 0, 0.7, 1));
  [a, b] = layoutRects('side', true, 'br', { split: 0.3 });
  check('swapped: camera 1 keeps its 30 %, on the other side', rectEq(a, 0.7, 0, 0.3, 1) && rectEq(b, 0, 0, 0.7, 1));
  [a, b] = layoutRects('stack', false, 'br', { split: 0.65 });
  check('stacked 65 / 35', rectEq(a, 0, 0, 1, 0.65) && rectEq(b, 0, 0.65, 1, 0.35));
  [a, b] = layoutRects('stack', true, 'br', { split: 0.65 });
  check('stacked, swapped: camera 1 keeps its 65 %, at the bottom', rectEq(a, 0, 0.35, 1, 0.65) && rectEq(b, 0, 0, 1, 0.35));
  let tiled = true;
  for (const layout of ['side', 'stack']) for (const swap of [false, true]) for (const split of [SPLIT_MIN, 0.37, 0.5, SPLIT_MAX]) {
    const [p, q] = layoutRects(layout, swap, 'br', { split });
    const area = p.w * p.h + q.w * q.h;
    const first = layout === 'side' ? (p.x < q.x ? p : q) : (p.y < q.y ? p : q);
    const second = first === p ? q : p;
    const meets = layout === 'side' ? near(first.x + first.w, second.x) : near(first.y + first.h, second.y);
    if (!near(area, 1) || !meets || first.x !== 0 || first.y !== 0) tiled = false;
  }
  check('the two panels always tile the frame exactly', tiled);
  check('the seam stops short of squeezing a camera out', cleanSplit(0) === SPLIT_MIN && cleanSplit(1) === SPLIT_MAX && cleanSplit(5) === SPLIT_MAX);
  check('junk split falls back to halves', cleanSplit('x') === 0.5 && cleanSplit(undefined) === 0.5 && cleanSplit(NaN) === 0.5 && cleanSplit('') === 0.5);
  check('the split leaves pip and blend alone',
    rectEq(layoutRects('blend', false, 'br', { split: 0.3 })[1], 0, 0, 1, 1) && rectEq(layoutRects('pip', false, 'br', { split: 0.3 })[0], 0, 0, 1, 1));
}

section('picture-in-picture — the inset\'s size');
{
  const my = PIP_MARGIN * (OUT_W / OUT_H);
  let ok = true;
  for (const size of [PIP_SIZE_MIN, 0.25, 0.45, PIP_SIZE_MAX]) for (const corner of ['br', 'bl', 'tr', 'tl']) for (const mirror of [false, true]) {
    const b = layoutRects('pip', false, corner, { pipSize: size, mirror })[1];
    if (!near(b.w, size) || !near(b.h, size)) ok = false;                         // same aspect as the frame
    if (b.x < PIP_MARGIN - 1e-9 || b.x + b.w > 1 - PIP_MARGIN + 1e-9) ok = false;   // keeps its margin
    if (b.y < my - 1e-9 || b.y + b.h > 1 - my + 1e-9) ok = false;
  }
  check('any size, any corner: frame-shaped and inside the margins', ok);
  check('size is clamped', cleanPipSize(0) === PIP_SIZE_MIN && cleanPipSize(2) === PIP_SIZE_MAX && cleanPipSize('nope') === 0.32);
}

section('framing — slide and zoom a camera inside its panel');
{
  // A 16:9 camera in the left half: the panel shows the middle half of its width.
  const r = { x: 0, y: 0, w: 0.5, h: 1 };
  const fit = (frame, rot = 0, rect = r, layout = 'side', vw = 1280, vh = 720) => fitFeed(makeFit(), vw, vh, rect, rot, frame, layout);
  const c = fit(CENTRED);
  check('centred: the camera\'s middle is the panel\'s middle', near(mapPoint(c, 0.5, 0.5)[0], 0.25) && near(mapPoint(c, 0.5, 0.5)[1], 0.5));
  check('…and its left and right quarters are cropped away', mapPoint(c, 0.25, 0.5)[0] <= 1e-9 && mapPoint(c, 0.75, 0.5)[0] >= 0.5 - 1e-9);

  // The performer stands at 30 % across the camera — out of the centred crop's
  // middle. Slide the picture right until they are in the middle of the panel.
  const right = fit({ x: 1, y: 0, zoom: 1 });
  check('x = +1 slides the picture fully right: the camera\'s left edge meets the panel\'s left edge',
    near(mapPoint(right, 0, 0.5)[0], 0) && near(drawnBox(right).l, 0));
  const left = fit({ x: -1, y: 0, zoom: 1 });
  check('x = −1 slides it fully left: the camera\'s right edge meets the panel\'s right edge', near(mapPoint(left, 1, 0.5)[0], 0.5));
  const framed = fit({ x: 0.4, y: 0, zoom: 1 });
  check('x = 0.4 centres a performer standing 40 % across the camera', near(mapPoint(framed, 0.4, 0.5)[0], 0.25, 1e-9), `${mapPoint(framed, 0.4, 0.5)[0]}`);
  check('with no vertical overhang, y has nothing to slide', near(fit({ x: 0, y: 1, zoom: 1 }).cy, c.cy));

  const zoomed = fit({ x: 0, y: 0, zoom: 2 });
  check('zoom 2 doubles the picture about the panel\'s centre', near(zoomed.s, c.s * 2) && near(zoomed.cx, c.cx) && near(zoomed.cy, c.cy));
  const zy = fit({ x: 0, y: -1, zoom: 2 });
  check('zoomed in, y = −1 slides up: the camera\'s bottom edge meets the panel\'s bottom edge', near(mapPoint(zy, 0.5, 1)[1], 1));

  // Stacked: a 16:9 camera in a full-width, half-height strip overhangs vertically.
  const strip = { x: 0, y: 0.5, w: 1, h: 0.5 };
  const down = fit({ x: 0, y: 1, zoom: 1 }, 0, strip, 'stack');
  check('stacked: y = +1 slides down: the camera\'s top edge meets the strip\'s top edge', near(mapPoint(down, 0.5, 0)[1], 0.5));

  // At zoom ≥ 1, however it is framed, a split / pip panel is always filled — never a black bar.
  let filled = true, worst = '';
  const rectsToTry = [r, strip, { x: 0.7, y: 0, w: 0.3, h: 1 }, { x: 0.65, y: 0.63, w: 0.32, h: 0.32 }, { x: 0, y: 0, w: 1, h: 0.2 }];
  for (const rect of rectsToTry) for (const rot of [0, 90, 180, 270]) for (const [vw, vh] of [[1280, 720], [640, 480], [720, 1280]])
    for (const zoom of [1, 1.7, ZOOM_MAX]) for (const x of [-1, -0.3, 0, 1]) for (const y of [-1, 0, 0.6, 1]) {
      const f = fit({ x, y, zoom }, rot, rect, 'side', vw, vh);
      if (!covers(drawnBox(f), panelBox(rect))) { filled = false; worst = JSON.stringify({ rect, rot, vw, vh, zoom, x, y }); }
    }
  check('split / pip: at zoom ≥ 1 every framing, rotation and camera shape still fills its panel', filled, worst);

  // Zoomed out: a feed may shrink only until it fits whole, and never leaves its panel.
  let inside = true, worstIn = '';
  for (const rect of rectsToTry) for (const rot of [0, 90, 180, 270]) for (const [vw, vh] of [[1280, 720], [640, 480], [720, 1280]])
    for (const zoom of [ZOOM_MIN_FIT, 0.5, 0.8]) for (const x of [-1, -0.3, 0, 1]) for (const y of [-1, 0, 0.6, 1]) {
      const f = fit({ x, y, zoom }, rot, rect, 'side', vw, vh);
      const d = drawnBox(f), p = panelBox(rect), e = 1e-6;
      // Either it still overhangs on an axis (then it covers that axis) or it sits within it.
      const okX = (d.l <= p.l + e && d.r >= p.r - e) || (d.l >= p.l - e && d.r <= p.r + e);
      const okY = (d.t <= p.t + e && d.b >= p.b - e) || (d.t >= p.t - e && d.b <= p.b + e);
      if (!okX || !okY) { inside = false; worstIn = JSON.stringify({ rect, rot, vw, vh, zoom, x, y }); }
    }
  check('split / pip: zoomed out, a feed never pokes out of its panel on an axis it doesn\'t cover', inside, worstIn);
  check('split / pip: a matching shape can\'t zoom below 1 (only bars to gain)',
    near(fit({ x: 0, y: 0, zoom: 0.5 }, 0, { x: 0, y: 0, w: 1, h: 1 }, 'pip').s, fit(CENTRED, 0, { x: 0, y: 0, w: 1, h: 1 }, 'pip').s));
  {
    // The case from the rig: a camera turned 90° filling a landscape pip frame.
    const full = { x: 0, y: 0, w: 1, h: 1 };
    const zf = fitZoom(1280, 720, full, 90);
    check('a 90° camera in a landscape frame can zoom out to ~0.32 (9:16 inside 16:9)', near(zf, (9 / 16) / (16 / 9), 1e-6), String(zf));
    const f = fit({ x: 0, y: 0, zoom: 0.1 }, 90, full, 'pip');
    const d = drawnBox(f);
    check('…and there the whole picture fits, top to bottom', near(d.t, 0, 1e-6) && near(d.b, OUT_H, 1e-6) && d.l > 0 && d.r < OUT_W, JSON.stringify(d));
    const slid = drawnBox(fit({ x: -1, y: 0, zoom: zf }, 90, full, 'pip'));
    check('…and slides within its bars: x = −1 puts it against the left edge', near(slid.l, 0, 1e-6), JSON.stringify(slid));
  }

  // Rotated camera: the framing slides the picture as drawn, landmarks follow.
  const rot90 = fit({ x: 1, y: 1, zoom: 1.5 }, 90);
  const box = drawnBox(rot90);
  const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => mapPoint(rot90, x, y));
  const xs = corners.map((p) => p[0] * OUT_W), ys = corners.map((p) => p[1] * OUT_H);
  check('a rotated camera\'s landmarks land on its drawn picture',
    near(Math.min(...xs), box.l, 1e-6) && near(Math.max(...xs), box.r, 1e-6) && near(Math.min(...ys), box.t, 1e-6) && near(Math.max(...ys), box.b, 1e-6));
  check('…slid fully right and down: its top-left corner sits in the panel\'s top-left', near(box.l, 0, 1e-6) && near(box.t, 0, 1e-6));

  // Landmarks ride the picture: the same raw point moves exactly as far as the picture does.
  const p0 = mapPoint(c, 0.6, 0.4), p1 = mapPoint(framed, 0.6, 0.4);
  check('a landmark moves exactly as far as the picture is slid', near((p1[0] - p0[0]) * OUT_W, framed.cx - c.cx) && near(p1[1], p0[1]));
}

section('blend — room to place two performers');
{
  const full = { x: 0, y: 0, w: 1, h: 1 };
  // A feed the composite's own size, so scale 1 means "fills it exactly".
  const fit = (frame) => fitFeed(makeFit(), OUT_W, OUT_H, full, 0, frame, 'blend');
  const c = fit(CENTRED);
  check('centred blend feed fills the frame', near(c.s, 1) && near(c.cx, OUT_W / 2) && near(c.cy, OUT_H / 2));
  check('x = +1 slides it half the frame right (in a split it would have no travel)', near(fit({ x: 1, y: 0, zoom: 1 }).cx, OUT_W));
  check('y = −1 slides it half the frame up', near(fit({ x: 0, y: -1, zoom: 1 }).cy, 0));
  const small = fit({ x: -1, y: 0, zoom: 0.5 });
  check('blend may shrink a feed to half size', near(small.s, 0.5));
  check('…and a half-size feed slid to x = −1 sits centred on the left edge', near(small.cx, 0));
  check('zoomed in, the travel grows by the overhang', near(fit({ x: 1, y: 0, zoom: 2 }).cx, OUT_W * 1.5));
  check('every blend mode names a canvas composite op', BLEND_MODES.length >= 5 && BLEND_MODES.every((m) => typeof BLEND_OPS[m] === 'string'));
  check('unknown blend mode falls back to screen; mix is clamped to 0–1',
    cleanBlendMode('nope') === 'screen' && cleanBlendMode('add') === 'add' && cleanMix(2) === 1 && cleanMix(-1) === 0 && cleanMix('x') === 1 && cleanMix(0.4) === 0.4);
}

section('junk never reaches the compositor');
{
  const f0 = cleanFrame();
  check('no frame = centred, zoom 1', f0.x === 0 && f0.y === 0 && f0.zoom === 1);
  const j = cleanFrame({ x: 9, y: 'abc', zoom: -3 }, { x: 0.1, y: 0.2, zoom: 2 });
  check('out-of-range clamps, non-numbers keep the old value', j.x === 1 && j.y === 0.2 && j.zoom === ZOOM_MIN_FIT);
  const p = cleanFrame({ zoom: 3 }, { x: -0.5, y: 0.25, zoom: 1 });
  check('a partial change keeps the rest', p.x === -0.5 && p.y === 0.25 && p.zoom === 3);
  check('zoom tops out', cleanFrame({ zoom: 99 }).zoom === ZOOM_MAX);
  let finite = true;
  for (const frame of [null, undefined, cleanFrame('junk'), cleanFrame({ x: NaN, y: Infinity, zoom: NaN })])
    for (const [vw, vh] of [[0, 0], [undefined, undefined], [1280, 720]]) {
      const f = fitFeed(makeFit(), vw, vh, { x: 0, y: 0, w: 0.5, h: 1 }, 0, frame, 'side');
      const m = mapPoint(f, 0.3, 0.7);
      if (![f.s, f.cx, f.cy, m[0], m[1]].every(Number.isFinite)) finite = false;
    }
  check('no camera size yet / junk frames: every number stays finite', finite);
  const out = makeFit();
  check('fitFeed writes into the record it is given (no per-frame garbage)', fitFeed(out, 1280, 720, { x: 0, y: 0, w: 1, h: 1 }, 0, CENTRED, 'blend') === out);
}

section('detect crop — body tracking sees only what the panel shows');
{
  const full = { x: 0, y: 0, w: 1, h: 1 };
  const half = { x: 0, y: 0, w: 0.5, h: 1 };
  let ok = true;
  for (const rot of [0, 90, 180, 270]) for (const fr of [CENTRED, { x: 0.6, y: -0.3, zoom: 1.7 }]) {
    const f = fitFeed(makeFit(), 1920, 1080, half, rot, fr, 'side');
    for (const [x, y] of [[0.2, 0.3], [0.7, 0.9], [0.5, 0.5]]) {
      const [X, Y] = mapPoint(f, x, y); const [u, v] = unmapPoint(f, X, Y);
      if (!near(u, x, 1e-9) || !near(v, y, 1e-9)) ok = false;
    }
  }
  check('unmapPoint undoes mapPoint at every rotation and framing', ok);
  check('a feed shown whole needs no crop', visibleCrop(fitFeed(makeFit(), 1920, 1080, full, 0, CENTRED, 'side'), full) === null);
  const c = visibleCrop(fitFeed(makeFit(), 1920, 1080, half, 0, CENTRED, 'side'), half, 0);
  check('a 16:9 feed in a half-width panel crops to its middle half', c && near(c.x, 0.25, 1e-6) && near(c.w, 0.5, 1e-6) && near(c.y, 0, 1e-6) && near(c.h, 1, 1e-6), JSON.stringify(c));
  // Camera turned 270° filling a 16:9 panel: the panel shows a band across the raw picture's width.
  const r = visibleCrop(fitFeed(makeFit(), 1920, 1080, full, 270, { x: 0, y: 0.42, zoom: 1 }, 'pip'), full, 0);
  check('a 270° camera filling the main panel crops to a band of the raw picture', r && r.h > 0.99 && r.w < 0.4, JSON.stringify(r));
  check('the margin grows the crop but stays inside the picture', (() => { const m = visibleCrop(fitFeed(makeFit(), 1920, 1080, half, 0, CENTRED, 'side'), half); return m.x < 0.25 && m.x >= 0 && m.x + m.w <= 1; })());
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall dual-cam checks passed');
process.exit(failed ? 1 : 0);
