// Entanglement transport — Cloudflare Durable Object star relay (WebSocket).
//
// A drop-in for entangle-transport.js (the Nostr/WebRTC seam): SAME interface,
// so host (entangle.js) and participant (entangle-client.js) code is unchanged.
// Owned signaling — no public relays, so no rate limits ("noting too much"), no
// relay rot, and no WebRTC/STUN/TURN NAT traversal. Server: workers/entangle-signal.
//
//   const t = await createTransport({ appId, room, role });   // role: 'host' | 'participant'
//   t.onPeer(fn); t.onLeave(fn); t.on(topic, fn); t.send(topic, data, target?);
//   t.peers(); t.selfId; t.close(); t.isOpen(); t.kick();
//
// Resolves immediately (the socket connects in the background, like joinRoom),
// so callers can register onPeer before the first peer arrives. Auto-reconnects
// with backoff for flaky venue wifi.

// Where the signaling Worker lives. Local dev hits `wrangler dev` on :8787;
// prod uses the deployed Worker. Point this at your custom domain or the
// *.workers.dev URL once deployed.
const SIGNAL_URL = (() => {
  const h = typeof location !== 'undefined' ? location.hostname : '';
  if (h === 'localhost' || h === '127.0.0.1') return `ws://${h}:8787`;   // `wrangler dev`
  return 'wss://voidstar-entangle-signal.brown-randy.workers.dev';        // deployed Worker
})();

// Most queued (non-volatile) messages kept while the socket is down.
const OUTBOX_MAX = 64;

function makeId(len = 16) {
  const a = new Uint8Array(len);
  (globalThis.crypto || crypto).getRandomValues(a);
  let s = '';
  for (let i = 0; i < len; i++) s += (a[i] % 36).toString(36);
  return s;
}

/**
 * @param {object} opts
 * @param {string} opts.appId
 * @param {string} opts.room
 * @param {'host'|'participant'} [opts.role]  routing role (default participant)
 * @param {string} [opts.key]  host key — authenticates a `host` role to the
 *   signaling Worker (ignored for participants). Never sent by the phone page.
 * @returns {Promise<object>} the transport interface
 */
export async function createTransport({ appId, room, role = 'participant', key = '' }) {
  const selfId = makeId();
  const recvs = new Map();          // topic → Set<fn>
  const peerCbs = new Set();
  const leaveCbs = new Set();
  const peers = new Set();
  const outbox = [];                // buffered sends until the socket is open
  let ws = null, closed = false, retry = 0, reconnectTimer = null;

  const url = () =>
    `${SIGNAL_URL}/r/${encodeURIComponent(appId)}/${encodeURIComponent(room)}?id=${selfId}&role=${role}` +
    (role === 'host' && key ? `&key=${encodeURIComponent(key)}` : '');

  const emitPeer  = (id) => { for (const fn of peerCbs)  { try { fn(id); } catch (e) { console.error('[entangle] peer', e); } } };
  const emitLeave = (id) => { for (const fn of leaveCbs) { try { fn(id); } catch (e) { console.error('[entangle] leave', e); } } };

  function connect() {
    let sock;
    try { sock = new WebSocket(url()); } catch (e) { console.error('[entangle] ws', e); return scheduleReconnect(); }
    ws = sock;
    // Every handler checks it still belongs to the live socket: kick() replaces
    // a socket without waiting for its close handshake, and a late event from
    // the old one must not schedule a second reconnect.
    sock.onopen = () => {
      if (sock !== ws) return;
      retry = 0;
      for (const m of outbox.splice(0)) { try { sock.send(m); } catch {} }
    };
    sock.onmessage = (ev) => {
      if (sock !== ws) return;
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'welcome') {
        for (const id of (m.peers || [])) if (!peers.has(id)) { peers.add(id); emitPeer(id); }
      } else if (m.t === 'peer') {
        // Announce EVERY `peer`, known id or not. The relay sends one each time
        // a socket is accepted, so a `peer` for an id we already hold means that
        // peer reconnected — and when it reconnects before the relay noticed its
        // old socket die (a wifi roam, sleep/wake), the relay replaces the socket
        // without a `leave`. A reconnected peer has dropped whatever it knew
        // about us (the sync leader forgets its authorised tethers), so the
        // listeners must get the chance to introduce themselves again.
        if (m.id) { peers.add(m.id); emitPeer(m.id); }
      } else if (m.t === 'leave') {
        if (peers.delete(m.id)) emitLeave(m.id);
      } else if (m.t === 'msg') {
        const set = recvs.get(m.topic);
        if (set) for (const fn of set) { try { fn(m.data, m.from); } catch (e) { console.error('[entangle] recv', m.topic, e); } }
      }
    };
    sock.onerror = () => { if (sock === ws) { try { sock.close(); } catch {} } };
    sock.onclose = () => { if (sock === ws && !closed) scheduleReconnect(); };
  }

  function scheduleReconnect() {
    // Peers are stale after a drop; clear them so the re-`welcome` re-announces
    // (and the host's onPeer re-broadcasts the scene on rejoin).
    for (const id of [...peers]) { peers.delete(id); emitLeave(id); }
    retry = Math.min(retry + 1, 6);
    // ±25% jitter, so a room full of phones dropped by the same wifi blip
    // doesn't come back in one synchronised stampede.
    const delay = Math.min(400 * 2 ** (retry - 1), 8000) * (0.75 + Math.random() * 0.5);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; if (!closed) connect(); }, delay);
  }

  /** Drop the socket and reconnect now. For a caller that can tell the link is
   *  dead before TCP can (nothing heard for too long, the page just came back
   *  from the background): a half-open socket reports OPEN for minutes. */
  function kick() {
    if (closed) return;
    const old = ws;
    ws = null;                       // orphans the old socket's handlers
    if (old) { try { old.close(); } catch {} }
    retry = 0;
    scheduleReconnect();
  }

  /** @returns {boolean} whether the message went out (or was queued) */
  function raw(obj, volatile) {
    const s = JSON.stringify(obj);
    if (ws && ws.readyState === 1) {
      try { ws.send(s); return true; } catch {}
    }
    // A volatile message is only worth anything NOW (a control tap): queueing
    // it would replay a stale gesture whenever the link came back.
    if (volatile) return false;
    outbox.push(s);
    // Bounded: a phone streaming pose at 30 Hz through a long outage must not
    // grow this without limit, then flood the relay on reconnect.
    if (outbox.length > OUTBOX_MAX) outbox.splice(0, outbox.length - OUTBOX_MAX);
    return true;
  }

  connect();

  return {
    selfId,
    on(topic, fn) { let s = recvs.get(topic); if (!s) recvs.set(topic, s = new Set()); s.add(fn); return () => s.delete(fn); },
    /** `opts.volatile`: send only if the socket is open right now — never
     *  queued for replay. Returns false when a volatile message was dropped. */
    send(topic, data, target, opts) { return raw({ t: 'msg', topic, data, target }, !!opts?.volatile); },
    isOpen()    { return !!ws && ws.readyState === 1; },
    kick,
    onPeer(fn)  { peerCbs.add(fn); },
    onLeave(fn) { leaveCbs.add(fn); },
    peers()     { return [...peers]; },
    close()     { closed = true; clearTimeout(reconnectTimer); try { ws && ws.close(); } catch {} recvs.clear(); peers.clear(); },
  };
}
