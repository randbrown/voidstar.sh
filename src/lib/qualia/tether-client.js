// Tether — the phone remote-control client. Runs on /lab/tether (the
// performer's own phone; the join QR carries the room + control token in the
// URL fragment). Loads NONE of the viz engine — like the entangle client,
// it's a thin RC transceiver over the relay.
//
// The pad mirrors the DOIO KB16 keymap's action surface (same action ids —
// one shared dispatch map on the host, so keystrokes / MIDI / tether never
// drift), organized into thumb-sized tabs:
//   RIG   — freeze stack + grab, drives, strip toggles, rig/spring/delay/reverb sliders
//   LOOP  — looper transport + grab, the one-button rec (idle / counting in /
//           rolling), the free-run record-start modes, vox mute, pause
//   SEQ   — strudel/sequencer transport, tempo, live drum pads (tap to play;
//           arm ⏺ write to also quantize the hit into the pattern grid),
//           undo/redo/clear over the pattern edits
//   QUALE — visual navigation: quale/phase steps, auto-cycle/phase/walk
//           toggles, camera, blackout
// The set clock (τ running time + a hold-to-restart chip) sits in a strip
// under the status row, above the tabs, so it's on screen whatever tab is open.
//
// Everything is best-effort: a dropped leader or rejected token must never
// hard-crash the page.

import { createTransport } from './entangle-transport-cf.js';
import { SYNC_APP_ID, ST, CONTROLLER_PATH, readControlFromHash, compareBuilds } from './sync-protocol.js';
import { BUILD, buildLabel } from './build-stamp.js';
import { redshiftColor } from './chron.js';

const SLIDER_DEBOUNCE_MS = 40;
// Press-and-hold duration for the deliberate-confirmation chips (slider ↺
// resets, the ⏻ re-arm). Module scope, NOT inside initTetherClient: the ⏻
// chip is wired before the no-creds early return, so a function-scoped const
// after that return would never initialize on an unlinked launch (TDZ throw
// on the first tap).
const HOLD_RESET_MS = 400;
// Pairing memory — the room + control token from the last scanned QR. This is
// what lets tether run as an INSTALLED app: a home-screen launch starts at the
// bare /lab/tether (no URL fragment), and reconnects from here. A newly
// scanned QR always overwrites it (fresh room = rotated token).
const CREDS_KEY = 'voidstar.tether.creds';
// Pre-rename pairing memory — phones paired while the page was still called
// "spooky" keep their room without a re-scan.
const LEGACY_CREDS_KEY = 'voidstar.spooky.creds';

const buzz = (ms = 8) => { try { navigator.vibrate?.(ms); } catch {} };

export async function initTetherClient(root) {
  let { room, key } = readControlFromHash();
  if (room && key) {
    try { localStorage.setItem(CREDS_KEY, JSON.stringify({ room, key })); } catch {}
  } else {
    try {
      const c = JSON.parse(localStorage.getItem(CREDS_KEY) || localStorage.getItem(LEGACY_CREDS_KEY));
      if (c?.room && c?.key) ({ room, key } = c);
    } catch {}
  }
  const statusEl = root.querySelector('[data-status]');
  const tabsEl = root.querySelector('[data-tabs]');
  const bodyEl = root.querySelector('[data-body]');
  // The pill is a fixed one-liner ("livecoding station transceiver …") — the
  // full text also lands in title for the rare viewport that ellipsizes it.
  const setStatus = (msg, kind = '') => {
    if (statusEl) { statusEl.textContent = msg; statusEl.title = msg; statusEl.dataset.kind = kind; }
  };
  // Longer guidance goes UNDER the pill, not in it (the pill never wraps).
  // Pre-connection only — the first render() wipes bodyEl.
  const setHint = (msg) => {
    if (!bodyEl) return;
    bodyEl.innerHTML = '';
    if (msg) bodyEl.append(el('div', 'sp-note', msg));
  };

  // ── Screen wake lock — a stage remote must not dim mid-set ────────────────
  // The OS releases the lock whenever the page hides; re-request on every
  // return to visible. Best-effort everywhere (iOS < 16.4 has no API).
  const holdAwake = async () => {
    try { await navigator.wakeLock?.request('screen'); } catch {}
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') holdAwake();
  });
  holdAwake();

  // ── ⏻ deactivate ("pocket lock") ──────────────────────────────────────────
  // Tap the chip in the status row to deactivate the whole pad: the send
  // helpers go inert and the UI dims (CSS also kills pointer events, so
  // nothing even flashes). Re-arming takes a deliberate ~0.4 s hold — same
  // fill-sweep idiom as the slider ↺ chips — because a pocket can tap but
  // can't hold steady. Not persisted: a fresh launch always starts live.
  let padsLive = true;
  const holdBtn = root.querySelector('[data-hold]');
  const holdNote = root.querySelector('[data-holdnote]');
  const setPadsLive = (on) => {
    padsLive = on;
    root.classList.toggle('deactivated', !on);
    if (holdBtn) {
      holdBtn.textContent = on ? '⏻ live' : '⏻ held';
      holdBtn.title = on ? 'tap to deactivate the pad' : 'hold to re-arm';
      holdBtn.classList.toggle('off', !on);
    }
    if (holdNote) holdNote.hidden = on;
    buzz(on ? 20 : 10);
  };
  if (holdBtn) {
    let armT = null;
    const cancelArm = () => { clearTimeout(armT); armT = null; holdBtn.classList.remove('holding'); };
    holdBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (padsLive) { setPadsLive(false); return; }   // locking is instant
      try { holdBtn.setPointerCapture(e.pointerId); } catch {}
      holdBtn.classList.add('holding');
      armT = setTimeout(() => { cancelArm(); setPadsLive(true); }, HOLD_RESET_MS);
    });
    holdBtn.addEventListener('pointerup', cancelArm);
    holdBtn.addEventListener('pointercancel', cancelArm);
  }

  // Browser-tab fullscreen toggle. Hidden when running as the installed app
  // (display-mode fullscreen/standalone) — there's no chrome to shed there.
  const fsBtn = document.createElement('button');
  fsBtn.className = 'sp-fs';
  fsBtn.title = 'fullscreen';
  fsBtn.textContent = '⛶';
  fsBtn.addEventListener('click', () => {
    buzz();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  });
  document.body.appendChild(fsBtn);

  // "Install app" chip — Chrome fires beforeinstallprompt only in a browser
  // tab when the app isn't installed yet, so the chip is the one-tap path to
  // the home-screen install (manifest-tether.webmanifest — tether is its own
  // PWA). The installed app never sees the event, so the chip never shows
  // there; iOS Safari has no such event and keeps its manual share-sheet path.
  let installEvt = null;
  const installBtn = document.createElement('button');
  installBtn.className = 'sp-install';
  installBtn.textContent = '⤓ install app';
  installBtn.style.display = 'none';
  installBtn.addEventListener('click', () => {
    buzz();
    const evt = installEvt;
    installEvt = null;
    installBtn.style.display = 'none';
    try { evt?.prompt?.(); } catch {}
  });
  document.body.appendChild(installBtn);
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();   // suppress Chrome's mini-infobar; the chip owns the moment
    installEvt = e;
    installBtn.style.display = '';
  });
  window.addEventListener('appinstalled', () => {
    installEvt = null;
    installBtn.style.display = 'none';
  });

  // ── Stale-shell recovery ──────────────────────────────────────────────────
  // On a slow launch the service worker answers with the cached shell (its
  // lie-fi deadline), which is the PREVIOUS deploy's page + bundle — pads
  // added since (the solo / boost row) simply aren't there. When the fresh
  // copy lands and differs, sw.js posts `voidstar-shell-stale`. Early in the
  // page's life (or before the rig has welcomed us) just reload: tether keeps
  // no state a reload loses, and it re-pairs from the stored creds. Later —
  // possibly mid-set — never yank the pad; offer a tap-to-update chip.
  const bootAt = performance.now();
  const STALE_AUTO_RELOAD_MS = 30000;
  let linked = false;   // set once the rig welcomes us (see CWELC below)
  const updateBtn = document.createElement('button');
  updateBtn.className = 'sp-update';
  updateBtn.textContent = '↻ update ready';
  updateBtn.title = 'a newer tether is available — tap to reload';
  updateBtn.hidden = true;
  updateBtn.addEventListener('click', () => { buzz(); reloadFresh(); });
  document.body.appendChild(updateBtn);
  // Reload past every cache layer: drop this page's entries from the SW's
  // versioned shell caches first, so the navigation can't be answered with the
  // same stale copy (with no cached copy, sw.js waits on the network).
  async function reloadFresh(url) {
    try {
      const names = (await caches.keys()).filter((n) => n.startsWith('voidstar-v'));
      await Promise.all(names.map(async (n) => {
        const c = await caches.open(n);
        for (const k of await c.keys()) {
          if (new URL(k.url).pathname.replace(/\/$/, '') === CONTROLLER_PATH) await c.delete(k);
        }
      }));
    } catch {}
    if (url) location.replace(url); else location.reload();
  }
  // One automatic reload per minute at most: if the network is so slow the
  // reload lands on a stale page again, fall back to the chip rather than
  // bouncing.
  const RELOAD_KEY = 'voidstar.tether.staleReloadAt';
  function tryAutoReload(url) {
    let last = 0;
    try { last = +sessionStorage.getItem(RELOAD_KEY) || 0; } catch {}
    if (Date.now() - last <= 60000) return false;
    try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch {}
    reloadFresh(url);
    return true;
  }
  navigator.serviceWorker?.addEventListener?.('message', (e) => {
    if (e.data?.type !== 'voidstar-shell-stale') return;
    const early = !linked || performance.now() - bootAt < STALE_AUTO_RELOAD_MS;
    if (!(early && tryAutoReload())) updateBtn.hidden = false;
  });

  // Build stamp in the footer, so "which version is this phone on?" is
  // answerable at a glance.
  const buildEl = root.querySelector('[data-build]');
  if (buildEl) buildEl.textContent = `build ${buildLabel()}`;

  if (!room || !key) {
    setStatus('livecoding station transceiver (unlinked)', 'err');
    setHint('no room / control token yet — scan the tether QR from the rig’s ⌁ sync panel; once paired, this page remembers the room');
    return;
  }

  setStatus('livecoding station transceiver (linking…)');
  let transport;
  try {
    transport = await createTransport({ appId: SYNC_APP_ID, room, role: 'participant' });
  } catch (err) {
    console.error('[tether] transport failed', err);
    setStatus('livecoding station transceiver (offline)', 'err');
    setHint('could not connect — check your network and reload');
    return;
  }

  // ── Connection / auth handshake ───────────────────────────────────────────
  let welcomed = false, denied = false;
  const hello = () => { if (denied) return; try { transport.send(ST.CHELLO, { k: key, b: BUILD }); } catch {} };
  const connectTimer = setTimeout(() => {
    if (!welcomed && !denied) {
      setStatus('livecoding station transceiver (no leader)', 'err');
      setHint('couldn’t reach the leader — is the sync room open on the rig? reload to retry');
    }
  }, 20000);
  // Re-announce on EVERY peer (re)appearance — a leader page reload wipes its
  // authenticated-controllers set, and only a fresh chello re-authorizes us.
  transport.onPeer(() => hello());
  transport.onLeave(() => { if (welcomed) setLink(false); });
  hello();

  // ── Link health ───────────────────────────────────────────────────────────
  // "link active" has to mean a tap will land. Three things can make it a lie,
  // and none of them closes the socket promptly:
  //   · the phone's own socket is half-open (app switch, NAT timeout, wifi ↔
  //     cellular) — the leader's clock beacon (every 1.5 s) stops arriving;
  //   · the leader dropped us from its authorised set (it reconnected) — taps
  //     are ignored, so the state echo every accepted tap triggers never comes;
  //   · the page was in the background and the OS froze the socket.
  // So: track when the leader was last heard and whether a tap is still
  // waiting for its echo, and re-introduce ourselves / rebuild the socket when
  // either goes stale. While the link is down the pads refuse input (with a
  // distinct buzz) instead of pretending.
  const HEARD_STALE_MS = 5000;     // > 3 missed beacons
  const ECHO_WAIT_MS   = 1500;     // the leader echoes an accepted tap in ~120 ms
  const KICK_EVERY_MS  = 8000;
  let lastHeardAt = performance.now();
  let awaitingEchoSince = 0;
  let lastKickAt = 0;
  let linkUp = true;               // meaningful once welcomed
  const setLink = (up) => {
    if (!welcomed || denied) return;
    if (up === linkUp) return;
    linkUp = up;
    root.classList.toggle('linkdown', !up);
    setStatus(up ? 'livecoding station transceiver link active'
                 : 'livecoding station transceiver (link lost — reconnecting)', up ? 'ok' : 'err');
  };
  const heard = () => { lastHeardAt = performance.now(); setLink(true); };
  const relink = () => {
    const now = performance.now();
    if (now - lastKickAt < KICK_EVERY_MS) return;
    lastKickAt = now;
    try { transport.kick(); } catch {}
  };
  setInterval(() => {
    if (!welcomed || denied) return;
    const now = performance.now();
    if (awaitingEchoSince && now - awaitingEchoSince > ECHO_WAIT_MS) {
      // A tap went out and nothing came back: the leader no longer knows us.
      awaitingEchoSince = 0;
      hello();
    }
    if (!transport.isOpen() || now - lastHeardAt > HEARD_STALE_MS) {
      setLink(false);
      // Only rebuild the socket while visible — a hidden page's timers are
      // throttled and the return-to-visible handler below does it promptly.
      if (document.visibilityState === 'visible') relink();
    }
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !welcomed || denied) return;
    // Back from the background: don't trust the socket. If it still reports
    // open, a hello proves it (the welcome marks the link heard); if not, or
    // if nothing answers, the watchdog above rebuilds it.
    if (transport.isOpen()) { lastHeardAt = performance.now() - (HEARD_STALE_MS - 2000); hello(); }
    else { setLink(false); lastKickAt = 0; relink(); }
  });
  window.addEventListener('online', () => { if (welcomed && !denied && !transport.isOpen()) { lastKickAt = 0; relink(); } });

  // ── Version check against the rig ─────────────────────────────────────────
  // The rig sends its build stamp with every welcome. Older than the rig means
  // this phone is on a stale page (cached shell, an old tab, or a Cloudflare
  // preview URL frozen at some old commit) — exactly how the boost pads and
  // set clock went missing. Reload onto the rig's own origin when that
  // differs (a preview URL never gets newer), else reload past the caches.
  // Newer than the rig just means the rig tab predates a deploy: say so.
  let buildNote = '';
  function checkRigBuild(m) {
    const cmp = compareBuilds(BUILD, m.build);
    if (cmp === 'older') {
      const rigOrigin = typeof m.origin === 'string' && /^https:\/\/[^/]+$/.test(m.origin) ? m.origin : null;
      const url = rigOrigin && rigOrigin !== location.origin
        ? `${rigOrigin}${CONTROLLER_PATH}#r=${encodeURIComponent(room)}&k=${encodeURIComponent(key)}`
        : null;
      if (tryAutoReload(url)) { setStatus('livecoding station transceiver (updating…)'); return; }
      updateBtn.hidden = false;
      buildNote = `this tether (${buildLabel()}) is older than the rig (${buildLabel(m.build)}) — tap ↻ update, or rescan the QR from the rig’s ⌁ sync panel`;
    } else if (cmp === 'newer') {
      buildNote = `the rig is on an older build (${buildLabel(m.build)}) — reload qualia on the rig to match`;
    } else {
      buildNote = '';
    }
    if (welcomed) renderBody();
  }

  transport.on(ST.CWELC, (m) => {
    if (!m || typeof m !== 'object') return;
    if (!m.ok) {
      denied = true;
      clearTimeout(connectTimer);
      setStatus('livecoding station transceiver (link denied)', 'err');
      setHint(m.why === 'stale'
        ? 'this tether is out of date for the rig — grab a fresh tether QR from the rig’s ⌁ sync panel'
        : 'control token rejected — grab a fresh tether QR from the rig’s ⌁ sync panel');
      return;
    }
    checkRigBuild(m);
    if (!welcomed) {
      welcomed = true;
      linked = true;
      clearTimeout(connectTimer);
      setStatus('livecoding station transceiver link active', 'ok');
      lastHeardAt = performance.now();
      render();
    } else {
      // A re-welcome (we re-introduced ourselves after a drop on either side).
      linkUp = false;          // force the status + dim to repaint
      heard();
    }
  });

  // ── Host state (drives lit buttons + drum pads) ───────────────────────────
  let state = {
    cps: null, strudelPlaying: false, seqPlaying: false, loopPlaying: false,
    recording: false, recArming: false, sigOn: false,
    // { delaySec, countIn, transient, free } — free-run record arming, mirrored
    // from the rig so the mode chips read the host's truth.
    recArm: null,
    freezeDepth: 0, quale: '', qualeId: '', quales: [], voices: [], grid: null,
    tapUndoDepth: 0, tapRedoDepth: 0,
    walkOn: false, autoCycleOn: false, autoPhaseOn: false,
    earthOn: false, metalOn: false, springOn: false, delayOn: false, reverbOn: false, compOn: false,
    octaveOn: false, soloOn: false, boostMidOn: false, boostBloomOn: false, boostEpOn: false, boostSatOn: false,
    tunerOn: false, paused: false, voxMuted: false, blackoutOn: false,
    tau: null, horizonMin: 0,
    // deck (audio-file backing track)
    deckReady: false, deckPlaying: false, deckMuted: false, deckRecArmed: false,
  };
  transport.on(ST.CSTATE, (s) => {
    if (!s || typeof s !== 'object') return;
    awaitingEchoSince = 0;
    heard();
    const voicesChanged = JSON.stringify(s.voices || []) !== JSON.stringify(state.voices || []);
    // The quale list arrives once (on hello) — rebuild so the picker fills.
    const qualesChanged = Array.isArray(s.quales) && s.quales.length !== (state.quales || []).length;
    state = { ...state, ...s };
    if (typeof s.tau === 'number') syncTau(s.tau);
    if (voicesChanged || qualesChanged) renderBody();     // pad grid shape changed → rebuild
    else reflect();                       // just repaint lit states / readouts
  });
  transport.on(ST.CLOCK, (b) => {
    heard();
    if (b && b.cps > 0) { state.cps = b.cps; state.strudelPlaying = !!b.playing; reflect(); }
  });

  window.addEventListener('pagehide', () => { try { transport.send(ST.SBYE, 1); } catch {} });

  // ── Send helpers ──────────────────────────────────────────────────────────
  // Every outbound control rides one of these three, so the ⏻ deactivate
  // guard here locks the entire pad at the source (no relay traffic).
  //
  // Control messages are `volatile`: sent now or not at all. A tap queued
  // through an outage would replay when the link returned — a burst of stale
  // toggles (solo, record, clear) seconds after the fact. ctl() returns false
  // when nothing went out, and the pad answers with a long double buzz and
  // no optimistic state, so a dead link feels dead under the thumb.
  const ctl = (msg, isTap = true) => {
    let sent = false;
    if (linkUp) { try { sent = transport.send(ST.CTL, { k: key, ...msg }, undefined, { volatile: true }) !== false; } catch {} }
    if (!sent) {
      setLink(false);
      // Taps get the "nothing happened" buzz; a slider drag stays quiet (it
      // would fire on every throttle tick).
      if (isTap) { try { navigator.vibrate?.([40, 60, 40]); } catch {} }
      return false;
    }
    if (isTap && !awaitingEchoSince) awaitingEchoSince = performance.now();
    return true;
  };
  const act = (a) => { if (!padsLive) return; if (ctl({ a })) buzz(); };
  const pickQuale = (q) => { if (!padsLive || !q) return; if (ctl({ q })) buzz(); };
  // Sliders: leading + trailing throttle. The first move goes out at once and
  // a steady drag sends every SLIDER_DEBOUNCE_MS (a trailing-only debounce
  // sent nothing at all until the finger stopped — no swells). The leader
  // doesn't echo sliders, so they don't arm the echo watchdog.
  const sliderTimers = new Map();   // id → trailing timer
  const sliderSentAt = new Map();   // id → last send time
  const sliderNext = new Map();     // id → latest unsent value
  const slide = (s, v) => {
    if (!padsLive) return;
    sliderNext.set(s, v);
    if (sliderTimers.has(s)) return;                       // a trailing send is already due
    const flush = () => {
      sliderTimers.delete(s);
      sliderSentAt.set(s, performance.now());
      ctl({ s, v: sliderNext.get(s) }, false);
    };
    const wait = SLIDER_DEBOUNCE_MS - (performance.now() - (sliderSentAt.get(s) || 0));
    if (wait <= 0) flush();
    else sliderTimers.set(s, setTimeout(flush, wait));
  };
  const tap = (voice) => {
    if (!padsLive) return;
    if (!ctl({ hit: voice, w: writeArmed ? 1 : 0 })) return;
    buzz(12);
    // Optimistic history depth — a written tap is undoable (and clears redo)
    // the moment it lands; the next cstate snapshot corrects any miss.
    if (writeArmed && state.seqPlaying) {
      state.tapUndoDepth += 1;
      state.tapRedoDepth = 0;
      reflect();
    }
  };

  // ── Set clock strip (always visible) ─────────────────────────────────────
  // The rig's τ is a wall-clock stopwatch (chron.js — it keeps counting
  // through pause), so between the 1 Hz snapshots the phone just runs it
  // forward locally from the last report and ticks every second on its own.
  // Each snapshot re-anchors, so drift can't build up; a rig-side reset (or a
  // recording start with recReset on) snaps it back on the next snapshot.
  const clockEl = root.querySelector('[data-clock]');
  const clockVal = root.querySelector('[data-clock-val]');
  const clockHorizon = root.querySelector('[data-clock-horizon]');
  const clockRestart = root.querySelector('[data-clock-restart]');
  let tauAnchorSec = null;      // τ at the last re-anchor
  let tauAnchorMs = 0;          // performance.now() at that moment
  function syncTau(sec) { tauAnchorSec = Math.max(0, sec); tauAnchorMs = performance.now(); paintClock(); }
  const fmtClock = (sec) => {
    const t = Math.max(0, Math.floor(sec));
    const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
    const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  function paintClock() {
    if (!clockVal) return;
    const live = tauAnchorSec != null;
    const sec = live ? tauAnchorSec + (performance.now() - tauAnchorMs) / 1000 : 0;
    const txt = live ? fmtClock(sec) : '--:--';
    if (clockVal.textContent !== txt) clockVal.textContent = txt;
    const hz = state.horizonMin > 0 ? state.horizonMin : 0;
    if (clockHorizon) clockHorizon.textContent = hz ? `/ ${hz}m` : '';
    // Same redshift tint the rig's τ HUD uses as the set nears its horizon.
    if (clockEl) {
      clockEl.style.setProperty('--clock-tint', live && hz ? redshiftColor(sec / 60 / hz) : '');
      clockEl.classList.toggle('stale', !live);
    }
  }
  setInterval(paintClock, 250);
  paintClock();
  // Restart = press-and-hold (same ~0.4 s fill-sweep as the slider ↺ chips):
  // zeroing the set clock mid-show from a pocket graze would be worse than
  // the extra beat it takes on purpose.
  if (clockRestart) {
    let t = null;
    const cancel = () => { clearTimeout(t); t = null; clockRestart.classList.remove('holding'); };
    clockRestart.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!padsLive) return;
      try { clockRestart.setPointerCapture(e.pointerId); } catch {}
      clockRestart.classList.add('holding');
      t = setTimeout(() => {
        cancel();
        act('chronReset');
        syncTau(0);       // optimistic — the host's cstate echo confirms
        buzz(20);
      }, HOLD_RESET_MS);
    });
    clockRestart.addEventListener('pointerup', cancel);
    clockRestart.addEventListener('pointercancel', cancel);
  }

  // ── UI ────────────────────────────────────────────────────────────────────
  let tab = 'rig';
  let writeArmed = false;
  const TABS = [
    { id: 'rig',   label: '⚡ rig' },
    { id: 'loop',  label: '◉ loop' },
    { id: 'seq',   label: '▦ seq' },
    { id: 'deck',  label: '▷ deck' },
    { id: 'quale', label: '✦ quale' },
  ];

  function el(tag, cls, txt) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function padBtn(label, action, opts = {}) {
    const b = el('button', 'sp-pad' + (opts.cls ? ` ${opts.cls}` : ''), label);
    if (opts.sub) { b.textContent = ''; b.append(el('span', 'sp-pad-main', label), el('span', 'sp-pad-sub', opts.sub)); }
    b.addEventListener('click', () => act(action));
    if (opts.lit) b.dataset.lit = opts.lit;   // reflect() keys off this
    // Optimistic toggle — flip the local guess so the pad lights on tap; the
    // host's cstate echo (~120 ms) corrects any miss.
    if (opts.flip) b.addEventListener('click', () => { state[opts.flip] = !state[opts.flip]; reflect(); });
    return b;
  }
  // Hold-to-reset chip — press and hold ~0.4 s (HOLD_RESET_MS) to snap a
  // slider back to its default; the fill sweep is the confirmation, lifting
  // early cancels. Replaced the old double-tap: a deliberate hold on a
  // separate target can't be grazed mid-set the way a tap on the slider
  // itself could.
  function holdReset(title, onReset) {
    const b = el('button', 'sp-reset', '↺');
    b.title = title;
    let t = null;
    const cancel = () => { clearTimeout(t); t = null; b.classList.remove('holding'); };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      // Capture so a drifting finger keeps the hold (pointerup still cancels).
      try { b.setPointerCapture(e.pointerId); } catch {}
      b.classList.add('holding');
      t = setTimeout(() => {
        t = null;
        b.classList.remove('holding');
        onReset();
        buzz(20);
      }, HOLD_RESET_MS);
    });
    b.addEventListener('pointerup', cancel);
    b.addEventListener('pointercancel', cancel);
    return b;
  }
  function sliderRow(label, id, min, max, step, start, fmt = (v) => (+v).toFixed(2)) {
    const wrap = el('div', 'sp-slider');
    const labRow = el('div', 'sp-slabel');
    const val = el('span', 'sp-sval', fmt(start));
    const input = document.createElement('input');
    input.type = 'range'; input.min = min; input.max = max; input.step = step; input.value = start;
    input.addEventListener('input', () => {
      val.textContent = fmt(input.value);
      slide(id, parseFloat(input.value));
    });
    const reset = holdReset(`hold to reset ${label}`, () => {
      input.value = String(start);
      val.textContent = fmt(start);
      slide(id, +start);
    });
    const right = el('span', 'sp-srow-right');
    right.append(reset, val);
    labRow.append(el('span', null, label), right);
    wrap.append(labRow, input);
    return wrap;
  }
  // Jump-to-quale picker: every quale on the host, as "Display Name · code_id"
  // (the id is what quale("…") takes). A native <select>, so the phone's own
  // wheel/list does the scrolling.
  function qualePicker() {
    const sel = el('select', 'sp-quale-pick');
    sel.setAttribute('aria-label', 'Jump to quale');
    const list = state.quales || [];
    if (!list.length) {
      const o = el('option', '', 'jump to… (waiting for the rig)');
      o.value = ''; sel.append(o); sel.disabled = true;
      return sel;
    }
    for (const q of list) {
      const o = el('option', '', `${q.name} · ${q.id}`);
      o.value = q.id; sel.append(o);
    }
    if (state.qualeId) sel.value = state.qualeId;
    sel.addEventListener('change', () => { pickQuale(sel.value); sel.blur(); });
    return sel;
  }

  function grid(cols, ...children) {
    const g = el('div', 'sp-grid');
    g.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    g.append(...children);
    return g;
  }

  function render() {
    if (!tabsEl || !bodyEl) return;
    tabsEl.innerHTML = '';
    for (const t of TABS) {
      const b = el('button', 'sp-tab' + (tab === t.id ? ' on' : ''), t.label);
      b.addEventListener('click', () => { tab = t.id; buzz(); render(); });
      tabsEl.appendChild(b);
    }
    renderBody();
  }

  function renderBody() {
    if (!bodyEl) return;
    bodyEl.innerHTML = '';
    if (buildNote) bodyEl.append(el('div', 'sp-note sp-build-note', buildNote));

    if (tab === 'rig') {
      bodyEl.append(
        el('h3', 'sp-h', 'freeze stack'),
        grid(2,
          padBtn('❄ frz', 'freeze', { lit: 'freeze', sub: 'grab + layer' }),
          padBtn('pop', 'freezePop', { sub: 'release top' })),
        grid(2,
          padBtn('re-frz', 'freezeRegrab', { sub: 'replace top' }),
          padBtn('clear', 'freezeClear', { cls: 'warn', sub: 'drop stack' })),
        // Grab sits with the freeze stack, not on the loop tab: both are the
        // "capture what just happened" reflex, and this is the tab already
        // open when a phrase turns out to be worth keeping.
        grid(1,
          padBtn('⧉ grab', 'grab', { sub: 'retro-loop the last cycles' })),
        el('h3', 'sp-h', 'drives & strip'),
        // Chain order: the octave sits ahead of the drives.
        grid(4,
          padBtn('octave', 'octave', { sub: 'poly −1', lit: 'octave', flip: 'octaveOn' }),
          padBtn('earth', 'earth', { sub: 'drive', lit: 'earth', flip: 'earthOn' }),
          padBtn('metal', 'metal', { sub: 'zone', lit: 'metal', flip: 'metalOn' }),
          padBtn('tuner', 'tuner', { sub: 'toggle', lit: 'tuner', flip: 'tunerOn' })),
        // Solo + boosts — one big stateful solo pad (output lift + a delay
        // nudge), then the four boost pedals, each its own on/off and
        // independent of solo, so any combination works.
        el('h3', 'sp-h', 'solo & boosts'),
        grid(1,
          padBtn('★ solo', 'solo', { cls: 'solo', sub: 'lift + delay', lit: 'solo', flip: 'soloOn' })),
        grid(4,
          padBtn('mid', 'boostMid', { sub: 'ts push', lit: 'boostMid', flip: 'boostMidOn' }),
          padBtn('bloom', 'boostBloom', { sub: 'body', lit: 'boostBloom', flip: 'boostBloomOn' }),
          padBtn('ep', 'boostEp', { sub: 'clean', lit: 'boostEp', flip: 'boostEpOn' }),
          padBtn('sat', 'boostSat', { sub: 'saturate', lit: 'boostSat', flip: 'boostSatOn' })),
        // Space row in signal order — spring (pre-amp tank) → delay → reverb,
        // with comp riding along at the end.
        grid(4,
          padBtn('spring', 'springToggle', { sub: 'on / off', lit: 'spring', flip: 'springOn' }),
          padBtn('delay', 'delayToggle', { sub: 'on / off', lit: 'delay', flip: 'delayOn' }),
          padBtn('reverb', 'reverbToggle', { sub: 'on / off', lit: 'reverb', flip: 'reverbOn' }),
          padBtn('comp', 'compToggle', { sub: 'on / off', lit: 'comp', flip: 'compOn' })),
        // The signal transport is session-local on the rig — a page reload
        // starts stopped — so the phone gets the same stateful ▶/■ pad,
        // sharing the row with pause (start the live input / stop everything:
        // the two "is anything sounding?" switches side by side).
        grid(2,
          padBtn('▶ signal', 'sigPlayStop', { lit: 'sig', flip: 'sigOn', sub: 'live input' }),
          padBtn('⏸ pause', 'pause', { cls: 'warn', sub: 'all audio', lit: 'pause', flip: 'paused' })),
        el('h3', 'sp-h', 'levels'),
        // 0–2 matches the rig's real range (RIG_LEVEL_MAX): >1.0 is boost into
        // the rig limiter, which the leader force-engages while boosted.
        sliderRow('rig master', 'rig.level', 0, 2, 0.01, 1),
        // Spring's reset target matches STRIP_DEFAULTS (spring mix: 0.3).
        sliderRow('spring mix', 'spring.mix', 0, 1, 0.01, 0.3),
        sliderRow('delay mix', 'delay.mix', 0, 1, 0.01, 0.3),
        sliderRow('reverb mix', 'reverb.mix', 0, 1, 0.01, 0.3),
        // Drive gains — reset targets match STRIP_DEFAULTS (drive: 0.35).
        sliderRow('earth gain', 'earth.gain', 0, 1, 0.01, 0.35),
        sliderRow('metal gain', 'metal.gain', 0, 1, 0.01, 0.35),
        el('div', 'sp-note', 'sliders send absolute values, like MIDI CC knobs — hold a ↺ to snap one back to default'),
      );
    } else if (tab === 'loop') {
      // One rec button, three states (idle · counting in · rolling) — reading a
      // single pad beats picking the right one of two mid-phrase. reflect()
      // repaints it from the host's recording / recArming.
      const recBtn = padBtn('⏺ rec', 'recToggle', { lit: 'rec', sub: 'arm / stop' });
      // Optimistic mode flips (same idiom as padBtn's `flip`) so the chips
      // react on tap; the host's cstate echo corrects any miss.
      const delayBtn = padBtn('⏱ delay', 'recDelayCycle', { lit: 'recDelay', sub: 'off / 1s / 2s / 4s' });
      delayBtn.addEventListener('click', () => {
        if (!state.recArm) return;
        const steps = [0, 1, 2, 4];
        const i = steps.indexOf(state.recArm.delaySec);
        state.recArm = { ...state.recArm, delaySec: steps[(i < 0 ? 1 : i + 1) % steps.length] };
        reflect();
      });
      const transBtn = padBtn('⇢ transient', 'recTransient', { lit: 'recTransient', sub: 'start on first note' });
      transBtn.addEventListener('click', () => {
        if (!state.recArm) return;
        state.recArm = { ...state.recArm, transient: !state.recArm.transient };
        reflect();
      });

      bodyEl.append(
        el('h3', 'sp-h', 'looper transport'),
        grid(2,
          padBtn('▶ ■ loop', 'loopPlayStop', { lit: 'loop', sub: 'play / stop' }),
          padBtn('⧉ grab', 'grab', { sub: 'retro-loop' })),
        grid(1, recBtn),
        // Free-run record arming — the reason this exists is that both hands
        // are on the steel when the loop should start.
        el('h3', 'sp-h', 'record start'),
        grid(2, delayBtn, transBtn),
        el('div', 'sp-note sp-rec-note', ''),
        el('h3', 'sp-h', 'vox / transport'),
        grid(2,
          padBtn('vox', 'voxMute', { sub: 'mute / live', lit: 'vox', flip: 'voxMuted' }),
          padBtn('⏸ pause', 'pause', { cls: 'warn', sub: 'all audio', lit: 'pause', flip: 'paused' })),
      );
    } else if (tab === 'seq') {
      const cpsSlider = document.createElement('input');
      cpsSlider.type = 'range'; cpsSlider.min = '0.2'; cpsSlider.max = '2'; cpsSlider.step = '0.01';
      cpsSlider.value = String(state.cps || 0.5);
      cpsSlider.dataset.cps = '1';
      cpsSlider.addEventListener('input', () => {
        slide('cps', parseFloat(cpsSlider.value));
        const v = bodyEl.querySelector('.sp-cps-val');
        if (v) v.textContent = (+cpsSlider.value).toFixed(2);
      });
      const cpsWrap = el('div', 'sp-cps');
      const cpsRight = el('span', 'sp-srow-right');
      cpsRight.append(
        holdReset('hold to reset tempo', () => {
          cpsSlider.value = '0.5';
          slide('cps', 0.5);
          const v = bodyEl.querySelector('.sp-cps-val');
          if (v) v.textContent = '0.50';
        }),
        el('b', 'sp-cps-val', '—'));
      cpsWrap.append(el('span', 'sp-cps-label', 'cps'), cpsRight);

      const writeBtn = el('button', 'sp-pad sp-write', '⏺ write taps into pattern');
      writeBtn.classList.toggle('armed', writeArmed);
      writeBtn.addEventListener('click', () => {
        writeArmed = !writeArmed;
        writeBtn.classList.toggle('armed', writeArmed);
        buzz(15);
      });

      // Undo / redo / clear for the pattern — reflect() greys undo/redo out
      // from the host-reported history depths; taps here adjust the local
      // guess so the buttons react before the next cstate snapshot arrives.
      const undoBtn = padBtn('↶ undo', 'seqUndo', { sub: 'last edit' });
      const redoBtn = padBtn('redo ↷', 'seqRedo', { sub: 're-apply' });
      const clearBtn = padBtn('✕ clear', 'seqClear', { cls: 'warn', sub: 'wipe pattern' });
      undoBtn.dataset.hist = 'undo';
      redoBtn.dataset.hist = 'redo';
      undoBtn.addEventListener('click', () => {
        if (state.tapUndoDepth > 0) { state.tapUndoDepth -= 1; state.tapRedoDepth += 1; reflect(); }
      });
      redoBtn.addEventListener('click', () => {
        if (state.tapRedoDepth > 0) { state.tapRedoDepth -= 1; state.tapUndoDepth += 1; reflect(); }
      });
      clearBtn.addEventListener('click', () => {
        // A wipe is one undoable edit (the host no-ops on an empty grid and
        // the next snapshot corrects the guess).
        state.tapUndoDepth += 1; state.tapRedoDepth = 0; reflect();
      });

      const padsGrid = el('div', 'sp-drums');
      const voices = state.voices || [];
      if (!voices.length) {
        padsGrid.append(el('div', 'sp-empty', 'no pattern pads yet — open the sequencer on the rig'));
      } else {
        for (const v of voices) {
          const d = el('button', 'sp-drum', v.voice);
          if (v.mute) d.classList.add('muted');
          // pointerdown, not click — a drum pad has to fire on touch, not release.
          d.addEventListener('pointerdown', (e) => { e.preventDefault(); tap(v.voice); d.classList.add('hit'); });
          d.addEventListener('pointerup',   () => d.classList.remove('hit'));
          d.addEventListener('pointerleave',() => d.classList.remove('hit'));
          padsGrid.appendChild(d);
        }
      }

      bodyEl.append(
        el('h3', 'sp-h', 'transport'),
        grid(2,
          padBtn('strudel', 'strudelPlayStop', { lit: 'strudel', sub: 'play / stop' }),
          padBtn('seq', 'seqPlayStop', { lit: 'seq', sub: 'play / stop' })),
        el('h3', 'sp-h', 'tempo'),
        cpsWrap, cpsSlider,
        el('h3', 'sp-h', 'drum pads'),
        writeBtn,
        grid(3, undoBtn, redoBtn, clearBtn),
        padsGrid,
        el('div', 'sp-note', writeArmed
          ? 'taps sound AND land on the nearest grid cell while the sequencer plays'
          : 'taps just sound — arm ⏺ write to record them into the pattern'),
      );
    } else if (tab === 'deck') {
      // Backing-track deck: play / stop, arm rec-with-play, level + mute. The
      // rec pad mirrors the rig panel's "rec with play" arm — arm it, then ▶
      // play, and the host captures a screen take exactly the track's length.
      bodyEl.append(
        el('h3', 'sp-h', 'backing track'),
        grid(2,
          padBtn('▶ play', 'deckPlayStop', { lit: 'deckPlaying', flip: 'deckPlaying', sub: 'play / pause' }),
          padBtn('■ stop', 'deckStop', { sub: 'stop + rewind' })),
        grid(2,
          padBtn('⏺ rec', 'deckRecArm', { lit: 'deckRec', flip: 'deckRecArmed', cls: 'warn', sub: 'arm rec-with-play' }),
          padBtn('mute', 'deckMute', { lit: 'deckMuted', flip: 'deckMuted', sub: 'mute / live' })),
        el('h3', 'sp-h', 'level'),
        sliderRow('deck level', 'deck.level', 0, 1.5, 0.01, 1, (v) => `${Math.round(v * 100)}%`),
        el('div', 'sp-note sp-deck-note', ''),
      );
    } else if (tab === 'quale') {
      bodyEl.append(
        el('h3', 'sp-h', 'now showing'),
        el('div', 'sp-quale-name', state.quale || '—'),
        qualePicker(),
        el('h3', 'sp-h', 'navigate'),
        grid(2,
          padBtn('◀ quale', 'qualePrev', { sub: 'previous visual' }),
          padBtn('quale ▶', 'qualeNext', { sub: 'next visual' }),
          padBtn('◀ phase', 'phasePrev', { sub: 'step back' }),
          padBtn('phase ▶', 'phaseNext', { sub: 'step forward' })),
        el('h3', 'sp-h', 'auto'),
        grid(3,
          padBtn('cycle', 'cycleAuto', { lit: 'cycleAuto', flip: 'autoCycleOn', sub: 'auto quale' }),
          padBtn('phase', 'phaseAuto', { lit: 'phaseAuto', flip: 'autoPhaseOn', sub: 'auto phase' }),
          padBtn('walk', 'walk', { lit: 'walk', flip: 'walkOn', sub: 'cam drift' })),
        el('h3', 'sp-h', 'stage'),
        grid(3,
          padBtn('cam ▶', 'camNext', { sub: 'next device' }),
          padBtn('⏸ pause', 'pause', { cls: 'warn', sub: 'all audio', lit: 'pause', flip: 'paused' }),
          padBtn('☾ dark', 'blackout', { cls: 'warn', sub: 'blackout', lit: 'blackout', flip: 'blackoutOn' })),
      );
    }
    reflect();
  }

  // Repaint lit states + readouts from the latest host state (no rebuild).
  function reflect() {
    if (!bodyEl) return;
    for (const b of bodyEl.querySelectorAll('[data-lit]')) {
      const kind = b.dataset.lit;
      const on = kind === 'strudel' ? state.strudelPlaying
        : kind === 'seq'       ? state.seqPlaying
        : kind === 'loop'      ? state.loopPlaying
        : kind === 'rec'       ? (state.recording || state.recArming)
        : kind === 'sig'       ? state.sigOn
        : kind === 'recDelay'  ? !!(state.recArm?.free && state.recArm?.delaySec > 0)
        : kind === 'recTransient' ? !!(state.recArm?.free && state.recArm?.transient)
        : kind === 'freeze'    ? state.freezeDepth > 0
        : kind === 'walk'      ? state.walkOn
        : kind === 'cycleAuto' ? state.autoCycleOn
        : kind === 'phaseAuto' ? state.autoPhaseOn
        : kind === 'earth'     ? state.earthOn
        : kind === 'metal'     ? state.metalOn
        : kind === 'tuner'     ? state.tunerOn
        : kind === 'spring'    ? state.springOn
        : kind === 'delay'     ? state.delayOn
        : kind === 'reverb'    ? state.reverbOn
        : kind === 'comp'      ? state.compOn
        : kind === 'solo'      ? state.soloOn
        : kind === 'octave'    ? state.octaveOn
        : kind === 'boostMid'   ? state.boostMidOn
        : kind === 'boostBloom' ? state.boostBloomOn
        : kind === 'boostEp'    ? state.boostEpOn
        : kind === 'boostSat'   ? state.boostSatOn
        : kind === 'pause'     ? state.paused
        : kind === 'vox'       ? state.voxMuted
        : kind === 'blackout'  ? state.blackoutOn
        : kind === 'deckPlaying' ? state.deckPlaying
        : kind === 'deckRec'     ? state.deckRecArmed
        : kind === 'deckMuted'   ? state.deckMuted
        : false;
      b.classList.toggle('lit', !!on);
      // Pads with a sub-label keep it — only the main/sub spans change.
      const main = b.querySelector('.sp-pad-main');
      const sub  = b.querySelector('.sp-pad-sub');
      const setLabel = (m, s) => {
        if (main) main.textContent = m; else b.textContent = m;
        if (sub && s != null) sub.textContent = s;
      };
      if (kind === 'freeze') {
        const d = state.freezeDepth | 0;
        setLabel(d > 1 ? `❄ frz${'²³⁴⁵⁶⁷⁸⁹'[Math.min(d, 9) - 2] || `×${d}`}` : '❄ frz');
      } else if (kind === 'rec') {
        // Three states in one pad — nothing to pick mid-phrase.
        setLabel(state.recArming ? '◌ arming' : state.recording ? '⏹ rec' : '⏺ rec',
                 state.recArming ? 'tap to cancel' : state.recording ? 'tap to stop' : 'arm / stop');
      } else if (kind === 'recDelay') {
        const d = state.recArm?.delaySec || 0;
        setLabel(d > 0 ? `⏱ ${d}s` : '⏱ delay');
      } else if (kind === 'sig') {
        // Vox-idiom state button: the face shows what a tap DOES next.
        setLabel(state.sigOn ? '■ signal' : '▶ signal',
                 state.sigOn ? 'live — tap to stop' : 'live input');
      } else if (kind === 'deckPlaying') {
        setLabel(state.deckPlaying ? '⏸ pause' : '▶ play',
                 state.deckPlaying ? 'playing — tap to pause' : 'play / pause');
      }
    }
    // The two arming modes are free-run only; say so rather than letting the
    // pads look broken while the looper is locked to the Strudel grid.
    const recNote = bodyEl.querySelector('.sp-rec-note');
    if (recNote) {
      const arm = state.recArm;
      recNote.textContent = !arm ? ''
        : !arm.free ? 'synced to strudel — the cycle grid owns the loop start; turn sync off on the rig to use these'
        : arm.delaySec > 0 ? `⏺ waits ${arm.delaySec}s${arm.countIn ? ' (with a count-in)' : ''} before the loop starts`
        : arm.transient ? '⏺ listens, and the loop starts on your first note'
        : '⏺ starts the loop immediately';
    }
    for (const b of bodyEl.querySelectorAll('[data-hist]')) {
      b.disabled = b.dataset.hist === 'undo' ? !(state.tapUndoDepth > 0) : !(state.tapRedoDepth > 0);
    }
    const deckNote = bodyEl.querySelector('.sp-deck-note');
    if (deckNote) {
      deckNote.textContent = !state.deckReady
        ? 'no track loaded — load one on the rig’s deck panel'
        : state.deckRecArmed
          ? '⏺ armed — ▶ play captures a screen take the length of the track'
          : 'arm ⏺ rec, then ▶ play, to record a take the length of the track';
    }
    const cpsVal = bodyEl.querySelector('.sp-cps-val');
    if (cpsVal && state.cps) cpsVal.textContent = (+state.cps).toFixed(2);
    const cpsSlider = bodyEl.querySelector('[data-cps]');
    if (cpsSlider && state.cps && document.activeElement !== cpsSlider) cpsSlider.value = String(state.cps);
    const qn = bodyEl.querySelector('.sp-quale-name');
    if (qn) qn.textContent = state.quale || '—';
    const qp = bodyEl.querySelector('.sp-quale-pick');
    if (qp && state.qualeId && document.activeElement !== qp) qp.value = state.qualeId;
  }

  render();
}
