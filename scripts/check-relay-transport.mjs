// check-relay-transport — the relay transport's reconnect contract
// (src/lib/qualia/entangle-transport-cf.js), against a fake WebSocket.
//
// The tether phone remote, playback sync and the audience mesh all ride this
// one transport, and its failure modes only show up on stage (a wifi roam, a
// phone waking from sleep), so the rules are pinned here:
//   · a `peer` for an id we already know is a RECONNECT and must be announced
//     again — that is what lets a tether re-authorise with a leader whose
//     socket the relay replaced without a `leave`;
//   · a volatile send (a control tap) is never queued for replay;
//   · ordinary sends queue while the socket is down, bounded;
//   · kick() rebuilds the socket exactly once, and a late event from the old
//     socket changes nothing.
//
//   node scripts/check-relay-transport.mjs

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log('  ok  ' + msg); else { failed++; console.error('FAIL  ' + msg); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const sockets = [];
class FakeWebSocket {
  constructor(url) {
    this.url = url; this.readyState = 0; this.sent = [];
    this.onopen = this.onmessage = this.onerror = this.onclose = null;
    sockets.push(this);
  }
  send(s) { if (this.readyState !== 1) throw new Error('not open'); this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; }                 // no close event: a half-open socket never delivers one
  // test helpers
  open() { this.readyState = 1; this.onopen?.(); }
  recv(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
  drop() { this.readyState = 3; this.onclose?.(); }
}
globalThis.WebSocket = FakeWebSocket;

const { createTransport } = await import('../src/lib/qualia/entangle-transport-cf.js');

// ── a `peer` for a known id is announced again ──────────────────────────────
{
  const t = await createTransport({ appId: 'a', room: 'r' });
  const seen = [], left = [];
  t.onPeer(id => seen.push(id)); t.onLeave(id => left.push(id));
  const s = sockets.at(-1);
  s.open();
  s.recv({ t: 'welcome', self: t.selfId, peers: ['host1'] });
  ok(seen.length === 1 && seen[0] === 'host1', 'welcome announces the peers it lists');
  s.recv({ t: 'peer', id: 'host1' });
  ok(seen.length === 2, 'a `peer` for an already-known id is announced again (reconnect without a leave)');
  ok(left.length === 0 && t.peers().length === 1, '…and the peer set still holds it once');
  s.recv({ t: 'leave', id: 'host1' });
  ok(left.length === 1 && t.peers().length === 0, 'leave removes it');
  t.close();
}

// ── volatile vs queued sends ───────────────────────────────────────────────
{
  const t = await createTransport({ appId: 'a', room: 'r' });
  const s = sockets.at(-1);
  ok(t.isOpen() === false, 'isOpen() is false before the socket opens');
  ok(t.send('ctl', { a: 'tap' }, undefined, { volatile: true }) === false, 'a volatile send on a closed socket reports false');
  ok(t.send('chello', { k: 1 }) === true, 'an ordinary send on a closed socket is queued');
  for (let i = 0; i < 200; i++) t.send('pose', { i });
  s.open();
  ok(t.isOpen() === true, 'isOpen() is true once open');
  ok(!s.sent.some(m => m.topic === 'ctl'), 'the volatile message was NOT replayed on open');
  ok(s.sent.length === 64, `the queue is bounded (flushed ${s.sent.length}, cap 64)`);
  ok(s.sent.at(-1).data.i === 199, '…keeping the newest messages');
  ok(t.send('ctl', { a: 'tap' }, undefined, { volatile: true }) === true && s.sent.at(-1).topic === 'ctl',
     'a volatile send on an open socket goes out');
  t.close();
}

// ── kick(): one new socket, old one inert ──────────────────────────────────
{
  const t = await createTransport({ appId: 'a', room: 'r' });
  const left = [];
  t.onLeave(id => left.push(id));
  const s1 = sockets.at(-1);
  s1.open();
  s1.recv({ t: 'welcome', self: t.selfId, peers: ['host1'] });
  const before = sockets.length;
  t.kick();
  ok(left.length === 1, 'kick() reports the peers as gone (they re-announce on the new socket)');
  ok(t.isOpen() === false, 'the link reads closed while reconnecting');
  s1.onclose?.();                                  // the old socket's close arrives late
  s1.onmessage?.({ data: JSON.stringify({ t: 'peer', id: 'ghost' }) });
  await sleep(700);
  ok(sockets.length === before + 1, `exactly one replacement socket (${sockets.length - before})`);
  ok(t.peers().length === 0, 'a late message on the old socket is ignored');
  const s2 = sockets.at(-1);
  s2.open();
  ok(t.isOpen() === true, 'the replacement socket carries the link');
  // an ordinary drop still reconnects, once
  const n = sockets.length;
  s2.drop();
  await sleep(700);
  ok(sockets.length === n + 1, 'a dropped socket reconnects once');
  t.close();
  const m = sockets.length;
  sockets.at(-1).drop();
  await sleep(700);
  ok(sockets.length === m, 'close() stops reconnecting');
}

if (failed) { console.error(`check-relay-transport: ${failed} failed`); process.exit(1); }
console.log('check-relay-transport: all good');
