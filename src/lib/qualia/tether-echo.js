// Tether echo — when the performer drives the rig from the phone (tether
// remote), print each command on the api-echo strip so the audience can see
// what just happened: a "tether transmission" headline in plain words, and
// under it the equivalent qualia.* call, copy-pasteable into the Strudel
// editor or the JS console (Strudel evaluates plain JS, so the same line
// works in both). Click a transmission to copy its code.
//
// Independent of training mode (qualia.echo): toggled by the diag card's
// "tether echo" row or qualia.tetherEcho(true), persisted, default off.
//
// Wiring: wrapTetherDeps() wraps the actions / applySlider / seqTap hooks the
// page hands to initSyncUI, so sync.js stays untouched and every path the
// tether can reach is covered. The headline reads the post-action state from
// the same getCtlState snapshot the phone's lit pads use, so "earth drive on"
// is the truth, not a guess. Disabled, the wrapper is one boolean check.

import { fmtVal } from './echo.js';

// Strip stages the tether toggles: action id → [stage id, spoken name].
const STAGES = {
  earth:        ['earth',      'earth drive'],
  metal:        ['metal',      'metal drive'],
  springToggle: ['spring',     'spring reverb'],
  delayToggle:  ['delay',      'delay'],
  reverbToggle: ['reverb',     'reverb'],
  compToggle:   ['comp',       'compressor'],
  solo:         ['boost',      'solo'],
  boostMid:     ['boostMid',   'mid boost'],
  boostBloom:   ['boostBloom', 'bloom boost'],
  boostEp:      ['boostEp',    'ep boost'],
  boostSat:     ['boostSat',   'sat boost'],
  octave:       ['octave',     'octave'],
};
// cstate field that says whether each stage is engaged.
const STAGE_STATE = {
  earth: 'earthOn', metal: 'metalOn', spring: 'springOn', delay: 'delayOn',
  reverb: 'reverbOn', comp: 'compOn', boost: 'soloOn', boostMid: 'boostMidOn',
  boostBloom: 'boostBloomOn', boostEp: 'boostEpOn', boostSat: 'boostSatOn',
  octave: 'octaveOn',
};

const onOff = (b) => (b ? 'on' : 'off');

/**
 * Describe one tether command for the audience.
 * @param {'a'|'s'|'hit'|'q'} kind  action, slider, drum-pad tap, or quale pick
 * @param {string} id           action id / slider id / drum voice
 * @param {*} value             slider value, or {gain, write} for a tap
 * @param {object|null} s       getCtlState() snapshot taken AFTER the command
 * @returns {{label: string, code: string|null}|null}
 */
export function describeTether(kind, id, value, s) {
  s = s || {};
  if (kind === 's') return describeSlider(id, value);
  if (kind === 'q') return { label: `quale → ${s.quale || id}`, code: `qualia.quale('${s.qualeId || id}')` };
  if (kind === 'hit') {
    const write = !!value?.write;
    return { label: `drum hit ${id}${write ? ' (written)' : ''}`, code: null };
  }
  const stage = STAGES[id];
  if (stage) {
    const [sid, name] = stage;
    const on = !!s[STAGE_STATE[sid]];
    return { label: `${name} ${onOff(on)}`, code: `qualia.rig.stage('${sid}', ${on})` };
  }
  switch (id) {
    case 'sigPlayStop':
      return s.sigOn
        ? { label: 'rig signal ▶ on', code: 'qualia.rig.play()' }
        : { label: 'rig signal ■ off', code: 'qualia.rig.stop()' };
    case 'tuner':        return { label: 'tuner', code: null };
    case 'freeze':       return { label: `freeze (depth ${s.freezeDepth ?? '?'})`, code: 'qualia.looper.freeze()' };
    case 'freezePop':    return { label: 'freeze pop', code: 'qualia.looper.freezePop()' };
    case 'freezeRegrab': return { label: 'freeze regrab', code: 'qualia.looper.freezeRegrab()' };
    case 'freezeClear':  return { label: 'freeze clear', code: 'qualia.looper.freezeClear()' };
    case 'loopPlayStop':
      return { label: `looper ${s.loopPlaying ? 'play' : 'stop'}`,
        code: s.loopPlaying ? 'qualia.looper.play()' : 'qualia.looper.stop()' };
    case 'recStart': case 'recStop': case 'recToggle': {
      const label = s.recording ? 'looper recording' : s.recArming ? 'looper rec armed' : 'looper rec stopped';
      return { label, code: `qualia.looper.record(${!!(s.recording || s.recArming)})` };
    }
    case 'grab':          return { label: 'grab', code: 'qualia.looper.grab()' };
    case 'recDelayCycle': {
      const d = s.recArm?.delaySec;
      return { label: d ? `rec delay ${d}s` : 'rec delay off', code: null };
    }
    case 'recTransient':  return { label: `rec on transient ${onOff(s.recArm?.transient)}`, code: null };
    case 'strudelPlayStop':
      return { label: `strudel ${s.strudelPlaying ? 'play' : 'stop'}`,
        code: s.strudelPlaying ? 'qualia.strudel.play()' : 'qualia.strudel.stop()' };
    case 'seqPlayStop':
      return { label: `sequencer ${s.seqPlaying ? 'play' : 'stop'}`,
        code: s.seqPlaying ? 'qualia.seq.play()' : 'qualia.seq.stop()' };
    case 'seqUndo':   return { label: 'sequencer undo', code: 'qualia.seq.undo()' };
    case 'seqRedo':   return { label: 'sequencer redo', code: 'qualia.seq.redo()' };
    case 'seqClear':  return { label: 'sequencer clear', code: 'qualia.seq.clear()' };
    case 'voxMute':   return { label: `vox ${s.voxMuted ? 'muted' : 'unmuted'}`, code: `qualia.vox.mute(${!!s.voxMuted})` };
    case 'pause':     return { label: `pause ${onOff(s.paused)}`, code: `qualia.pause(${!!s.paused})` };
    case 'blackout':  return { label: `blackout ${onOff(s.blackoutOn)}`, code: `qualia.blackout(${!!s.blackoutOn})` };
    case 'deckPlayStop':
      return { label: `deck ${s.deckPlaying ? 'play' : 'pause'}`,
        code: s.deckPlaying ? 'qualia.player.play()' : 'qualia.player.pause()' };
    case 'deckStop':   return { label: 'deck stop', code: 'qualia.player.stop()' };
    case 'deckRecArm': return { label: `deck rec-with-play ${s.deckRecArmed ? 'armed' : 'disarmed'}`, code: null };
    case 'deckMute':   return { label: `deck ${s.deckMuted ? 'muted' : 'unmuted'}`, code: null };
    case 'qualeNext':  return { label: 'next quale', code: 'qualia.nextQuale()' };
    case 'qualePrev':  return { label: 'previous quale', code: 'qualia.prevQuale()' };
    case 'phaseNext':  return { label: 'next phase', code: 'qualia.phase()' };
    case 'phasePrev':  return { label: 'previous phase', code: 'qualia.phase(-1)' };
    case 'camNext':    return { label: 'next camera', code: null };
    case 'walk':       return { label: `cam walk ${onOff(s.walkOn)}`, code: `qualia.cam.walk(${!!s.walkOn})` };
    case 'cycleAuto':  return { label: `auto-cycle ${onOff(s.autoCycleOn)}`, code: `qualia.autoCycle(${!!s.autoCycleOn})` };
    case 'phaseAuto':  return { label: `auto-phase ${onOff(s.autoPhaseOn)}`, code: `qualia.autoPhase(${!!s.autoPhaseOn})` };
    case 'chronReset': return { label: 'set clock reset', code: null };
    default:           return { label: id, code: null };
  }
}

function describeSlider(id, v) {
  const n = fmtVal(Math.round(Number(v) * 100) / 100);
  switch (id) {
    case 'rig.level':  return { label: `rig level ${n}`,   code: `qualia.looper.rigLevel(${n})` };
    case 'spring.mix': return { label: `spring mix ${n}`,  code: `qualia.rig.param('spring', 'mix', ${n})` };
    case 'delay.mix':  return { label: `delay mix ${n}`,   code: `qualia.rig.param('delay', 'mix', ${n})` };
    case 'reverb.mix': return { label: `reverb mix ${n}`,  code: `qualia.rig.param('reverb', 'mix', ${n})` };
    case 'earth.gain': return { label: `earth gain ${n}`,  code: `qualia.rig.param('earth', 'drive', ${n})` };
    case 'metal.gain': return { label: `metal gain ${n}`,  code: `qualia.rig.param('metal', 'drive', ${n})` };
    case 'seq.volume': return { label: `sequencer volume ${n}`, code: `qualia.seq.volume(${n})` };
    case 'deck.level': return { label: `deck level ${n}`,  code: `qualia.player.level(${n})` };
    case 'cps':        return { label: `tempo ${n} cps`,   code: `qualia.strudel.cps(${n})` };
    default:           return { label: `${id} ${n}`,       code: null };
  }
}

// Let the action settle (button-click paths repaint synchronously, but a few
// flip state a tick later) before reading the snapshot for the headline.
const SETTLE_MS = 80;

/**
 * Wrap the sync deps so every tether command also prints a transmission.
 * `echo` is the createEcho() instance (needs isTetherEnabled/hush/transmit).
 */
export function wrapTetherDeps(deps, echo) {
  const report = (kind, id, value) => {
    setTimeout(() => {
      if (!echo.isTetherEnabled()) return;
      let s = null;
      try { s = deps.getCtlState?.() || null; } catch {}
      const d = describeTether(kind, id, value, s);
      // Sliders and taps coalesce per control (a drag rewrites one line);
      // actions per id, so a double-tap shows the final state once.
      if (d) echo.transmit(d.label, d.code, `tether:${kind}:${id}`);
    }, SETTLE_MS);
  };
  const out = { ...deps };
  if (deps.actions) {
    out.actions = {};
    for (const [id, fn] of Object.entries(deps.actions)) {
      if (typeof fn !== 'function') continue;
      // hush(): with tether echo on, the training-mode line some UI paths
      // log as a side effect is suppressed — the transmission says it.
      out.actions[id] = (...args) => {
        const r = echo.hush(() => fn(...args));
        if (echo.isTetherEnabled()) report('a', id);
        return r;
      };
    }
  }
  if (deps.applySlider) {
    out.applySlider = (id, v) => {
      echo.hush(() => deps.applySlider(id, v));
      if (echo.isTetherEnabled()) report('s', id, v);
    };
  }
  if (deps.setQuale) {
    out.setQuale = (id) => {
      echo.hush(() => deps.setQuale(id));
      if (echo.isTetherEnabled()) report('q', id);
    };
  }
  if (deps.seqTap) {
    out.seqTap = (voice, gain, write) => {
      echo.hush(() => deps.seqTap(voice, gain, write));
      if (echo.isTetherEnabled()) report('hit', voice, { gain, write });
    };
  }
  return out;
}
