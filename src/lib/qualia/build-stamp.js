// Build stamp — which commit this page's bundle came from. `__VOIDSTAR_BUNDLE__`
// is injected by Vite's `define` in astro.config.mjs at build time: the short
// git commit and its commit time. (Not `window.__VOIDSTAR_BUILD__`, the page
// stamp BaseLayout/qualia set for the console — same commit, different shape.) The rig and the tether remote compare stamps on connect (see
// compareBuilds in sync-protocol.js) so a phone running an old cached or
// preview-pinned copy of /lab/tether can't silently drive a newer rig with
// buttons missing.
//
// Outside a Vite build (the node check scripts) the global doesn't exist —
// fall back to an "unknown" stamp, which compares as unknown, never stale.

/* global __VOIDSTAR_BUNDLE__ */
export const BUILD = (typeof __VOIDSTAR_BUNDLE__ !== 'undefined' && __VOIDSTAR_BUNDLE__)
  || { id: 'dev', t: 0 };

/** Short human label: "abc1234 · 13 Dec, 16:05" (commit time). */
export function buildLabel(b = BUILD) {
  if (!b || !b.t) return String(b?.id || 'dev');
  const d = new Date(b.t);
  const when = d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `${String(b.id).slice(0, 7)} · ${when}`;
}
