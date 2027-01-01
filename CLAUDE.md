# CLAUDE.md

Agent guidance for this repo lives in **[`AGENTS.md`](AGENTS.md)** — read it first.

Quick map of the canonical docs:

- Tech stack, architecture & realtime budgets → [`docs/architecture.md`](docs/architecture.md)
- Creative / brand / aesthetic canon → [`docs/agent-reference.md`](docs/agent-reference.md)
- qualia fx module contract → [`src/lib/qualia/README.md`](src/lib/qualia/README.md)
- Audio engine (rig, neural amp, vox, mixer) → [`docs/audio-engine.md`](docs/audio-engine.md)
- Looper, sequencer & recording → [`docs/looper-and-sequencer.md`](docs/looper-and-sequencer.md)
- Sequencer kits & samples shared with Strudel → [`docs/samples.md`](docs/samples.md)
- Live coding (Strudel + Hydra) → [`docs/livecoding.md`](docs/livecoding.md)
- Qualia code API (`globalThis.qualia` + `quale`/`qset`/… pattern funcs) → [`docs/qualia-code-api.md`](docs/qualia-code-api.md)
- Audience entanglement & pose → [`docs/entanglement.md`](docs/entanglement.md)
- Hat tracking (colour-follow the performer's hat, `hat.*` channels, tip-of-the-hat gesture, hat glow) → [`docs/hat-tracking.md`](docs/hat-tracking.md)
- Cross-device playback sync (cycles/CPS) & tether phone remote → [`docs/playback-sync.md`](docs/playback-sync.md)
- Shade quale (pasted Shadertoy / GLSL Sandbox fragments: dialects, knobs, governor, blame marks) → [`docs/shade-quale.md`](docs/shade-quale.md)
- Qualia Google Drive sync (login, `voidstar_qualia` folder, per-component subfolders) → [`docs/qualia-drive-sync.md`](docs/qualia-drive-sync.md)
- Setlist app: data model, Drive backup/restore, chart-fallback tiers → [`docs/setlist-app.md`](docs/setlist-app.md)
- Mind app (notes/second-brain): store, editor, tasks-in-notes, Drive sync → [`docs/mind-app.md`](docs/mind-app.md)
- Syzygy lab (`/lab/syzygy`, audio ⇄ video alignment via ffmpeg.wasm) → [`docs/syzygy-lab.md`](docs/syzygy-lab.md)
- DOIO controller keymap (keystrokes + MIDI) → [`docs/doio-kb16-qualia-keymap.md`](docs/doio-kb16-qualia-keymap.md)
- Keeping the rig going lid-shut / screen-off → [`docs/headless-and-screen-off.md`](docs/headless-and-screen-off.md)
- Arcade design → [`plans/arcade-quale-plan.md`](plans/arcade-quale-plan.md)
- Crawler layer (the @rybinfx-inspired spider over any quale): research + design log → [`plans/crawler-layer-plan.md`](plans/crawler-layer-plan.md)
- Theming: wiring/tokens → [`docs/THEMES.md`](docs/THEMES.md) · designing a theme (UX brief) → [`docs/theming-guide.md`](docs/theming-guide.md)
- Refactor / perf / tech-debt backlog → [`plans/maintenance-backlog.md`](plans/maintenance-backlog.md)
