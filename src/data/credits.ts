// Credits — the single source of truth for /credits (linked from the site
// footer and from the qualia diagnostics card).
//
// House rules:
//   · A quale's credit line is the AUTHOR'S OWN WORDING, verbatim — it also
//     lives in that fx file's header comment; keep the two in step.
//   · List only what the code can vouch for (an import, a CDN URL, a header
//     comment). Never guess an author or a licence — leave the field off.
//   · Photo credits are not repeated here; they come from src/data/press.ts.

export type Credit = {
  name: string;
  /** What it does here / who made it. */
  note: string;
  href?: string;
  license?: string;
};

/** Quales designed by someone other than Randy — credited as each asked. */
export const qualeCredits: { name: string; id: string; line: string; when: string }[] = [
  {
    name: 'Inner Speech',
    id: 'inner-speech',
    line: 'Inner Speech — design and implementation by Codex, for Randy / voidstar.sh.',
    when: 'December 2026',
  },
  {
    name: 'Thread',
    id: 'thread',
    line: 'Thread — designed by Claude (Anthropic) for voidstar.sh, at the invitation of Randy Brown.',
    when: 'December 2026',
  },
  {
    name: 'Wake',
    id: 'wake',
    line: 'Wake — designed by Claude (Anthropic) for voidstar.sh, at the invitation of Randy Brown.',
    when: 'October 2026',
  },
];

/** Work this instrument pays homage to or learned a technique from. */
export const homages: Credit[] = [
  {
    name: 'Vincent Belorgey (Kavinsky)',
    note: 'the Nightcall quale, the nightcall synthwave palette, the nightcall-eyes overlay and the liner-notes card are homages.',
  },
  {
    name: 'Andreas Gysin — “Meltdown”',
    note: 'the Code quale’s meltdown mode is after his self-melting syntax highlighter.',
  },
  {
    name: 'Slava Rybin (@rybinfx) — “Web crawlers”',
    note: 'the crawler layer is inspired by his eight-legged line creature. The walker is rebuilt from the documented technique: Ryan Juckett’s “Analytic Two-Bone IK in 2D” and adampog/literal-web-crawler.',
  },
  {
    name: 'Karl Friston',
    note: 'the Friston quale walks five threads of his research and the human brain mapping canon.',
  },
  {
    name: 'Emmons & Sho-Bud',
    note: 'the Iconism quale draws their pedal-steel fretboard inlays as a tribute.',
  },
  {
    name: 'Doom · Frogger',
    note: 'the arcade’s corridor and hopper games are homages.',
  },
];

/** Libraries and services the qualia instrument runs on. */
export const instrument: Credit[] = [
  { name: 'Strudel', note: 'the live-coding REPL and pattern engine — Felix Roos and contributors, in the TidalCycles lineage.', href: 'https://strudel.cc', license: 'AGPL-3.0' },
  { name: 'Hydra', note: 'the video synth behind the visuals — Olivia Jack.', href: 'https://hydra.ojack.xyz', license: 'AGPL-3.0' },
  { name: 'Tone.js', note: 'the sequencer’s clock and voices.', href: 'https://tonejs.github.io', license: 'MIT' },
  { name: 'three.js', note: '3D quales.', href: 'https://threejs.org', license: 'MIT' },
  { name: 'MediaPipe', note: 'pose, hand, face and object tracking models — Google.', href: 'https://ai.google.dev/edge/mediapipe', license: 'Apache-2.0' },
  { name: 'Neural Amp Modeler', note: 'the .nam capture format and WaveNet architecture the rig’s amp plays — Steven Atkinson. The inference kernel here is voidstar’s own.', href: 'https://www.neuralampmodeler.com' },
  { name: 'Signalsmith Stretch', note: 'time-stretch and pitch-hold for loops and the deck — Signalsmith Audio.', href: 'https://signalsmith-audio.co.uk/code/stretch/', license: 'MIT' },
  { name: 'tidal-drum-machines', note: 'the real_0 drum collection streams from this library (ritchse), indexed via dough-samples (Felix Roos).', href: 'https://github.com/ritchse/tidal-drum-machines' },
  { name: 'shabda', note: 'the spoken “voidstar” sample.', href: 'https://shabda.ndre.gr' },
  { name: 'Trystero', note: 'peer-to-peer transport for the audience mesh.', href: 'https://github.com/dmotz/trystero', license: 'MIT' },
  { name: 'node-qrcode', note: 'the join-the-set QR codes.', href: 'https://github.com/soldair/node-qrcode', license: 'MIT' },
  { name: 'ffmpeg.wasm · FFmpeg', note: 'MP3 stems, and the syzygy lab.', href: 'https://ffmpegwasm.netlify.app' },
  { name: 'fix-webm-duration', note: 'seekable WebM recordings.', href: 'https://github.com/yusitnikov/fix-webm-duration', license: 'MIT' },
];

/** The other labs and the site itself. */
export const site: Credit[] = [
  { name: 'ProseMirror · markdown-it', note: 'the mind app’s editor.', href: 'https://prosemirror.net', license: 'MIT' },
  { name: 'PDF.js', note: 'PDF reading in the mind app — Mozilla.', href: 'https://mozilla.github.io/pdf.js/', license: 'Apache-2.0' },
  { name: 'Tesseract.js · Transformers.js', note: 'image OCR and voice capture in the mind app.', href: 'https://tesseract.projectnaptha.com' },
  { name: 'Space Grotesk · JetBrains Mono · VT323', note: 'the typefaces — Florian Karsten, JetBrains, Peter Hull.', href: 'https://fonts.google.com', license: 'OFL' },
  { name: 'Astro', note: 'the site framework.', href: 'https://astro.build', license: 'MIT' },
  { name: 'Cloudflare Pages & Workers', note: 'hosting, and the audience-mesh relay.', href: 'https://pages.cloudflare.com' },
];
