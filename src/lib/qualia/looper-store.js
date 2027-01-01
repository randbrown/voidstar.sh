// Minimal IndexedDB store for recorded loop tracks so they survive a reload.
// One object store keyed by track id; each record holds the mono PCM
// (Float32Array, structured-cloned) plus loop geometry + per-track settings.
// AudioBuffers aren't serialisable, so we store raw PCM and rebuild on load.
//
// Record shape:
//   { id, order, pcm: Float32Array, sampleRate, regionFrames, loopStartBase,
//     naturalSeconds, recordedCycles, grid, length, volume, muted, preservePitch }
// Settings changed since the take was written live in an overlay record — see
// "Settings overlay" below. Read through getAllTracks(), which merges them.

const DB_NAME = 'voidstar.qualia.looper';
const DB_VERSION = 2;
const STORE = 'tracks';
const MISC = 'misc';      // small keyed blobs (e.g. the cab IR), keyPath 'id'

let _dbPromise = null;

export function isAvailable() {
  try { return typeof indexedDB !== 'undefined'; } catch { return false; }
}

function openDb() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); }
    catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: 'id' });
        os.createIndex('order', 'order', { unique: false });
      }
      if (!db.objectStoreNames.contains(MISC)) {
        db.createObjectStore(MISC, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _dbPromise;
}

// Resolve to { store, done } for a fresh transaction. The caller must use
// `store` synchronously (no awaits before the first request) so the
// transaction doesn't auto-commit.
async function tx(storeName, mode) {
  const db = await openDb();
  const t = db.transaction(storeName, mode);
  const done = new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onabort = t.onerror = () => rej(t.error);
  });
  return { store: t.objectStore(storeName), done };
}

// ── Settings overlay ──
// A track record carries its whole take (tens of MB of PCM). Rewriting it for
// every fader move, mute or length change meant a full copy + disk write per
// tweak. So the take is written once, and later settings changes go to a small
// overlay record in the misc store (`trackmeta:<id>`); getAllTracks() folds the
// overlay back in, so readers always see one current record. A full write
// clears the track's overlay in the same transaction.
const META_PREFIX = 'trackmeta:';
const metaRange = () => IDBKeyRange.bound(META_PREFIX, META_PREFIX + '\uffff');

async function tx2(mode) {
  const db = await openDb();
  const t = db.transaction([STORE, MISC], mode);
  const done = new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onabort = t.onerror = () => rej(t.error);
  });
  return { tracks: t.objectStore(STORE), misc: t.objectStore(MISC), done };
}
const reqResult = (req, dflt) => new Promise((res, rej) => {
  req.onsuccess = () => res(req.result || dflt);
  req.onerror = () => rej(req.error);
});

/** Write a whole track record (take + settings). */
export async function putTrack(record) {
  const { tracks, misc, done } = await tx2('readwrite');
  tracks.put(record);
  misc.delete(META_PREFIX + record.id);
  await done;
}

/** Write a track's settings only (everything but `pcm`). The take must
 *  already be stored by putTrack(); an overlay with no track is ignored. */
export async function putTrackMeta(id, meta) {
  const { store, done } = await tx(MISC, 'readwrite');
  store.put({ id: META_PREFIX + id, meta });
  await done;
}

export async function deleteTrack(id) {
  const { tracks, misc, done } = await tx2('readwrite');
  tracks.delete(id);
  misc.delete(META_PREFIX + id);
  await done;
}

export async function clearAll() {
  const { tracks, misc, done } = await tx2('readwrite');
  tracks.clear();
  misc.delete(metaRange());
  await done;
}

export async function getAllTracks() {
  const { tracks, misc, done } = await tx2('readonly');
  const [all, overlays] = await Promise.all([
    reqResult(tracks.getAll(), []),
    reqResult(misc.getAll(metaRange()), []),
  ]);
  await done.catch(() => {});
  const byId = new Map(all.map((r) => [r.id, r]));
  for (const o of overlays) {
    const rec = byId.get(String(o.id).slice(META_PREFIX.length));
    if (rec && o.meta && typeof o.meta === 'object') {
      const { pcm: _ignored, id: _id, ...settings } = o.meta;
      Object.assign(rec, settings);
    }
  }
  all.sort((a, b) => (a.order || 0) - (b.order || 0));
  return all;
}

// ── misc keyed blobs (cab IR, etc.) ──
export async function putMisc(record) {
  const { store, done } = await tx(MISC, 'readwrite');
  store.put(record);
  await done;
}

export async function getMisc(id) {
  const { store, done } = await tx(MISC, 'readonly');
  const rec = await new Promise((res, rej) => {
    const req = store.get(id);
    req.onsuccess = () => res(req.result || null);
    req.onerror = () => rej(req.error);
  });
  await done.catch(() => {});
  return rec;
}

export async function deleteMisc(id) {
  const { store, done } = await tx(MISC, 'readwrite');
  store.delete(id);
  await done;
}
