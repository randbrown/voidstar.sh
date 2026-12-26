// Entanglement — participant client (runs on the audience member's phone).
//
// Loads NONE of the viz engine. It connects to the host's room, renders the
// controls the host's manifest advertises, and ships small messages:
//   • pose : the 8 derived feature floats, computed locally on the phone from
//            the participant's chosen input (heavy ML stays on the phone),
//            throttled, latest-wins:
//              face + hands (default) — BlazeFace + HandLandmarker, no body model
//              motion — tilt + shake from the phone's sensors, no camera
//              full body — the SAME pose pipeline the host uses (propped phone)
//   • param: { id, value } from whitelisted sliders (debounced).
//   • vote : { fxId } for the visual the participant wants.
//
// Everything is best-effort and defensive: a dropped host, a denied camera, or
// a malformed manifest must never hard-crash the page.

// Owned signaling via the Cloudflare Durable Object star relay (drop-in for the
// Nostr/WebRTC ./entangle-transport.js — same interface).
import { createTransport } from './entangle-transport-cf.js';
import { T, APP_ID, readRoomFromHash } from './entangle-protocol.js';
import { poseFeatures, upperBodyConfidence, faceHandFeatures, palmCenter, packFeatures, orientSkeleton, orientMatrix, createEnergyMeter } from './pose-features.js';
import { packFigure, unpackFigure, drawFigure } from './entangle-figure.js';
import { motionSupported, requestMotionPermission, createMotionInput, motionFeatures } from './entangle-motion.js';

const POSE_INTERVAL_MS = 66;     // ~15Hz upstream
const PARAM_DEBOUNCE_MS = 40;
const OWN_CHANGE_MS = 1200;      // a participant's change stands this long: there, and back again
const TOUCH_MS = 8000;           // a finger on a slider, a menu held open: at most this long
const PREFS_KEY = 'voidstar.entangle.cam';
const CAM_H_MIN = 20, CAM_H_MAX = 70;   // preview height, vh

// Selfie tuning. Audience phones are held at arm's length in the front camera,
// usually in a dark room — the opposite of the performer's framed, lit stage
// camera — so the phone runs its own pose defaults. Chosen by measurement, not
// guesswork (see docs/entanglement.md → "Participant (selfie) tuning"):
const SELFIE = {
  faceAnchor: true,     // BlazeFace gates the body + keeps the head tracked (the big win)
  model: 'full',        // more correct joints than lite on dim close-ups
  numPoses: 1,          // the phone's owner; no background people / ghost picks
  pad: 0.1,             // a small letterbox helps a face-filled frame; more hurts in the dark
  fps: 15,
  smoothing: 0.6,
  lingerMs: 1200,       // ride out short dropouts in the dark
  width: 1280,          // plenty for a 256² model; cheaper capture
  frameRate: 24,        // lets auto-exposure use longer shutters in low light
};
// The software low-light boost is deliberately OFF here: on dark selfies it
// cost accuracy (a linear lift amplifies sensor noise and clips highlights
// without adding information). Thresholds stay at pose.js's 0.05 — raising
// them lost real tracks without removing the garbage; the face anchor does that.
// If `full` can't keep up on this phone, step down to `lite` once.
const SLOW_INFER_MS = 140, SLOW_CHECK_MS = 4000;

// Participant inputs. A front-camera selfie almost never shows a body, so the
// default is face + hands: the face is the reliable anchor (BlazeFace, a few
// ms) and a raised hand is what a phone-holder can actually wave around. The
// body model isn't even fetched. `motion` needs no camera at all (dark rooms,
// slow phones); `body` is the old full pipeline for a phone propped up at a
// distance. All three ship the same 8 floats — the host can't tell them apart.
const INPUTS = [
  { id: 'face',   label: 'face + hands', title: 'Your face steers, raise a hand to reach, wave, spread' },
  { id: 'motion', label: 'tilt + shake', title: 'No camera: tilt the phone to steer, shake it to excite' },
  { id: 'body',   label: 'full body', title: 'Prop the phone up a few steps away so your body is in view' },
];
const FACEHANDS = { fps: 15, smoothing: 0.5, lingerMs: 1200, width: 1280, frameRate: 24 };
const HAND_ALPHA = 0.55;     // palm EMA per detection (pose.js smooths body joints only)
const HAND_LINGER_MS = 450;  // keep a hand through a dropped detection or two

export async function initEntangleClient(root) {
  const roomId = readRoomFromHash();

  // Participant camera prefs — parity with the performer's own camera. The PHONE
  // owns size + orientation (mirror/flip/rotate); the skeleton is shipped already
  // oriented so the host draws exactly what the participant sees, no guessing.
  // Default flipH mirrors (selfie-natural); camH keeps the preview from eating
  // the whole viewport (the bug: a portrait camera at width:100% was huge).
  const prefs = (() => {
    const d = { flipH: true, flipV: false, rot: 0, camH: 38, input: 'face' };
    try {
      const o = JSON.parse(localStorage.getItem(PREFS_KEY));
      if (o && typeof o === 'object') {
        d.flipH = !!o.flipH; d.flipV = !!o.flipV;
        d.rot = (((o.rot | 0) % 360) + 360) % 360;
        if (Number.isFinite(o.camH)) d.camH = Math.min(CAM_H_MAX, Math.max(CAM_H_MIN, o.camH));
        if (INPUTS.some(i => i.id === o.input)) d.input = o.input;
      }
    } catch {}
    return d;
  })();
  const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {} };
  const statusEl = root.querySelector('[data-status]');
  const controlsEl = root.querySelector('[data-controls]');
  const setStatus = (msg, kind = '') => { if (statusEl) { statusEl.textContent = msg; statusEl.dataset.kind = kind; } };

  if (!roomId) { setStatus('No room in this link — ask the performer for a fresh QR.', 'err'); return; }

  setStatus('Entangling…');
  let transport;
  try {
    transport = await createTransport({ appId: APP_ID, room: roomId, role: 'participant' });
  } catch (err) {
    console.error('[entangle] transport failed', err);
    setStatus('Could not connect. Check your network and reload.', 'err');
    return;
  }

  let manifest = { activeFx: null, fxList: [], modes: { pose: false, param: false, vote: false, phase: false }, crowdReacts: false, params: [] };
  let myVote = null;
  // Live-synced controls, keyed by param id → { p, input, held, own, next, timer }.
  // Lets host / auto-phase value updates (T.VALUES) move the sliders without
  // clobbering a control the participant has in hand (see settle()).
  const paramInputs = new Map();
  let phaseProgEl = null;

  // Connection feedback. Trystero's joinRoom resolves immediately — that is NOT
  // a connection. Stay in a "looking" state until the performer's peer actually
  // appears (onPeer), and fail loudly if it never does, so a relay outage shows
  // an actionable message instead of hanging forever on "waiting".
  let peerSeen = false;
  const connectTimer = setTimeout(() => {
    if (!peerSeen) setStatus("Couldn't reach the performer — make sure the field is still open, then reload this page.", 'err');
  }, 20000);

  // Announce ourselves; re-announce whenever a (new) host appears.
  const hello = () => transport.send(T.HELLO, { name: '' });
  transport.onPeer(() => {
    if (!peerSeen) { peerSeen = true; clearTimeout(connectTimer); setStatus('Entangled ⊛ — waiting for the performer.', 'ok'); }
    hello();
  });
  hello();

  transport.on(T.MANIFEST, (m) => { if (m && typeof m === 'object') { manifest = m; renderControls(); } });
  transport.on(T.KICK, () => { teardown(); setStatus('The performance has ended. Thanks for entangling. ⊛', 'end'); });

  // Live value-sync — the host, auto-phase or the quale itself moved a param;
  // reflect it on our control.
  transport.on(T.VALUES, (delta) => {
    if (!delta || typeof delta !== 'object') return;
    for (const id in delta) {
      const ctl = paramInputs.get(id);
      if (!ctl) continue;
      ctl.p.value = ctl.next = delta[id];        // p: a re-render starts from here
      settle(ctl);
    }
  });

  // Show the stage's newest value once the participant has let go of the control
  // and their own change had time to get there and back. Until then it waits; it
  // is never dropped: the stage sends a value once, so the control would stay on
  // one the stage no longer has, and a tap on a switch would do the opposite.
  function settle(ctl) {
    clearTimeout(ctl.timer);
    if (ctl.next === undefined) return;
    const wait = Math.max(ctl.held, ctl.own) - performance.now();
    if (wait > 0) { ctl.timer = setTimeout(settle, wait, ctl); return; }
    if (ctl.p.type === 'toggle') ctl.input.checked = !!ctl.next;
    else ctl.input.value = ctl.next;
    ctl.next = undefined;
  }
  // A finger leaves a slider wherever on the page it is lifted. A menu stays open
  // after that; it was never opened if the touch turned out to be a scroll.
  // Settled only after this event: Firefox ends a drag by putting the slider
  // where the finger was once more, and sends that if it is not there any longer.
  const letGo = (e) => {
    for (const ctl of paramInputs.values()) {
      if (ctl.held && (ctl.p.type === 'range' || e.type === 'pointercancel')) { ctl.held = 0; setTimeout(settle, 0, ctl); }
    }
  };
  window.addEventListener('pointerup', letGo, true);
  window.addEventListener('pointercancel', letGo, true);

  // Crowd phase-shift progress (host → all).
  transport.on(T.PHASEPROG, (p) => {
    if (!phaseProgEl || !p) return;
    phaseProgEl.textContent = p.fired
      ? '⟳ the phase shifted!'
      : `${p.have} / ${p.need} pushing…`;
  });

  window.addEventListener('pagehide', () => { try { transport.send(T.BYE, 1); } catch {} });

  // ── Input: camera (face + hands / body) or motion ─────────────────────────
  let pose = null, video = null, poseRAF = 0, lastSent = 0, poseOn = false;
  let motion = null;            // createMotionInput() while the motion input runs
  let runningInput = null;      // which INPUTS id is live (prefs.input may change under it)
  // Preview surfaces, (re)bound by renderControls. The hidden <video> decodes
  // the camera; camCanvas is the single visible surface — it composites the
  // camera image AND the pose overlay through the SAME orientation transform,
  // so what the participant sees is exactly what the performer receives.
  let camWrap = null, camCanvas = null, camCtx = null, trackEl = null;

  // Palm tracker for face + hands: pose.js hands are raw per detection, so
  // smooth each side and linger briefly (a dropped detection mustn't snap a
  // hand off the big screen). Sides by image x: the front camera isn't
  // mirrored, so the subject's LEFT hand is on the image's right.
  const handTrack = { t: -1, l: null, r: null, lAt: 0, rAt: 0, lLms: null, rLms: null };
  const emaPt = (prev, p) => prev ? { x: prev.x + (p.x - prev.x) * HAND_ALPHA, y: prev.y + (p.y - prev.y) * HAND_ALPHA } : { x: p.x, y: p.y };
  const emaLms = (prev, lms) => lms.map((p, i) => emaPt(prev?.[i], p));
  function updateHands(face, now) {
    const fr = pose?.frame?.hands;
    if (fr && fr.t !== handTrack.t) {
      handTrack.t = fr.t;
      const found = (fr.landmarks || []).map(lms => ({ lms, c: palmCenter(lms) })).filter(h => h.c).sort((a, b) => a.c.x - b.c.x);
      let L = null, R = null;
      if (found.length >= 2) { R = found[0]; L = found[found.length - 1]; }
      else if (found.length === 1) {
        const cx = face ? face.x + face.w / 2 : 0.5;
        if (found[0].c.x >= cx) L = found[0]; else R = found[0];
      }
      if (L) { handTrack.l = emaPt(handTrack.l, L.c); handTrack.lLms = emaLms(handTrack.lLms, L.lms); handTrack.lAt = now; }
      if (R) { handTrack.r = emaPt(handTrack.r, R.c); handTrack.rLms = emaLms(handTrack.rLms, R.lms); handTrack.rAt = now; }
    }
    if (handTrack.l && now - handTrack.lAt > HAND_LINGER_MS) handTrack.l = handTrack.lLms = null;
    if (handTrack.r && now - handTrack.rAt > HAND_LINGER_MS) handTrack.r = handTrack.rLms = null;
    return [handTrack.l, handTrack.r];
  }
  function resetHands() { handTrack.t = -1; handTrack.l = handTrack.r = handTrack.lLms = handTrack.rLms = null; energy.reset(); }
  // Phone-side movement → the optional 9th pose float (crowd.energy).
  const energy = createEnergyMeter();

  // Called straight from the tap: the motion permission prompt (iOS) must be
  // requested inside the gesture, before any await.
  function startPose() {
    if (poseOn) return;
    const input = prefs.input;
    if (input === 'motion') return startMotion();
    return startCamera(input);
  }

  async function startMotion() {
    poseOn = true; runningInput = 'motion';
    const perm = requestMotionPermission();          // first thing in the gesture
    if (!motionSupported()) {
      poseOn = false; runningInput = null; refreshPoseUI();
      setStatus('This phone doesn’t expose motion sensors — try face + hands.', 'err');
      return;
    }
    if (camWrap) camWrap.style.display = '';
    setStatus('Asking for motion access…');
    const ok = await perm;
    if (!poseOn || runningInput !== 'motion') return;   // stopped while asking
    if (!ok) {
      poseOn = false; runningInput = null; refreshPoseUI();
      setStatus('Motion access was denied. Face + hands still works.', 'err');
      return;
    }
    motion = createMotionInput();
    setStatus('Entangled — tilt to steer, shake to excite.', 'ok');
    const loop = () => {
      poseRAF = requestAnimationFrame(loop);
      if (!motion) return;
      const s = motion.read();
      const f = motionFeatures(s);
      drawMotion(f, s);
      const now = performance.now();
      if (now - lastSent < POSE_INTERVAL_MS) return;
      lastSent = now;
      // Energy: shaking, or whipping the tilt around.
      const tiltE = energy.update(s.live ? [{ x: (f.headX + 1) / 2, y: (f.headY + 1) / 2 }] : [null], now);
      f.energy = s.live ? Math.max(s.shake, tiltE) : 0;
      showTracking({ input: 'motion', live: s.live, shake: s.shake });
      try { transport.send(T.POSE, packFeatures(f)); } catch {}
      // On the big screen: a balance beam (palm — head — palm) that tilts with
      // the phone and glows with the shake.
      if (manifest.modes?.skeleton && s.live) {
        const a = f.headX * Math.PI / 4, dx = Math.cos(a) * 0.22, dy = Math.sin(a) * 0.22;
        const cy = 0.5 + f.headY * 0.15;
        const skel = packFigure({
          head: { x: 0.5, y: cy, visibility: 1 },
          wrists: { l: { x: 0.5 + dx, y: cy + dy, visibility: 1 }, r: { x: 0.5 - dx, y: cy - dy, visibility: 1 } },
        });
        try { transport.send(T.SKELETON, skel); } catch {}
      }
    };
    poseRAF = requestAnimationFrame(loop);
  }

  async function startCamera(input) {
    poseOn = true; runningInput = input;
    setStatus('Starting camera…');
    if (camWrap) camWrap.style.display = '';
    const faceHands = input === 'face';
    try {
      const { createPose } = await import('./pose.js');     // lazy: only when needed
      if (!poseOn || runningInput !== input) return;
      pose = createPose();
      // All set before startCamera → baked into the first landmarker build.
      await pose.setNumPoses(SELFIE.numPoses);
      pose.setFaceAnchor(true);
      if (faceHands) {
        // Face-only worker (no pose model fetched or run) + the hand worker.
        await pose.setBodyEnabled(false);
        pose.setInputPad(0);                   // the pad only ever helped the body model
        pose.setDetectFps(FACEHANDS.fps);
        pose.setSmoothing(FACEHANDS.smoothing);
        pose.setLingerMs(FACEHANDS.lingerMs);
        pose.setHandsEnabled(true);
      } else {
        await pose.setModelQuality(SELFIE.model);
        pose.setInputPad(SELFIE.pad);
        pose.setDetectFps(SELFIE.fps);
        pose.setSmoothing(SELFIE.smoothing);
        pose.setLingerMs(SELFIE.lingerMs);
      }
      resetHands();
      video = document.createElement('video');
      video.playsInline = true; video.muted = true;
      video.className = 'ent-cam-video';                     // sits behind camCanvas (decode source)
      if (camWrap) camWrap.insertBefore(video, camWrap.firstChild);
      const cam = faceHands ? FACEHANDS : SELFIE;
      await pose.startCamera({ video, facing: 'user', width: cam.width, frameRate: cam.frameRate, zoomOut: true });
      setStatus(faceHands ? 'Entangled — your face steers; raise a hand to reach.' : 'Entangled — move and the field responds.', 'ok');
      // Timed from the first measured detection, not camera start — the model
      // download on venue wifi can take longer than the check window.
      let measuredAt = 0, slowChecked = faceHands;
      const loop = () => {
        poseRAF = requestAnimationFrame(loop);
        const p = pose;
        if (!p) return;
        const now = performance.now();
        const person = p.frame.people?.[0] || null;
        let raw, f, hands = null;
        if (faceHands) {
          const face = p.frame.face || null;
          hands = updateHands(face, now);
          f = faceHandFeatures({ person, face, hands });
          // Head, face ring + finger skeletons (the stage draws the same figure).
          const anyone = person || hands[0] || hands[1];
          raw = anyone ? packFigure({
            head: person?.head,
            wrists: { l: hands[0] && { ...hands[0], visibility: 1 }, r: hands[1] && { ...hands[1], visibility: 1 } },
          }, { face, hands: [handTrack.lLms, handTrack.rLms] }) : null;
        } else {
          raw = person ? packFigure(person) : null;
          f = poseFeatures(person);
          // Selfies never show hips, so score the upper body; a face-only track
          // (body rejected by the anchor) still steers crowd x/y/sway/energy.
          f.confidence = person ? Math.max(upperBodyConfidence(person), 0.5 * (person.head?.visibility || 0)) : 0;
        }
        drawCamera(raw);                                     // every frame → smooth preview
        if (!slowChecked && !measuredAt && p.getInferMs() > 0) measuredAt = now;
        if (!slowChecked && measuredAt && now - measuredAt > SLOW_CHECK_MS) {
          slowChecked = true;
          const ms = p.getInferMs();
          if (ms > SLOW_INFER_MS && p.getModelQuality() !== 'lite') {
            console.info(`[entangle] pose inference ${ms}ms — stepping down to the lite model`);
            p.setModelQuality('lite').catch(() => {});
          }
        }
        if (now - lastSent < POSE_INTERVAL_MS) return;       // throttle the upstream
        lastSent = now;
        // Energy from how fast the tracked points move (head, palms, index
        // tips / body wrists) — the host uses it for crowd.energy.
        const vis = (j) => (j && (j.visibility ?? 1) > 0.3 ? j : null);
        f.energy = energy.update(faceHands
          ? [vis(person?.head), hands[0], hands[1], handTrack.lLms?.[8] || null, handTrack.rLms?.[8] || null]
          : [vis(person?.head), vis(person?.wrists?.l), vis(person?.wrists?.r)], now);
        showTracking({ input, person, conf: f.confidence, hands });
        try { transport.send(T.POSE, packFeatures(f)); } catch {}
        // Skeleton: ship already-oriented, but ONLY when the host has the
        // overlay on (keeps the default upstream tiny).
        if (manifest.modes?.skeleton && raw) {
          try { transport.send(T.SKELETON, orientSkeleton(raw, prefs)); } catch {}
        }
      };
      poseRAF = requestAnimationFrame(loop);
    } catch (err) {
      console.error('[entangle] pose start failed', err);
      stopPose();
      refreshPoseUI();
      setStatus('Camera unavailable or denied. Try tilt + shake, or the other controls.', 'err');
    }
  }
  function stopPose() {
    poseOn = false; runningInput = null;
    if (poseRAF) cancelAnimationFrame(poseRAF), (poseRAF = 0);
    try { motion?.stop(); } catch {}
    motion = null;
    try { pose?.setHandsEnabled(false); } catch {}
    try { pose?.stopCamera(); } catch {}
    pose = null; video = null;
    resetHands();
    if (camWrap) { camWrap.style.display = 'none'; const v = camWrap.querySelector('video'); if (v) v.remove(); }
    if (camCanvas && camCtx) { camCtx.setTransform(1, 0, 0, 1, 0, 0); camCtx.clearRect(0, 0, camCanvas.width, camCanvas.height); }
  }
  // Re-syncs the pose section's button/preview to poseOn (set by renderControls).
  let refreshPoseUI = () => {};

  // Live hint under the preview — tells a participant WHY the field isn't
  // responding (no face, no hand, too dark) instead of leaving them guessing.
  function showTracking(s) {
    if (!trackEl) return;
    let msg, kind;
    if (s.input === 'motion') {
      if (!s.live)            { msg = 'waiting for the motion sensors… give the phone a little move'; kind = 'muted'; }
      else if (s.shake > 0.3) { msg = 'shaking ✓ — the field is buzzing'; kind = 'ok'; }
      else                    { msg = 'tilt ✓ — tilt to steer, shake to excite'; kind = 'ok'; }
    } else if (s.input === 'face') {
      const nh = (s.hands?.[0] ? 1 : 0) + (s.hands?.[1] ? 1 : 0);
      const face = s.person && (s.person.head?.visibility || 0) > 0.3;
      if (!face && !nh)       { msg = 'searching… point the camera at your face (a little light helps)'; kind = 'muted'; }
      else if (!face)         { msg = `hand ✓ — bring your face into view to steer`; kind = 'ok'; }
      else if (!nh)           { msg = 'face ✓ — raise your free hand into view to reach + wave'; kind = 'ok'; }
      else                    { msg = nh > 1 ? 'face ✓ hands ✓ — spread them, raise them' : 'face ✓ hand ✓ — reach out, raise it, wave'; kind = 'ok'; }
    } else {
      const person = s.person, conf = s.conf;
      const sL = person?.shoulders?.l, sR = person?.shoulders?.r;
      const shouldersIn = sL && sR && sL.visibility > 0.4 && sR.visibility > 0.4
        && sL.y < 1 && sR.y < 1 && sL.x > 0 && sL.x < 1 && sR.x > 0 && sR.x < 1;
      const headOnly = person && !(sL?.visibility > 0.3) && !(sR?.visibility > 0.3);
      if (!person)            { msg = 'searching… prop the phone up so your face + shoulders are in view'; kind = 'muted'; }
      else if (headOnly)      { msg = 'face only — move further back (or try face + hands)'; kind = 'ok'; }
      else if (conf < 0.35)   { msg = 'weak track — find a little light or move back a bit'; kind = 'muted'; }
      else if (!shouldersIn)  { msg = 'tracking ✓ — move back a bit so your shoulders show'; kind = 'ok'; }
      else                    { msg = 'tracking ✓'; kind = 'ok'; }
    }
    if (trackEl.textContent !== msg) trackEl.textContent = msg;
    trackEl.dataset.kind = kind;
  }

  const cssVar = (name) => { try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); } catch { return ''; } };

  // Size the preview canvas to its box and clear it to the void.
  function sizeCanvas() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round((camCanvas.clientWidth || 1) * dpr));
    const H = Math.max(1, Math.round((camCanvas.clientHeight || 1) * dpr));
    if (camCanvas.width !== W)  camCanvas.width = W;
    if (camCanvas.height !== H) camCanvas.height = H;
    const ctx = camCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = cssVar('--void') || '#010104';
    ctx.fillRect(0, 0, W, H);
    return { W, H, ctx };
  }

  // Composite the camera + pose overlay through the chosen orientation. The
  // camera is drawn via the orientation matrix (contain-fit, letterboxed); the
  // skeleton is mapped through the SAME matrix into the SAME fitted rect, so the
  // two always register — and both match the oriented data we ship.
  function drawCamera(raw) {
    if (!camCanvas || !camCtx) return;
    const { W, H, ctx } = sizeCanvas();
    const vw = video?.videoWidth || 0, vh = video?.videoHeight || 0;
    if (!vw || !vh) return;

    const rot = (((prefs.rot % 360) + 360) % 360);
    const rotated = rot === 90 || rot === 270;
    const outW = rotated ? vh : vw, outH = rotated ? vw : vh;
    const scale = Math.min(W / outW, H / outH);              // contain
    const rectW = outW * scale, rectH = outH * scale;
    const rectX = (W - rectW) / 2, rectY = (H - rectH) / 2;
    const M = orientMatrix(prefs);

    // Camera: video-pixel → oriented-normalized (M) → fitted rect.
    ctx.setTransform(rectW * M.a / vw, rectH * M.b / vw, rectW * M.c / vh, rectH * M.d / vh,
                     rectW * M.e + rectX, rectH * M.f + rectY);
    try { ctx.drawImage(video, 0, 0, vw, vh); } catch {}
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    if (!raw) return;
    const P = (j) => ({ x: rectX + (M.a * j.x + M.c * j.y + M.e) * rectW,
                        y: rectY + (M.b * j.x + M.d * j.y + M.f) * rectH });
    const accent = cssVar('--cyan') || '#22d3ee';
    drawFigure(ctx, unpackFigure(raw), P, Math.min(rectW, rectH), { color: accent, energy: energy.value() });
  }

  // Motion input has no camera: the preview becomes a tilt puck (position =
  // tilt, halo = shake) so the participant sees what they're sending.
  function drawMotion(f, s) {
    if (!camCanvas || !camCtx) return;
    const { W, H, ctx } = sizeCanvas();
    const accent = cssVar('--cyan') || '#22d3ee';
    const ref = Math.min(W, H);
    const cx = W / 2, cy = H / 2, R = ref * 0.4;
    ctx.strokeStyle = accent; ctx.globalAlpha = 0.25; ctx.lineWidth = Math.max(1, ref * 0.006);
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
    ctx.globalAlpha = 1;
    if (!s.live) return;
    // Tilt is physical (tilt right → puck right), so no selfie mirroring here.
    const px = cx + f.headX * R, py = cy + f.headY * R;
    const r = ref * (0.045 + 0.06 * s.shake);
    ctx.fillStyle = accent; ctx.shadowColor = accent; ctx.shadowBlur = ref * (0.03 + 0.12 * s.shake);
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
  }

  // ── Param debounce ──────────────────────────────────────────────────────
  const paramTimers = new Map();
  function sendParam(id, value) {
    clearTimeout(paramTimers.get(id));
    paramTimers.set(id, setTimeout(() => { try { transport.send(T.PARAM, { id, value }); } catch {} }, PARAM_DEBOUNCE_MS));
  }

  // ── Control UI (rebuilt from each manifest) ───────────────────────────────
  function renderControls() {
    if (!controlsEl) return;
    const m = manifest;
    // Host disabled pose entirely → release the camera. (A mere quale switch
    // keeps pose on; we preserve the running camera through the re-render below.)
    if (!m.modes.pose && poseOn) stopPose();
    const hasAny = m.modes.pose || (m.modes.param && m.params.length)
      || (m.modes.vote && m.fxList.length) || m.modes.phase;
    controlsEl.innerHTML = '';
    paramInputs.clear();
    phaseProgEl = null;
    camWrap = camCanvas = camCtx = trackEl = null;

    if (m.modes.pose) {
      const sect = section('You → the field');

      // Input picker: face + hands (default), tilt + shake, full body.
      const picker = el('div', 'ent-orient ent-inputs');
      for (const inp of INPUTS) {
        const b = el('button', 'ent-oribtn'); b.type = 'button';
        b.textContent = inp.label; b.title = inp.title;
        b.dataset.input = inp.id;
        b.addEventListener('click', () => {
          if (prefs.input === inp.id) return;
          const wasOn = poseOn;
          if (wasOn) stopPose();
          prefs.input = inp.id; savePrefs();
          if (wasOn) startPose();                 // still inside the tap (motion permission)
          reflect();
        });
        picker.appendChild(b);
      }
      const inputHint = el('div', 'ent-posenote');
      inputHint.dataset.kind = 'muted';

      const btn = el('button', 'ent-bigbtn');
      let camCtl = null;
      const reflect = () => {
        btn.textContent = poseOn ? 'stop' : 'tap to entangle';
        btn.classList.toggle('on', poseOn);
        for (const b of picker.children) b.classList.toggle('on', b.dataset.input === prefs.input);
        inputHint.textContent = INPUTS.find(i => i.id === prefs.input)?.title || '';
        if (camWrap) camWrap.style.display = poseOn ? '' : 'none';
        if (trackEl) trackEl.style.display = poseOn ? '' : 'none';
        // Mirror/flip/rotate only mean something for a camera input.
        if (camCtl) camCtl.querySelector('.ent-orient')?.style.setProperty('display', prefs.input === 'motion' ? 'none' : '');
      };
      refreshPoseUI = reflect;
      btn.addEventListener('click', () => { if (poseOn) stopPose(); else startPose(); reflect(); });

      // Tell the participant whether their movement actually does anything on
      // THIS quale — drives the field, shows as a skeleton, or neither.
      const note = el('div', 'ent-posenote');
      if (m.crowdReacts)        { note.textContent = '✓ this visual moves with you'; note.dataset.kind = 'ok'; }
      else if (m.modes.skeleton){ note.textContent = '✦ you’re drawn on the big screen'; note.dataset.kind = 'ok'; }
      else                      { note.textContent = 'this visual doesn’t react to movement right now'; note.dataset.kind = 'muted'; }

      // The compositor preview — camera + your pose (or the tilt puck), in the
      // orientation that's shipped to the stage. Sized so it never swamps the page (the prod bug).
      camWrap = el('div', 'ent-cam');
      camWrap.style.height = prefs.camH + 'vh';
      camCanvas = document.createElement('canvas');
      camCanvas.className = 'ent-cam-canvas';
      camCtx = camCanvas.getContext('2d');
      camWrap.appendChild(camCanvas);
      // Survive re-renders (a quale switch re-sends the manifest): re-home the
      // already-running video into the fresh wrapper instead of resetting.
      if (poseOn && video) { camWrap.insertBefore(video, camWrap.firstChild); try { video.play?.().catch(() => {}); } catch {} }

      trackEl = el('div', 'ent-posenote ent-track');
      trackEl.dataset.kind = 'muted';
      trackEl.style.display = poseOn ? '' : 'none';

      camCtl = buildCamControls();
      sect.append(picker, inputHint, btn, note, camWrap, trackEl, camCtl);
      controlsEl.appendChild(sect);
      reflect();
    }

    if (m.modes.param && m.params.length) {
      const sect = section('Tune the visual');
      for (const p of m.params) sect.appendChild(paramControl(p));
      controlsEl.appendChild(sect);
    }

    if (m.modes.vote && m.fxList.length) {
      const sect = section('Vote the visual');
      const grid = el('div', 'ent-votegrid');
      for (const fx of m.fxList) {
        const b = el('button', 'ent-vote' + (myVote === fx.id ? ' on' : '') + (m.activeFx === fx.id ? ' active' : ''));
        b.textContent = fx.name;
        b.addEventListener('click', () => { myVote = fx.id; try { transport.send(T.VOTE, { fxId: fx.id }); } catch {} renderControls(); });
        grid.appendChild(b);
      }
      sect.appendChild(grid);
      controlsEl.appendChild(sect);
    }

    if (m.modes.phase) {
      const sect = section('Shift the phase');
      const btn = el('button', 'ent-bigbtn');
      btn.textContent = '⟳ shift the phase';
      btn.addEventListener('click', () => {
        try { transport.send(T.PHASE, 1); } catch {}
        flash(btn);
      });
      phaseProgEl = el('div', 'ent-phaseprog');
      phaseProgEl.textContent = 'tap together with the observers to advance';
      sect.append(btn, phaseProgEl);
      controlsEl.appendChild(sect);
    }

    if (!hasAny) controlsEl.innerHTML = '<p class="ent-wait">Waiting for the performer to open a mode…</p>';
  }

  function paramControl(p) {
    const row = el('div', 'ent-param');
    if (p.type === 'toggle' && p.momentary) {
      // A key, not a switch: every tap presses it, however long the last press
      // takes to come back from the stage.
      const btn = el('button', 'ent-bigbtn'); btn.type = 'button';
      btn.textContent = p.label;
      btn.addEventListener('click', () => { sendParam(p.id, true); flash(btn); });
      row.appendChild(btn);
      return row;
    }
    const label = el('label'); label.textContent = p.label;
    row.appendChild(label);
    const control = (input) => {
      const ctl = { p, input, held: 0, own: 0, next: undefined, timer: 0 };
      paramInputs.set(p.id, ctl);
      return ctl;
    };
    const touch = (ctl) => { ctl.held = performance.now() + TOUCH_MS; };
    // The participant's own change: what the stage said before it is older.
    const edit = (ctl, value) => {
      ctl.own = performance.now() + OWN_CHANGE_MS;
      ctl.next = undefined;
      p.value = value;
      sendParam(p.id, value);
    };
    if (p.type === 'range') {
      const input = document.createElement('input');
      input.type = 'range'; input.min = p.min; input.max = p.max; input.step = p.step;
      input.value = (p.value ?? (p.min + p.max) / 2);
      const ctl = control(input);
      input.addEventListener('pointerdown', () => touch(ctl));
      input.addEventListener('input', () => edit(ctl, parseFloat(input.value)));
      row.appendChild(input);
    } else if (p.type === 'toggle') {
      const input = document.createElement('input');
      input.type = 'checkbox'; input.checked = !!p.value;
      const ctl = control(input);
      input.addEventListener('change', () => edit(ctl, input.checked));
      label.prepend(input);
    } else if (p.type === 'select') {
      const sel = document.createElement('select');
      for (const o of (p.options || [])) { const opt = document.createElement('option'); opt.value = opt.textContent = o; sel.appendChild(opt); }
      if (p.value != null) sel.value = p.value;
      const ctl = control(sel);
      sel.addEventListener('pointerdown', () => touch(ctl));
      sel.addEventListener('change', () => { ctl.held = 0; edit(ctl, sel.value); });   // picked: the menu is closed
      row.appendChild(sel);
    }
    return row;
  }

  function section(title) { const s = el('section', 'ent-sect'); const h = el('h3'); h.textContent = title; s.appendChild(h); return s; }
  function el(tag, cls) { const e = document.createElement(tag); if (cls) e.className = cls; return e; }
  function flash(btn) { btn.classList.add('on'); setTimeout(() => btn.classList.remove('on'), 180); }

  // Camera controls — parity with the performer's own camera: size + orientation
  // (mirror / flip / rotate). Each applies live to the compositor and to the
  // shipped skeleton (drawCamera + the loop both read `prefs`).
  function buildCamControls() {
    const wrap = el('div', 'ent-camctl');
    const sizeRow = el('label', 'ent-slabel');
    sizeRow.innerHTML = `<span>camera size</span><span class="ent-sval"></span>`;
    const size = document.createElement('input');
    size.type = 'range'; size.min = String(CAM_H_MIN); size.max = String(CAM_H_MAX); size.step = '1';
    size.value = String(prefs.camH);
    const sval = sizeRow.querySelector('.ent-sval');
    const showSize = () => { if (sval) sval.textContent = prefs.camH + 'vh'; };
    showSize();
    size.addEventListener('input', () => {
      prefs.camH = Math.min(CAM_H_MAX, Math.max(CAM_H_MIN, +size.value || prefs.camH));
      if (camWrap) camWrap.style.height = prefs.camH + 'vh';
      showSize(); savePrefs();
    });

    const orient = el('div', 'ent-orient');
    const mk = (label, title, onClick, isOn) => {
      const b = el('button', 'ent-oribtn'); b.type = 'button'; b.title = title;
      const sync = () => { b.textContent = label(); b.classList.toggle('on', isOn()); };
      b.addEventListener('click', () => { onClick(); savePrefs(); orient.querySelectorAll('.ent-oribtn').forEach(x => x._sync && x._sync()); });
      b._sync = sync; sync();
      return b;
    };
    orient.append(
      mk(() => '⇄ mirror', 'Flip left ↔ right', () => { prefs.flipH = !prefs.flipH; }, () => prefs.flipH),
      mk(() => '⇅ flip',   'Flip up ↕ down',    () => { prefs.flipV = !prefs.flipV; }, () => prefs.flipV),
      mk(() => prefs.rot ? `⟳ ${prefs.rot}°` : '⟳ rotate', 'Rotate 90°', () => { prefs.rot = (prefs.rot + 90) % 360; }, () => !!prefs.rot),
    );

    wrap.append(sizeRow, size, orient);
    return wrap;
  }

  function teardown() {
    clearTimeout(connectTimer);
    stopPose();
    try { transport.close(); } catch {}
  }

  setStatus('Looking for the performer…');
  renderControls();
}
