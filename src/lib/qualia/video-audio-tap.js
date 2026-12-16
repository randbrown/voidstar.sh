// video-audio-tap.js — the video quale's clip audio as a qualia source.
//
// The video fx plays its clips through plain <video> elements, so with the
// `volume` param above 0 the clip is heard straight from the element and never
// touches Web Audio: the visuals don't react to it and the screen recording
// doesn't carry it. This taps it WITHOUT changing how it plays.
//
//   <video> ── (element output, unchanged) ──► speakers
//      └─ captureStream() audio track → source → gain (= volume) → analyser
//                                                     (reactivity + record tap)
//
// Why captureStream and not createMediaElementSource: an element source takes
// the element's output over for good — the clip would then only be audible
// through our context, so a suspended context (no user gesture yet) or a
// CORS-blind clip would go silent. The captured stream is a read-only copy; the
// element keeps playing exactly as before, and if anything here fails the clip
// is still heard, it just doesn't drive the visuals.
//
// Like app-capture.js the analyser is NOT routed to a destination (that would
// double the clip). The captured stream's level ignores the element's
// volume/muted, so the gain mirrors them — the tap reads what's heard.
//
// Chromium only: Firefox's mozCaptureStream() mutes the element, so it's never
// used; the clip simply stays out of the mix there. Clips muxed without an audio
// track (the bundled loops) produce no audio track and the tap stays idle.
//
// The element's src changes swap the captured stream's tracks in place
// (addtrack/removetrack), so the source node is rebuilt on those events.

import { registerContext, unregisterContext } from './audio-unlock.js';

/**
 * @param {{ adopt: (ctx: AudioContext, an: AnalyserNode) => void, release: () => void }} hooks
 */
export function createVideoAudioTap(hooks) {
  let ctx = null, gain = null, analyser = null, srcNode = null;
  let el = null, stream = null, adopted = false, failed = false;
  let curGain = -1;

  function onTracks() {
    // Video tracks of the capture are never read — stop them so the browser
    // doesn't keep copying frames into a stream nobody consumes.
    for (const t of stream?.getVideoTracks?.() || []) { try { t.stop(); } catch {} }
    rebuildSource();
  }

  function rebuildSource() {
    try { srcNode?.disconnect(); } catch {}
    srcNode = null;
    const track = stream?.getAudioTracks?.().find((t) => t.readyState === 'live');
    if (!track || !ctx) { setAdopted(false); return; }
    try {
      srcNode = ctx.createMediaStreamSource(new MediaStream([track]));
      srcNode.connect(gain);
      setAdopted(true);
    } catch { srcNode = null; setAdopted(false); }
  }

  function setAdopted(on) {
    if (on === adopted) return;
    adopted = on;
    try { on ? hooks.adopt(ctx, analyser) : hooks.release(); } catch {}
  }

  function build(videoEl) {
    if (typeof videoEl.captureStream !== 'function') { failed = true; return; }
    try { stream = videoEl.captureStream(); } catch { failed = true; return; }
    el = videoEl;
    ctx = registerContext(new (window.AudioContext || window.webkitAudioContext)());
    gain = ctx.createGain();
    gain.gain.value = 0;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.40;
    gain.connect(analyser);
    stream.addEventListener('addtrack', onTracks);
    stream.addEventListener('removetrack', onTracks);
    onTracks();
  }

  /**
   * Called each frame by the fx. `level` is the audible level of `videoEl`
   * (0 when muted, the camera is the source, or the clip plays via the
   * tainted DOM fallback). Builds lazily the first time the clip is audible,
   * so a silent video quale costs nothing. Allocation-free once built.
   */
  function sync(videoEl, level) {
    if (failed) return;
    if (!ctx) {
      if (!(level > 0) || !videoEl) return;
      build(videoEl);
      if (failed || !ctx) return;
    }
    if (videoEl !== el) return;   // the fx only ever plays through one element
    const g = level > 0 ? Math.min(1, level) : 0;
    if (g !== curGain) {
      curGain = g;
      try { gain.gain.setTargetAtTime(g, ctx.currentTime, 0.03); } catch { gain.gain.value = g; }
    }
    // A context built before the first gesture starts suspended; audio-unlock
    // resumes every registered context on the next pointer/key gesture.
  }

  function dispose() {
    setAdopted(false);
    if (stream) {
      stream.removeEventListener('addtrack', onTracks);
      stream.removeEventListener('removetrack', onTracks);
      for (const t of stream.getTracks()) { try { t.stop(); } catch {} }
    }
    try { srcNode?.disconnect(); gain?.disconnect(); analyser?.disconnect(); } catch {}
    if (ctx) { try { unregisterContext(ctx); } catch {} ctx.close().catch(() => {}); }
    ctx = gain = analyser = srcNode = el = stream = null;
  }

  return { sync, dispose };
}
