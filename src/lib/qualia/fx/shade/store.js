// Shade — the fragment library, and the marks that keep a bad fragment from
// coming back.
//
// Two stores, for two jobs:
//
//   IndexedDB   the fragments themselves (source, knobs, channels, credit).
//               Text of any size; reads and writes are asynchronous.
//
//   localStorage  the blame marks. They have to be written the instant
//               something goes wrong — the tab may be about to die, and core
//               rebuilds the quale 250 ms after a lost GL context — so they
//               cannot wait for a transaction:
//                 loading   the fragment now on its first frames. Cleared once
//                           it has drawn for a while, or on a clean exit. Still
//                           there at the next start = it took the tab (or the
//                           GPU) with it.
//                 suspect   fragments that did that. Never loaded by
//                           themselves again; the panel offers "try again".
//                 proven    fragments that have run clean for a minute. One
//                           lost context is not held against them (a laptop
//                           waking up resets the GPU under anything).
//
// The marks are plain functions over a storage object, so
// scripts/check-qualia-shade.mjs runs them against a fake one.

import { cleanKnobs } from './knobs.js';
import { detectDialect, MAX_SOURCE } from './dialect.js';

const NS = 'voidstar.qualia.shade';
const K_LOADING = `${NS}.loading`;
const K_SUSPECT = `${NS}.suspect`;
const K_PROVEN  = `${NS}.proven`;
const K_LOSS    = `${NS}.loss`;

/** Two losses of the same proven fragment within this long: it is the fragment. */
export const LOSS_WINDOW_MS = 60_000;

export const CHANNEL_KINDS = ['noise', 'grey', 'audio', 'camera', 'none'];
export const DEFAULT_CHANNELS = ['noise', 'noise', 'noise', 'noise'];

/**
 * The blame marks over a storage (localStorage, or a stand-in).
 * Every call is synchronous and never throws.
 */
export function makeMarks(storage) {
  const read = (key) => {
    try { const v = JSON.parse(storage.getItem(key)); return v && typeof v === 'object' ? v : {}; }
    catch { return {}; }
  };
  const write = (key, obj) => { try { storage.setItem(key, JSON.stringify(obj)); } catch { /* full or private: the marks are lost, nothing else */ } };
  const raw = (key) => { try { return storage.getItem(key) || ''; } catch { return ''; } };
  const drop = (key) => { try { storage.removeItem(key); } catch { /* same */ } };

  const api = {
    /** A fragment is about to draw its first frames. */
    beginLoad(name) { if (name) { try { storage.setItem(K_LOADING, name); } catch { /* same */ } } },
    /** It drew them (or was put away in good order). */
    endLoad(name) { if (!name || raw(K_LOADING) === name) drop(K_LOADING); },
    /**
     * At start: the fragment that never got past its first frames last time,
     * now marked suspect; '' if the last exit was a clean one.
     */
    takeStale() {
      const name = raw(K_LOADING);
      if (!name) return '';
      drop(K_LOADING);
      api.markSuspect(name, 'it was loading when the page last died');
      return name;
    },
    isSuspect(name) { return !!name && Object.prototype.hasOwnProperty.call(read(K_SUSPECT), name); },
    whySuspect(name) { return read(K_SUSPECT)[name] || ''; },
    markSuspect(name, why) {
      if (!name) return;
      const all = read(K_SUSPECT);
      all[name] = String(why || 'it misbehaved');
      write(K_SUSPECT, all);
    },
    clearSuspect(name) {
      const all = read(K_SUSPECT);
      if (name in all) { delete all[name]; write(K_SUSPECT, all); }
      const loss = read(K_LOSS);
      if (loss.name === name) drop(K_LOSS);
    },
    isProven(name) { return !!name && read(K_PROVEN)[name] === 1; },
    prove(name) {
      if (!name) return;
      const all = read(K_PROVEN);
      if (all[name] !== 1) { all[name] = 1; write(K_PROVEN, all); }
    },
    /**
     * The GL context went while `name` was on stage. True if the fragment is
     * now suspect (and so must not be the one core's rebuild loads).
     */
    contextLost(name, nowMs) {
      if (!name) return false;
      const wasLoading = raw(K_LOADING) === name;
      if (wasLoading) drop(K_LOADING);
      if (wasLoading || !api.isProven(name)) {
        api.markSuspect(name, 'the graphics context was lost on its first run');
        return true;
      }
      const loss = read(K_LOSS);
      if (loss.name === name && nowMs - Number(loss.t) < LOSS_WINDOW_MS) {
        api.markSuspect(name, 'the graphics context was lost twice under it');
        drop(K_LOSS);
        return true;
      }
      write(K_LOSS, { name, t: nowMs });
      return false;
    },
    /** Its code changed: what the old code earned is not the new code's. */
    unprove(name) {
      const all = read(K_PROVEN);
      if (name in all) { delete all[name]; write(K_PROVEN, all); }
      if (read(K_LOSS).name === name) drop(K_LOSS);
    },
    /** A fragment was deleted or renamed: its marks go with it. */
    forget(name) {
      api.clearSuspect(name);
      const all = read(K_PROVEN);
      if (name in all) { delete all[name]; write(K_PROVEN, all); }
      if (raw(K_LOADING) === name) drop(K_LOADING);
    },
  };
  return api;
}

let _marks = null;
/** The marks over this page's localStorage. */
export function marks() {
  if (!_marks) {
    let storage;
    try { storage = globalThis.localStorage; } catch { storage = null; }
    _marks = makeMarks(storage || { getItem: () => null, setItem() {}, removeItem() {} });
  }
  return _marks;
}

// ── Records ────────────────────────────────────────────────────────────────

/** A name as the library keeps it: one line, no surprises in a file name or a pattern string. */
export function cleanName(s) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64);
}

/**
 * Anything that claims to be a fragment (a file, a Drive document, an old
 * record) as a record that can be trusted to have the right shape — or null.
 * The source is text and is only ever handed to the GLSL compiler.
 * @param {(id: string) => boolean} [isChannel]
 */
export function cleanRecord(raw, isChannel = () => true) {
  if (!raw || typeof raw !== 'object') return null;
  const source = typeof raw.source === 'string' ? raw.source.replace(/\r\n?/g, '\n') : '';
  if (!source.trim() || source.length > MAX_SOURCE) return null;
  const common = typeof raw.common === 'string' && raw.common.length <= MAX_SOURCE ? raw.common.replace(/\r\n?/g, '\n') : '';
  const name = cleanName(raw.name);
  if (!name) return null;
  const { dialect } = detectDialect(source);
  if (!dialect) return null;
  const channels = DEFAULT_CHANNELS.map((d, i) => {
    const c = Array.isArray(raw.channels) ? raw.channels[i] : null;
    return CHANNEL_KINDS.includes(c) ? c : d;
  });
  const knobs = cleanKnobs(source, raw.knobs, isChannel);
  const k = Array.isArray(raw.k) ? raw.k.slice(0, 8).map((v) => (Number.isFinite(v) ? Number(v) : null)) : [];
  const level = Number.isInteger(raw.level) && raw.level >= 0 && raw.level < 16 ? raw.level : null;
  return {
    format: 'qualia-fragment', v: 1,
    name, source, common, dialect, channels, knobs, k, level,
    credit: typeof raw.credit === 'string' ? raw.credit.slice(0, 400) : '',
    addedAt: Number.isFinite(raw.addedAt) ? raw.addedAt : Date.now(),
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}

// ── IndexedDB ──────────────────────────────────────────────────────────────

const DB_NAME = 'voidstar.qualia.fragments';
const DB_VERSION = 1;
const STORE = 'fragments';

let _dbPromise = null;
function openDb() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); }
    catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'name' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  _dbPromise.catch(() => { _dbPromise = null; });
  return _dbPromise;
}

function run(mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

// The library's names, kept in step with every read and write below, so a
// Strudel lane (qshade) can resolve a name synchronously on its hap. null
// until the library has been read once.
let known = null;

/** The saved fragments' names as last seen (sorted; [] before the first read). */
export function knownNames() { return known ? [...known].sort((a, b) => a.localeCompare(b)) : []; }

/** Read the library's names now (also fills knownNames()). */
export async function refreshNames() { await listFragments(); return knownNames(); }

/** Every saved fragment, by name. [] when storage is unavailable. */
export async function listFragments() {
  try {
    const all = await run('readonly', (s) => s.getAll());
    const list = (all || []).filter((r) => r && typeof r.name === 'string').sort((a, b) => a.name.localeCompare(b.name));
    known = new Set(list.map((r) => r.name));
    return list;
  } catch { return []; }
}

/** Save (or replace) a fragment. Resolves false if it could not be kept. */
export async function putFragment(record) {
  try { await run('readwrite', (s) => s.put(record)); (known ||= new Set()).add(record.name); return true; }
  catch (e) { console.warn('[qualia] shade: could not save the fragment', e); return false; }
}

export async function deleteFragment(name) {
  try { await run('readwrite', (s) => s.delete(name)); known?.delete(name); return true; }
  catch { return false; }
}

const BUILTIN_WORDS = new Set(['', 'builtin', 'built-in', 'default', 'none']);
const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * The library name a typed or patterned name means: exact, then any case,
 * then with spaces / underscores / punctuation ignored (so a mini-notation
 * token "8k_intro_sk8" finds "8k Intro - Sk8"), then a unique start, then a
 * unique part ("sk8"). '' for the built-in ("builtin", "default", ""). null
 * when nothing, or more than one, fits.
 * @param {string[]} names
 * @param {unknown} q
 * @returns {string|null}
 */
export function matchName(names, q) {
  const want = cleanName(q);
  if (BUILTIN_WORDS.has(want.toLowerCase()) && !names.includes(want)) return '';
  if (names.includes(want)) return want;
  const lower = want.toLowerCase();
  const ci = names.filter((n) => n.toLowerCase() === lower);
  if (ci.length === 1) return ci[0];
  const sq = squash(want);
  if (!sq) return null;
  for (const test of [(n) => n === sq, (n) => n.startsWith(sq), (n) => n.includes(sq)]) {
    const hit = names.filter((n) => test(squash(n)));
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return null;
  }
  return null;
}
