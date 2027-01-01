// The qualia lab's own source, as text, for the Code quale (fx/code.js).
//
// Kept in a module of its own so it becomes a separate chunk: code.js imports
// it dynamically on first activation. Vite resolves the glob at build time and
// inlines every file as a string — about 5 MB — which is why it must not sit in
// the main /qualia script. Self-reference is fine: this file is in there too.
const SOURCE_MODULES = import.meta.glob('../**/*.js', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Build a flat array of { text, file, header } line records, with file headers. */
export function buildSourceLines() {
  const out = [];
  const paths = Object.keys(SOURCE_MODULES).sort();
  for (const path of paths) {
    const src = SOURCE_MODULES[path];
    if (typeof src !== 'string') continue;
    const short = path.replace(/^\.\.\//, '');
    out.push({ text: `// ─── ${short} ───`.padEnd(80, '─'), file: short, header: true });
    const lines = src.split('\n');
    for (const line of lines) {
      out.push({ text: line, file: short, header: false });
    }
    out.push({ text: '', file: short, header: false });
  }
  return out;
}
