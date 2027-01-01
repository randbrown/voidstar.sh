// Shade — the paste box, the knob list and the fragment library, mounted under
// the auto-generated param panel (as the Video quale's playlist is).
//
// DOM only. It knows nothing of GL or of the library's storage: shade.js hands
// it callbacks, and is told what the performer did. Styles are inline because
// the page's scoped CSS does not reach elements made here.

import { scanKnobs, defaultRange } from './knobs.js';
import { detectDialect, creditFrom, KNOB_SLOTS } from './dialect.js';
import { CHANNEL_KINDS, DEFAULT_CHANNELS, cleanName } from './store.js';

const FIELD = 'background: var(--surface-2); border: 1px solid var(--border); border-radius: 4px; color: var(--text); font-family: var(--font-mono); font-size: 0.65rem; padding: 0.2rem 0.35rem; min-width: 0;';
const MUTED = 'font-size: 0.62rem; color: var(--muted); line-height: 1.4;';
const HEAD = 'font-size: 0.65rem; color: var(--muted); letter-spacing: 0.06em; text-transform: lowercase;';
const ROW = 'display: flex; gap: 0.3rem; align-items: center; flex-wrap: wrap;';

function el(tag, css, props) {
  const e = document.createElement(tag);
  if (css) e.style.cssText = css;
  if (props) Object.assign(e, props);
  return e;
}
function button(text, title, onClick) {
  const b = el('button', '', { type: 'button', className: 'qp-toggle', textContent: text, title: title || '' });
  b.addEventListener('click', onClick);
  return b;
}

/**
 * @param {Object} o
 * @param {HTMLElement} o.container
 * @param {string[]} o.channelIds   every modulation channel a knob may be routed from
 * @param {Object} o.on             what the performer does:
 *   compile(draft) → Promise<{ ok, message, knobs }>   build the draft and put it on stage
 *   retune(knobs)                                       ranges / routes changed (no rebuild)
 *   save(draft) → Promise<{ ok, message }>
 *   pick(name)                                          a library entry ('' = built-in)
 *   remove(name) · retry(name)
 *   exportDraft(draft) · importFile(file) → Promise<string>
 *   driveSave() → Promise<string> · driveLoad() → Promise<string>
 */
export function buildPanel({ container, channelIds, on }) {
  const root = el('div', 'grid-column: 1 / -1; display: flex; flex-direction: column; gap: 0.4rem; margin-top: 0.35rem; padding-top: 0.45rem; border-top: 1px dashed var(--border);');
  root.className = 'qp-shade-panel';

  // What is in the boxes. `knobs` are the ticked ones: { name, kind, value, slot, min, max, routes }.
  const draft = { name: '', source: '', common: '', credit: '', channels: [...DEFAULT_CHANNELS], knobs: [] };
  let busy = false;

  // ── Status ───────────────────────────────────────────────────────────────
  const status = el('div', 'font-size: 0.65rem; font-family: var(--font-mono); white-space: pre-wrap; word-break: break-word; line-height: 1.4; color: var(--muted);');
  root.appendChild(status);
  function setStatus(text, kind = '') {
    status.textContent = text || '';
    status.style.color = kind === 'error' ? 'var(--pink)' : kind === 'ok' ? 'var(--cyan)' : 'var(--muted)';
  }
  // The size the fragment is being drawn at: what it costs on this machine.
  const meter = el('div', 'font-size: 0.6rem; font-family: var(--font-mono); color: var(--muted);');
  meter.className = 'qp-shade-meter';
  root.appendChild(meter);
  function setMeter(text) { meter.textContent = text || ''; }

  // ── Library ──────────────────────────────────────────────────────────────
  root.appendChild(el('div', HEAD, { textContent: 'fragments' }));
  const libRow = el('div', ROW);
  const libSelect = el('select', FIELD + ' flex: 1;', { title: 'Saved fragments. Picking one puts it on stage.' });
  const retryBtn = button('try again', 'This fragment took the page or the graphics context down last time. Load it anyway.', () => on.retry(libSelect.value));
  retryBtn.style.display = 'none';
  const delBtn = button('delete', 'Delete this fragment from the library', () => {
    const name = libSelect.value;
    if (name && confirm(`Delete the fragment "${name}"?`)) on.remove(name);
  });
  libRow.append(libSelect, retryBtn, delBtn);
  root.appendChild(libRow);
  let suspects = new Set();
  const refreshLibButtons = () => {
    retryBtn.style.display = suspects.has(libSelect.value) ? '' : 'none';
    delBtn.style.display = libSelect.value ? '' : 'none';
  };
  libSelect.addEventListener('change', () => { refreshLibButtons(); on.pick(libSelect.value); });
  function setLibrary(names, current, suspectNames) {
    suspects = new Set(suspectNames || []);
    libSelect.textContent = '';
    libSelect.appendChild(el('option', '', { value: '', textContent: '(built-in) lattice' }));
    for (const n of names) {
      libSelect.appendChild(el('option', '', { value: n, textContent: suspects.has(n) ? `⚠ ${n}` : n }));
    }
    libSelect.value = names.includes(current) ? current : '';
    refreshLibButtons();
  }

  // ── Paste ────────────────────────────────────────────────────────────────
  root.appendChild(el('div', HEAD, { textContent: 'paste a fragment' }));
  const nameRow = el('div', ROW);
  const nameInput = el('input', FIELD + ' flex: 1;', { type: 'text', placeholder: 'name (to save it)', maxLength: 64, spellcheck: false });
  nameRow.append(nameInput);
  root.appendChild(nameRow);
  const TA = FIELD + ' width: 100%; box-sizing: border-box; resize: vertical; white-space: pre; tab-size: 2; line-height: 1.35;';
  const srcArea = el('textarea', TA + ' min-height: 7rem;', {
    placeholder: 'Shadertoy "Image" tab (mainImage), or a GLSL Sandbox / Book of Shaders fragment (main + gl_FragColor)',
    spellcheck: false, wrap: 'off',
  });
  srcArea.setAttribute('autocapitalize', 'off');
  srcArea.setAttribute('autocorrect', 'off');
  root.appendChild(srcArea);
  const commonWrap = el('details', MUTED);
  commonWrap.appendChild(el('summary', 'cursor: pointer;', { textContent: 'common tab (optional)' }));
  const commonArea = el('textarea', TA + ' min-height: 4rem; margin-top: 0.25rem;', { placeholder: 'Shadertoy "Common" tab, if the shader has one', spellcheck: false, wrap: 'off' });
  commonWrap.appendChild(commonArea);
  root.appendChild(commonWrap);
  const creditInput = el('input', FIELD, { type: 'text', placeholder: 'credit / licence / link (kept with the fragment)', maxLength: 400, spellcheck: false });
  root.appendChild(creditInput);
  // What this panel last put in the credit box: while the box still holds it,
  // the performer has not typed a credit of their own.
  let shownCredit = '';
  const putCredit = (text) => { shownCredit = text || ''; creditInput.value = shownCredit; };

  const actRow = el('div', ROW);
  const compileBtn = button('compile', 'Build this fragment and put it on stage (the one on stage stays until it is ready)', () => compile());
  const saveBtn = button('save', 'Compile, and keep it in the library under its name', () => save());
  actRow.append(compileBtn, saveBtn);
  root.appendChild(actRow);

  // ── Channels ─────────────────────────────────────────────────────────────
  const chanRow = el('div', ROW + ' ' + MUTED);
  chanRow.appendChild(el('span', '', { textContent: 'iChannel' }));
  const chanSelects = [];
  for (let i = 0; i < 4; i++) {
    const s = el('select', FIELD, { title: `What iChannel${i} holds. noise / grey: generated textures · audio: spectrum + waveform (512×2) · camera: the live camera` });
    for (const k of CHANNEL_KINDS) s.appendChild(el('option', '', { value: k, textContent: `${i}: ${k}` }));
    s.addEventListener('change', () => { draft.channels[i] = s.value; on.retune(draft.knobs, draft.channels); });
    chanSelects.push(s);
    chanRow.appendChild(s);
  }
  root.appendChild(chanRow);

  // ── Knobs ────────────────────────────────────────────────────────────────
  root.appendChild(el('div', HEAD, { textContent: 'knobs (the fragment\u2019s own constants)' }));
  const knobList = el('div', 'display: flex; flex-direction: column; gap: 0.22rem; max-height: 14rem; overflow-y: auto;');
  root.appendChild(knobList);

  function freeSlot() {
    const used = new Set(draft.knobs.map((k) => k.slot));
    for (let s = 0; s < KNOB_SLOTS; s++) if (!used.has(s)) return s;
    return -1;
  }

  function renderKnobs() {
    knobList.textContent = '';
    const found = detectDialect(draft.source).dialect ? scanKnobs(draft.source) : [];
    if (!found.length) {
      knobList.appendChild(el('div', MUTED, { textContent: draft.source.trim() ? 'no named constants found in this fragment' : '' }));
      return;
    }
    // The ticked ones first, then what could be, then what cannot.
    const ticked = new Map(draft.knobs.map((k) => [k.name, k]));
    found.sort((a, b) => (ticked.has(b.name) - ticked.has(a.name)) || (b.ok - a.ok) || (a.line - b.line));
    for (const c of found) {
      const k = ticked.get(c.name);
      const row = el('div', 'display: flex; flex-direction: column; gap: 0.15rem; padding: 0.15rem 0; border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent);');
      const head = el('label', ROW + ' font-size: 0.65rem; font-family: var(--font-mono); ' + (c.ok ? 'color: var(--text);' : 'color: var(--muted);'));
      const box = el('input', '', { type: 'checkbox', checked: !!k, disabled: !c.ok });
      box.addEventListener('change', () => {
        if (box.checked) {
          const slot = freeSlot();
          if (slot < 0) { box.checked = false; setStatus(`all ${KNOB_SLOTS} knob slots are taken`, 'error'); return; }
          draft.knobs.push({ name: c.name, kind: c.kind, value: c.value, slot, ...defaultRange(c.value, c.kind), routes: [] });
        } else {
          draft.knobs = draft.knobs.filter((x) => x.name !== c.name);
        }
        compile();       // handing a constant over (or back) rewrites the source
      });
      head.append(box, el('span', '', { textContent: k ? `k${k.slot + 1} · ${c.name}` : c.name }),
        el('span', 'color: var(--muted);', { textContent: c.ok ? `= ${c.value}${c.kind === 'int' ? ' (int)' : ''}` : `— ${c.why}` }));
      row.appendChild(head);
      if (k) row.appendChild(knobTuning(k));
      knobList.appendChild(row);
    }
  }

  function knobTuning(k) {
    const line = el('div', ROW + ' ' + MUTED + ' padding-left: 1.2rem;');
    const num = (value, title, apply) => {
      const i = el('input', FIELD + ' width: 4.2rem;', { type: 'number', value: String(value), step: 'any', title });
      i.addEventListener('change', () => { const v = Number(i.value); if (Number.isFinite(v)) { apply(v); on.retune(draft.knobs, draft.channels); } });
      return i;
    };
    line.append('from', num(k.min, 'the knob at 0', (v) => { k.min = k.kind === 'int' ? Math.round(v) : v; }),
      'to', num(k.max, 'the knob at 1', (v) => { k.max = k.kind === 'int' ? Math.round(v) : v; }));
    const pairs = [];
    for (let r = 0; r < 2; r++) {
      const route = k.routes[r] || { source: '', amount: 0.5 };
      const sel = el('select', FIELD + ' max-width: 8.5rem;', { title: 'A channel that moves this knob (added to the slider, in slot units: 1 = the whole range)' });
      sel.appendChild(el('option', '', { value: '', textContent: r === 0 ? 'route…' : '+ route…' }));
      for (const id of channelIds) sel.appendChild(el('option', '', { value: id, textContent: id }));
      sel.value = route.source;
      const amt = el('input', FIELD + ' width: 3.6rem;', { type: 'number', value: String(route.amount), step: '0.05', min: '-4', max: '4', title: 'amount (negative turns it round)' });
      const apply = () => {
        const routes = [];
        for (const [s, a] of pairs) if (s.value && Number(a.value)) routes.push({ source: s.value, amount: Number(a.value) });
        k.routes = routes;
        on.retune(draft.knobs, draft.channels);
      };
      sel.addEventListener('change', apply);
      amt.addEventListener('change', apply);
      pairs.push([sel, amt]);
      line.append(sel, '×', amt);
    }
    return line;
  }

  // ── Files and Drive ──────────────────────────────────────────────────────
  const ioRow = el('div', ROW);
  const fileInput = el('input', 'display: none;', { type: 'file', accept: '.json,application/json' });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (f) setStatus(await on.importFile(f));
  });
  const driveStat = el('span', MUTED);
  ioRow.append(
    button('export', 'Download this fragment (source, knobs, credit) as a JSON file', () => { readBoxes(); on.exportDraft(snapshot()); }),
    button('import', 'Add a fragment from a JSON file to the library', () => fileInput.click()),
    fileInput,
    button('↑ drive', 'Save the library to your Google Drive (voidstar_qualia/fragments)', async () => { driveStat.textContent = 'saving…'; driveStat.textContent = await on.driveSave(); }),
    button('↓ drive', 'Add the fragments saved in your Google Drive to the library', async () => { driveStat.textContent = 'loading…'; driveStat.textContent = await on.driveLoad(); }),
    driveStat,
  );
  root.appendChild(ioRow);

  const hint = el('div', MUTED);
  hint.innerHTML =
    'One-tab shaders only for now (no Buffer A–D). Shadertoy\u2019s own textures are not here: ' +
    '<em>noise</em> stands in for them. Try a fragment off stage first — what it costs is only known once it runs; ' +
    '<em>detail</em> finds the size this machine can hold. ' +
    'Most Shadertoy code is <strong>CC BY-NC-SA</strong> unless its author says otherwise: keep the credit, and mind the NC.';
  root.appendChild(hint);

  // ── Draft in, draft out ──────────────────────────────────────────────────
  function readBoxes() {
    // The credit belongs to the text. A different opening comment is a
    // different fragment: its credit takes the place of the last one's, unless
    // the performer typed over that.
    const was = creditFrom(draft.source), now = creditFrom(srcArea.value);
    if (now !== was && creditInput.value.trim() === shownCredit) putCredit(now);
    draft.name = cleanName(nameInput.value);
    draft.source = srcArea.value;
    draft.common = commonArea.value;
    draft.credit = creditInput.value.trim();
    // A constant that is no longer in the text is no longer a knob.
    const can = new Set((detectDialect(draft.source).dialect ? scanKnobs(draft.source) : []).filter((k) => k.ok).map((k) => k.name));
    draft.knobs = draft.knobs.filter((k) => can.has(k.name));
  }
  const snapshot = () => ({
    name: draft.name, source: draft.source, common: draft.common, credit: draft.credit,
    channels: [...draft.channels],
    knobs: draft.knobs.map((k) => ({ ...k, routes: k.routes.map((r) => ({ ...r })) })),
  });

  async function act(fn) {
    if (busy) return;
    busy = true;
    compileBtn.disabled = saveBtn.disabled = true;
    try {
      readBoxes();
      const res = await fn(snapshot());
      if (res && Array.isArray(res.knobs)) draft.knobs = res.knobs.map((k) => ({ ...k, routes: (k.routes || []).map((r) => ({ ...r })) }));
      if (res && res.message) setStatus(res.message, res.ok ? 'ok' : 'error');
      renderKnobs();
    } finally {
      busy = false;
      compileBtn.disabled = saveBtn.disabled = false;
    }
  }
  const compile = () => act((d) => on.compile(d));
  const save = () => act((d) => {
    if (!d.name) return { ok: false, message: 'give it a name to save it' };
    return on.save(d);
  });

  /** Put a fragment in the boxes (the one now on stage, or one just imported). */
  function showRecord(rec) {
    draft.name = rec.name || '';
    draft.source = rec.source || '';
    draft.common = rec.common || '';
    draft.credit = rec.credit || '';
    draft.channels = DEFAULT_CHANNELS.map((d, i) => (rec.channels && rec.channels[i]) || d);
    draft.knobs = (rec.knobs || []).map((k) => ({ ...k, routes: (k.routes || []).map((r) => ({ ...r })) }));
    nameInput.value = draft.name;
    srcArea.value = draft.source;
    commonArea.value = draft.common;
    commonWrap.open = !!draft.common.trim();
    putCredit(draft.credit);
    chanSelects.forEach((s, i) => { s.value = draft.channels[i]; });
    renderKnobs();
  }

  // A whole fragment pasted over another is a new draft. It takes nothing from
  // the one it replaced: not its name (saving would overwrite that one with
  // other code), not its credit (another author's), not its knobs or channels.
  srcArea.addEventListener('paste', (ev) => {
    const whole = srcArea.selectionStart === 0 && srcArea.selectionEnd === srcArea.value.length;   // (an empty box too)
    if (!whole || !(ev.clipboardData?.getData('text') || '').trim()) return;
    setTimeout(() => {
      nameInput.value = '';
      putCredit(creditFrom(srcArea.value));
      draft.name = '';
      draft.source = srcArea.value;
      draft.credit = shownCredit;
      draft.knobs = [];
      draft.channels = [...DEFAULT_CHANNELS];
      chanSelects.forEach((s, i) => { s.value = draft.channels[i]; });
      renderKnobs();
      setStatus('pasted — press compile to put it on stage');
    }, 0);
  });

  container.appendChild(root);
  return {
    setStatus, setMeter, setLibrary, showRecord,
    destroy() { root.remove(); },
  };
}
