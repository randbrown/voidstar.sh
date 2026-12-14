// QualiaMesh — the registry that wires fx plugins to the host. The page
// imports this, registers fx modules, then hands the registry to QualiaCore.

/** @typedef {import('./types.js').QFXModule} QFXModule */

// Retired quale ids → their current id. Ids are a public surface: they sit in
// saved Strudel buffers (`quale("gargantua_void")`), qualem documents, Drive
// backups and per-quale localStorage keys, so a rename keeps the old spelling
// resolving forever. mesh.get() follows this map; migrateQualeIds() moves the
// locally stored per-quale state across.
export const QUALE_ID_ALIASES = {
  gargantua_void:   'gargantua',
  'vintage-analog': 'vintage_analog',
  no_mans_land_2:   'no_mans_land',
};
/** Current id for a possibly-retired quale id (identity for anything else). */
export function canonQualeId(id) {
  return (typeof id === 'string' && Object.hasOwn(QUALE_ID_ALIASES, id)) ? QUALE_ID_ALIASES[id] : id;
}

/**
 * Move localStorage state keyed by a retired quale id onto its current id.
 * Runs every boot (a Drive restore can bring old keys back) and is a no-op
 * once nothing old is left. Never overwrites state already saved under the
 * new id. Call before anything reads settings.
 */
export function migrateQualeIds() {
  let ls;
  try { ls = globalThis.localStorage; } catch { return; }
  if (!ls) return;
  const NS = 'voidstar.qualia';
  const json = (k) => { try { return JSON.parse(ls.getItem(k)); } catch { return null; } };
  try {
    for (const [oldId, newId] of Object.entries(QUALE_ID_ALIASES)) {
      for (const suffix of ['params', 'modweights', 'presets']) {
        const from = `${NS}.fx.${oldId}.${suffix}`;
        const v = ls.getItem(from);
        if (v == null) continue;
        const to = `${NS}.fx.${newId}.${suffix}`;
        if (ls.getItem(to) == null) ls.setItem(to, v);
        ls.removeItem(from);
      }
    }
    // Last-active quale in the settings blob.
    const settings = json(`${NS}.settings`);
    if (settings && canonQualeId(settings.fxId) !== settings.fxId) {
      settings.fxId = canonQualeId(settings.fxId);
      ls.setItem(`${NS}.settings`, JSON.stringify(settings));
    }
    // Auto-cycle exclusions (array of ids).
    const excl = json(`${NS}.cyclePool.excluded`);
    if (Array.isArray(excl) && excl.some(id => canonQualeId(id) !== id)) {
      ls.setItem(`${NS}.cyclePool.excluded`, JSON.stringify([...new Set(excl.map(canonQualeId))]));
    }
    // Id-keyed maps: per-quale phase exclusions, per-quale fps memory.
    for (const key of [`${NS}.phasePool.excluded`, `${NS}.fxfps`]) {
      const map = json(key);
      if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
      let changed = false;
      for (const oldId of Object.keys(QUALE_ID_ALIASES)) {
        if (!(oldId in map)) continue;
        const newId = QUALE_ID_ALIASES[oldId];
        if (!(newId in map)) map[newId] = map[oldId];
        delete map[oldId];
        changed = true;
      }
      if (changed) ls.setItem(key, JSON.stringify(map));
    }
  } catch {}
}

export function createMesh() {
  /** @type {Map<string, QFXModule>} */
  const byId = new Map();
  /** @type {string[]} */
  const order = [];

  /** Register an fx module. Idempotent — re-registering replaces. */
  function register(mod) {
    if (!mod || !mod.id) throw new Error('register: missing module.id');
    if (!byId.has(mod.id)) order.push(mod.id);
    byId.set(mod.id, mod);
  }

  // Follows retired-id aliases, so stored / typed old ids still resolve; the
  // returned module's `.id` is always the current one.
  function get(id)  { return byId.get(id) || byId.get(canonQualeId(id)) || null; }
  function list()   { return order.map(id => byId.get(id)); }
  function ids()    { return [...order]; }
  function size()   { return order.length; }

  return { register, get, list, ids, size };
}
