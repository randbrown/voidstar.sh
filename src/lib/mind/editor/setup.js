// mind editor assembly — EditorView factory with input rules, keymap,
// history, placeholder, and paste/drop file capture.

import { EditorState, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { EditorView, Decoration, DecorationSet } from 'prosemirror-view';
import { ReplaceStep } from 'prosemirror-transform';
import { keymap } from 'prosemirror-keymap';
import { history, undo, redo, undoDepth, redoDepth } from 'prosemirror-history';
import {
  baseKeymap, chainCommands, toggleMark, exitCode,
  newlineInCode, createParagraphNear, liftEmptyBlock, splitBlock,
} from 'prosemirror-commands';
import { splitListItem, liftListItem, sinkListItem } from 'prosemirror-schema-list';
import {
  inputRules, wrappingInputRule, textblockTypeInputRule,
  smartQuotes, emDash, ellipsis, InputRule,
} from 'prosemirror-inputrules';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { schema } from './schema.js';
import { parseMarkdown, serializeMarkdown } from './markdown.js';
import { TaskItemView, ImageView } from './nodeviews.js';
import { tokenize, matchRanges } from '../search-highlight.js';

function buildInputRules(opts = {}) {
  const rules = [...smartQuotes, ellipsis, emDash];
  // "[[": wikilink trigger — delete the brackets and open the note picker at
  // the cursor (views/editor.js supplies onWikiLink → its link-to-note modal),
  // so linking never leaves the keyboard.
  if (opts.onWikiLink) {
    rules.push(new InputRule(/\[\[$/, (state, match, start, end) => {
      setTimeout(() => { try { opts.onWikiLink(); } catch {} }, 0);
      return state.tr.delete(start, end);
    }));
  }
  rules.push(wrappingInputRule(/^\s*>\s$/, schema.nodes.blockquote));
  rules.push(wrappingInputRule(
    /^(\d+)\.\s$/, schema.nodes.ordered_list,
    (match) => ({ order: +match[1] }),
    (match, node) => node.childCount + node.attrs.order === +match[1],
  ));
  rules.push(wrappingInputRule(/^\s*([-+*])\s$/, schema.nodes.bullet_list));
  rules.push(textblockTypeInputRule(/^```$/, schema.nodes.code_block));
  rules.push(textblockTypeInputRule(
    new RegExp('^(#{1,6})\\s$'), schema.nodes.heading,
    (match) => ({ level: match[1].length }),
  ));
  // "[] " / "[x] " → task item. Inside a list_item it converts the item;
  // in a bare paragraph it wraps into bullet_list > task_item. Typing
  // "- [ ] " therefore works too: "- " wraps to a list first, then this.
  rules.push(new InputRule(/^\[([ xX])?\]\s$/, (state, match, start, end) => {
    const checked = (match[1] || ' ').toLowerCase() === 'x';
    const $from = state.selection.$from;
    if ($from.parent.type !== schema.nodes.paragraph) return null;
    const tr = state.tr.delete(start, end);
    const parent = $from.node(-1);
    if (parent.type === schema.nodes.list_item) {
      tr.setNodeMarkup($from.before(-1), schema.nodes.task_item, { checked, taskId: '' });
      return tr;
    }
    if (parent.type === schema.nodes.task_item) return null;
    const range = tr.selection.$from.blockRange();
    if (!range) return null;
    try {
      tr.wrap(range, [
        { type: schema.nodes.bullet_list },
        { type: schema.nodes.task_item, attrs: { checked, taskId: '' } },
      ]);
    } catch { return null; }
    return tr;
  }));
  return inputRules({ rules });
}

// Enter in a task item: split it, and reset the new item to an unchecked,
// id-less task (splitListItem copies attrs — a fresh task must not inherit
// the previous one's identity or done state).
function splitTaskItem(state, dispatch) {
  return splitListItem(schema.nodes.task_item)(state, dispatch && ((tr) => {
    const { $from } = tr.selection;
    const item = $from.node(-1);
    if (item?.type === schema.nodes.task_item && (item.attrs.checked || item.attrs.taskId)) {
      tr.setNodeMarkup($from.before(-1), null, { checked: false, taskId: '' });
    }
    dispatch(tr);
  }));
}

function buildKeymap() {
  const mod = {
    'Mod-z': undo,
    'Shift-Mod-z': redo,
    'Mod-y': redo,
    'Mod-b': toggleMark(schema.marks.strong),
    'Mod-i': toggleMark(schema.marks.em),
    'Mod-`': toggleMark(schema.marks.code),
    'Mod-Shift-x': toggleMark(schema.marks.strikethrough),
    // List splits first, then the stock Enter chain (the spread of mod over
    // baseKeymap replaces its Enter binding, so re-chain it here).
    Enter: chainCommands(
      splitTaskItem,
      splitListItem(schema.nodes.list_item),
      newlineInCode, createParagraphNear, liftEmptyBlock, splitBlock,
    ),
    'Shift-Enter': chainCommands(exitCode, (state, dispatch) => {
      if (dispatch) dispatch(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView());
      return true;
    }),
    Tab: chainCommands(
      sinkListItem(schema.nodes.task_item),
      sinkListItem(schema.nodes.list_item),
      () => true, // swallow Tab so focus never escapes the editor
    ),
    'Shift-Tab': chainCommands(
      liftListItem(schema.nodes.task_item),
      liftListItem(schema.nodes.list_item),
      () => true,
    ),
  };
  return keymap({ ...baseKeymap, ...mod });
}

const placeholderKey = new PluginKey('mn-placeholder');

function placeholderPlugin(text) {
  return new Plugin({
    key: placeholderKey,
    props: {
      decorations(state) {
        const { doc } = state;
        const empty = doc.childCount === 1
          && doc.firstChild.isTextblock
          && doc.firstChild.content.size === 0;
        if (!empty) return null;
        const deco = Decoration.node(0, doc.firstChild.nodeSize, {
          class: 'mn-editor-placeholder',
          'data-placeholder': text,
        });
        return DecorationSet.create(doc, [deco]);
      },
    },
  });
}

// ── Search-match highlighting (opened from a search result) ──
// A live decoration layer over the text matched by the search tokens. Set via
// a transaction meta ({ tokens }); recomputes as the doc changes so highlights
// stay aligned until explicitly cleared.
const searchKey = new PluginKey('mn-search');

function computeMatches(doc, tokens) {
  const matches = [];
  if (tokens && tokens.length) {
    doc.descendants((node, pos) => {
      if (!node.isText) return;
      for (const [s, e] of matchRanges(node.text || '', tokens)) {
        matches.push({ from: pos + s, to: pos + e });
      }
    });
  }
  return matches;
}

function searchDeco(doc, matches, active) {
  if (!matches.length) return DecorationSet.empty;
  return DecorationSet.create(doc,
    matches.map((m, i) => Decoration.inline(m.from, m.to,
      { class: i === active ? 'mn-search-hit mn-search-cur' : 'mn-search-hit' })));
}

function searchHighlightPlugin() {
  return new Plugin({
    key: searchKey,
    state: {
      init() { return { tokens: [], matches: [], active: -1, deco: DecorationSet.empty }; },
      apply(tr, prev) {
        const meta = tr.getMeta(searchKey);
        if (meta && 'tokens' in meta) {
          const tokens = meta.tokens || [];
          const matches = computeMatches(tr.doc, tokens);
          return { tokens, matches, active: -1, deco: searchDeco(tr.doc, matches, -1) };
        }
        if (meta && meta.active != null) {
          return { ...prev, active: meta.active, deco: searchDeco(tr.doc, prev.matches, meta.active) };
        }
        if (tr.docChanged && prev.tokens.length) {
          const matches = computeMatches(tr.doc, prev.tokens);
          return { tokens: prev.tokens, matches, active: -1, deco: searchDeco(tr.doc, matches, -1) };
        }
        return prev;
      },
    },
    props: {
      decorations(state) { return searchKey.getState(state).deco; },
    },
  });
}

// Bring a doc position into view without relying on the DOM selection.
// tr.scrollIntoView() is silently dropped by prosemirror-view whenever the
// browser selection lives outside the editor (scrollToSelection bails) — which
// is exactly the state after opening a note from a search hit or clicking the
// floating match bar's buttons, since neither focuses the editor. Measure the
// match's client rect and scroll the container directly instead.
function scrollMatchIntoView(view, pos) {
  let coords;
  try { coords = view.coordsAtPos(pos); } catch { return; }
  // Nearest scrollable ancestor; the mind page scrolls the document itself.
  let scroller = null;
  for (let el = view.dom.parentElement; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) {
      scroller = el;
      break;
    }
  }
  const box = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  // Clear of the sticky topbar + floating match bar above and the dock below.
  const pad = 90;
  if (coords.top >= box.top + pad && coords.bottom <= box.bottom - pad) return; // already in view
  const delta = coords.top - (box.top + (box.bottom - box.top) / 2);
  if (scroller) scroller.scrollTop += delta;
  else window.scrollBy(0, delta);
}

function fileCapturePlugin(onFiles) {
  return new Plugin({
    props: {
      handlePaste(view, event) {
        const files = [...(event.clipboardData?.files || [])];
        if (!files.length) return false;
        event.preventDefault();
        onFiles(files, view);
        return true;
      },
      handleDrop(view, event) {
        const files = [...(event.dataTransfer?.files || [])];
        if (!files.length) return false;
        event.preventDefault();
        onFiles(files, view);
        return true;
      },
    },
  });
}

// Put the caret at the END of multi-paragraph text committed by a keyboard.
//
// Android keyboards (Gboard's clipboard strip, voice typing, suggestion
// chips) don't fire a paste event — they commit the text through the IME, so
// ProseMirror learns about it by re-parsing the mutated DOM. When that text
// contains line breaks the parser splits it into paragraphs, but the caret it
// reads back was counted in characters: each "\n" is one character yet a
// paragraph boundary is two doc positions, so the caret lands one position
// short per line break — inside the last word/URL, further back the more
// lines were pasted. Typing then garbles the note. A real paste (meta
// `paste`), drop, undo/redo and programmatic edits are left alone; only a
// single text-bearing, multi-block insertion whose collapsed caret fell
// short of the inserted range's end is corrected.
function multiBlockInputCaretPlugin() {
  return new Plugin({
    appendTransaction(trs, _old, state) {
      if (trs.length !== 1) return null;
      const tr = trs[0];
      if (!tr.docChanged || tr.steps.length !== 1) return null;
      if (tr.getMeta('paste') || tr.getMeta('uiEvent') || tr.getMeta('history$')
        || tr.getMeta('addToHistory') === false) return null;
      const step = tr.steps[0];
      if (!(step instanceof ReplaceStep)) return null;
      const { slice } = step;
      if (!slice.openStart || slice.content.childCount < 2) return null;
      if (!slice.content.textBetween(0, slice.content.size, '', '')) return null; // a bare Enter
      const end = step.from + slice.size;
      const sel = state.selection;
      if (!sel.empty || sel.head <= step.from || sel.head >= end) return null;
      if (end > state.doc.content.size) return null;
      const $end = state.doc.resolve(end);
      if (!$end.parent.isTextblock) return null;
      return state.tr.setSelection(TextSelection.create(state.doc, end)).scrollIntoView();
    },
  });
}

// Create an editor bound to `mount`. Returns { view, getMarkdown, insertImage,
// insertText, insertRun, caretContext, destroy }. `onChange` fires on every doc change (caller
// debounces the actual save); `onFiles(files, view)` receives pasted/dropped
// files so the view layer can create attachments and insert image nodes.
export function createEditor(mount, { markdown = '', onChange, onFiles, onWikiLink, placeholder = 'write…' } = {}) {
  const state = EditorState.create({
    doc: parseMarkdown(markdown),
    plugins: [
      buildInputRules({ onWikiLink }),
      buildKeymap(),
      history(),
      dropCursor(),
      gapCursor(),
      placeholderPlugin(placeholder),
      searchHighlightPlugin(),
      fileCapturePlugin((files, view) => onFiles?.(files, view)),
      multiBlockInputCaretPlugin(),
    ],
  });

  const view = new EditorView(mount, {
    state,
    nodeViews: {
      task_item: (node, v, getPos) => new TaskItemView(node, v, getPos),
      image: (node) => new ImageView(node),
    },
    // Note links (#note/<id>) navigate on plain click; external links need
    // Ctrl/Cmd-click so ordinary editing around them stays possible.
    handleClick(v, pos, event) {
      const link = v.state.doc.resolve(pos).marks()
        .find(m => m.type === schema.marks.link);
      if (!link) return false;
      const href = link.attrs.href || '';
      if (href.startsWith('#note/')) {
        // Ctrl/Cmd-click a note link → new tab (cross-reference the linked
        // note beside this one); plain click navigates in place.
        if (event.ctrlKey || event.metaKey) {
          window.open(location.pathname + href, '_blank', 'noopener');
          return true;
        }
        location.hash = href;
        return true;
      }
      // Whitelist the protocols we open: a pasted-HTML link mark can carry a
      // javascript:/data: href in-session (markdown-it drops it on the next
      // reload, but it must not be clickable before then).
      if (!/^(https?:|mailto:)/i.test(href)) return false;
      if (event.ctrlKey || event.metaKey) { window.open(href, '_blank', 'noopener'); return true; }
      return false;
    },
    dispatchTransaction(tr) {
      const newState = view.state.apply(tr);
      view.updateState(newState);
      if (tr.docChanged) onChange?.();
    },
  });

  return {
    view,
    getMarkdown: () => serializeMarkdown(view.state.doc),
    insertImage(attachmentId, alt = '') {
      const node = schema.nodes.image.create({ src: `mn-attach://${attachmentId}`, alt });
      const tr = view.state.tr.replaceSelectionWith(node).scrollIntoView();
      view.dispatch(tr);
    },
    // Remove every inline image node pointing at this attachment — called when
    // an attachment is trashed so the body never keeps a dead mn-attach ref.
    // Returns true if anything was removed.
    removeImage(attachmentId) {
      const src = `mn-attach://${attachmentId}`;
      const spans = [];
      view.state.doc.descendants((node, pos) => {
        if (node.type === schema.nodes.image && node.attrs.src === src) {
          spans.push({ from: pos, to: pos + node.nodeSize });
        }
      });
      if (!spans.length) return false;
      let tr = view.state.tr;
      for (const s of spans.reverse()) tr = tr.delete(s.from, s.to); // last→first keeps positions valid
      view.dispatch(tr);
      return true;
    },
    insertText(text) {
      const tr = view.state.tr.insertText(text).scrollIntoView();
      view.dispatch(tr);
    },
    // Text either side of the caret within its own text block — lets a caller
    // (the datetime stamp) shape what it inserts by whether the cursor sits
    // mid-sentence or on a line of its own.
    caretContext() {
      const { $from } = view.state.selection;
      const parent = $from.parent;
      if (!parent || !parent.isTextblock) return { before: '', after: '' };
      return {
        before: parent.textBetween(0, $from.parentOffset, ' ', ' '),
        after: parent.textBetween($from.parentOffset, parent.content.size, ' ', ' '),
      };
    },
    // Insert `lead` + `text` + `trail` as one undoable step, with `text`
    // optionally carrying the strong mark. A caller can't get bold by typing
    // "**…**" — the markdown serializer escapes literal asterisks in a text
    // node — so the mark has to be applied here. The stored mark is cleared
    // afterwards so the next keystroke isn't bold too.
    insertRun({ lead = '', text = '', bold = false, trail = '' }) {
      const full = `${lead}${text}${trail}`;
      if (!full) return;
      const { from, to } = view.state.selection;
      let tr = view.state.tr.insertText(full, from, to);
      if (bold && text) {
        const start = from + lead.length;
        tr = tr.addMark(start, start + text.length, schema.marks.strong.create());
        tr = tr.removeStoredMark(schema.marks.strong);
      }
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    insertLink(label, href) {
      const node = schema.text(label, [schema.marks.link.create({ href })]);
      view.dispatch(view.state.tr.replaceSelectionWith(node, false).scrollIntoView());
    },
    // ── Undo / redo (surfaced as toolbar buttons; keymap still bound too) ──
    undo() { undo(view.state, view.dispatch); view.focus(); },
    redo() { redo(view.state, view.dispatch); view.focus(); },
    canUndo: () => undoDepth(view.state) > 0,
    canRedo: () => redoDepth(view.state) > 0,
    // Replace the whole document from a markdown string, as one undoable step
    // (used by "discard changes" to restore the note's opened-body).
    setMarkdown(md) {
      const doc = parseMarkdown(md);
      const { tr } = view.state;
      tr.replaceWith(0, view.state.doc.content.size, doc.content).scrollIntoView();
      view.dispatch(tr);
    },
    // ── Search-match highlighting ──
    setHighlight(query) {
      const tokens = tokenize(query);
      view.dispatch(view.state.tr.setMeta(searchKey, { tokens }));
      return searchKey.getState(view.state).matches.length;
    },
    clearHighlight() {
      view.dispatch(view.state.tr.setMeta(searchKey, { tokens: [] }));
    },
    matchCount() {
      return searchKey.getState(view.state).matches.length;
    },
    // Scroll match #index into view and mark it current (wraps; collapsed
    // caret, never a range, so a following keystroke inserts rather than
    // replacing the matched text). Works with the editor unfocused — the
    // match bar drives this without ever touching the editor.
    scrollToMatch(index) {
      const { matches } = searchKey.getState(view.state);
      if (!matches.length) return -1;
      const i = ((index % matches.length) + matches.length) % matches.length;
      const pos = matches[i].from;
      view.dispatch(view.state.tr
        .setSelection(TextSelection.create(view.state.doc, pos, pos))
        .setMeta(searchKey, { active: i }));
      scrollMatchIntoView(view, pos);
      return i;
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
