// JSDoc typedefs only — no runtime exports. Imported via `import('./types.js')`
// inside JSDoc `@type` annotations so editors (VSCode, etc.) get IntelliSense
// without us having to set up a TS toolchain.

/**
 * @typedef {Object} AudioBands
 * @property {number} bass    Smoothed [0,1] bass band (≈20–250 Hz).
 * @property {number} mids    Smoothed [0,1] mids band (≈250–4000 Hz).
 * @property {number} highs   Smoothed [0,1] highs band (≈4000–12000 Hz).
 * @property {number} total   Smoothed mean of the three bands.
 */

/**
 * @typedef {Object} AudioTransient
 * @property {boolean} active  Fired this frame.
 * @property {number}  pulse   Decaying [0,1] envelope; 1 on hit, fades exponentially.
 */

/**
 * @typedef {Object} AudioFrame
 * @property {AudioBands}      bands
 * @property {AudioTransient}  beat       Bass-driven beat detection (kick).
 * @property {AudioTransient}  mids       Mids-driven transient (snare / clap).
 * @property {AudioTransient}  highs      Highs-driven transient (hat / cymbal).
 * @property {number}          rms        Time-domain RMS [0,1].
 * @property {Uint8Array|null} spectrum   Frequency bins (analyser.getByteFrequencyData).
 * @property {Uint8Array|null} waveform   Time-domain bins (analyser.getByteTimeDomainData).
 */

/**
 * Normalized landmark in [0,1] field coordinates with a visibility/confidence flag.
 * @typedef {Object} Landmark
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} visibility   [0,1]
 */

/**
 * @typedef {Object} Person
 * @property {Landmark} head        MediaPipe LM 0 (nose).
 * @property {Landmark} neck        Synthesised: midpoint of shoulders.
 * @property {{l:Landmark,r:Landmark}} shoulders
 * @property {{l:Landmark,r:Landmark}} elbows
 * @property {{l:Landmark,r:Landmark}} wrists
 * @property {{l:Landmark,r:Landmark}} hips
 * @property {{l:Landmark,r:Landmark}} knees
 * @property {{l:Landmark,r:Landmark}} ankles
 * @property {Landmark[]} raw       Original 33-element MediaPipe array (for fx that want it).
 * @property {number} confidence    Mean visibility across the named joints.
 */

/**
 * @typedef {Object} PoseFrame
 * @property {Person[]} people
 * @property {number}   timestamp   performance.now() at detection.
 * @property {{t:number, landmarks:Array, handedness:Array}|null} [hands]
 *           Latest raw HandLandmarker result — only while gesture detection
 *           (horns 🤘) is enabled, else null.
 */

/**
 * @typedef {Object} QualiaField
 * @property {number} dt        Seconds since last frame, clamped.
 * @property {number} time      Seconds since core start.
 * @property {AudioFrame} audio
 * @property {PoseFrame}  pose
 * @property {Object<string,number|string|boolean>} params
 *           Per-frame *resolved* param values — base UI values with the
 *           active fx's modulators (audio + pose channels) applied. Read
 *           these directly; declarative modulation is already baked in.
 * @property {Object<string,number>} [channels]
 *           Snapshot of all named modulation channels for this frame
 *           (e.g. `audio.bass`, `pose.shoulderSpan`). Useful for fx /
 *           overlays that want to read a channel without going through
 *           a param. Populated by core.js, not user-mutable.
 */

/**
 * Declarative modulation entry on a numeric param. The engine resolves
 * `params.<id>` each frame as `base ⊕ source*amount` per modulator (in
 * declaration order). See modulation.js for the channel registry.
 *
 * @typedef {Object} ModulatorSpec
 * @property {string} source    Channel id, e.g. 'audio.bass', 'pose.head.x'.
 * @property {'add'|'mul'|'replace'} [mode]  Default 'mul'.
 * @property {number} [amount]  Strength multiplier on the channel value (default 1).
 *                              For 'mul', amount=0 is identity; for 'add', amount=0 is identity.
 *                              Audio modulators are additionally scaled by the fx's
 *                              `reactivity` param when present.
 */

/**
 * @typedef {Object} ParamRange
 * @property {string} id
 * @property {string} label
 * @property {'range'} type
 * @property {number} min
 * @property {number} max
 * @property {number} step
 * @property {number} default
 * @property {ModulatorSpec[]} [modulators]
 */
/**
 * @typedef {Object} ParamToggle
 * @property {string} id
 * @property {string} label
 * @property {'toggle'} type
 * @property {boolean} default
 * @property {boolean} [momentary]  A key rather than a state: `true` does
 *                              something once and the quale puts it back to
 *                              `false`. Audience phones show it as a button.
 */
/**
 * @typedef {Object} ParamSelect
 * @property {string} id
 * @property {string} label
 * @property {'select'} type
 * @property {string[]} options
 * @property {string} default
 */
/**
 * @typedef {Object} ParamText
 * @property {string} id
 * @property {string} label
 * @property {'text'} type
 * @property {string} [placeholder]
 * @property {string} default
 */
/**
 * Single-file picker. The value handed to onChange / persisted in `field.params`
 * is the live `File` object (not a string), so consumers can do their own
 * `URL.createObjectURL` and own the blob URL's lifetime. Files are session-only
 * — they don't round-trip through localStorage.
 *
 * @typedef {Object} ParamFile
 * @property {string} id
 * @property {string} label
 * @property {'file'} type
 * @property {string} [accept]    MIME / extension filter passed to <input accept>.
 * @property {null}   default     Always null; a File can't be a default.
 */
/** @typedef {ParamRange | ParamToggle | ParamSelect | ParamText | ParamFile} ParamSpec */

/**
 * @typedef {Object} QFXInstance
 * @property {(w:number, h:number, dpr:number) => void} resize
 * @property {(field:QualiaField) => void}              update
 * @property {() => void}                               render
 * @property {() => void}                               dispose
 */

/**
 * @typedef {Object} AutoPhaseSpec
 * @property {Array<Object<string, number|string|boolean>>} steps
 *           Ordered list of partial param dicts. The topbar `phase` button
 *           applies one step per AUTO_PHASE_SECONDS interval via
 *           core.setParam, so only the keys present in each step are
 *           overwritten — everything else the user dialed in stays. (The
 *           topbar `cycle` button, by contrast, swaps between qfx and is
 *           handled at the page level — it doesn't read this field.)
 */

/**
 * @typedef {Object} QFXModule
 * @property {string} id
 * @property {string} name
 * @property {'canvas2d'|'webgl2'|'three'} contextType
 * @property {ParamSpec[]} params
 * @property {Object<string, Object<string, number|string|boolean>>} [presets]
 * @property {AutoPhaseSpec} [autoPhase]
 *           Declares the topbar `phase` button's behaviour while this quale
 *           is active. Omit if the quale has nothing to phase through — the
 *           button reads "phase n/a" and is disabled.
 * @property {number} [maxDpr]
 *           Optional cap on devicePixelRatio for this quale, applied on top
 *           of the global DPR cap (default 1.5). Heavy fragment shaders
 *           (e.g. raymarchers) can declare 1.0 to halve fragment work on
 *           high-DPI screens. Lower wins. Only a quale that governs its own
 *           internal resolution should declare more than the global cap: it
 *           gets the finer canvas on small dense screens (up to 1080p's worth
 *           of pixels), unless the performer has set a cap.
 * @property {boolean} [autoPick]
 *           Set false to opt out of every AUTOMATIC picker — auto-cycle,
 *           randomQuale(), the audience vote ballot. Explicit selection
 *           (dropdown, quale(), next/prev) still reaches it. Default true.
 *           The `null` quale uses this so a blank screen never lands by
 *           surprise mid-set.
 * @property {boolean} [wantsHands]
 *           Set true if the quale reads the 21-point HandLandmarker result
 *           (`field.pose.hands`). While such a quale is active the page
 *           keeps the hand model armed exactly as the horns 🤘 toggle does
 *           (OR of the two — switching away releases it unless horns is
 *           on). Worker-only, best-effort: on the main-thread pose fallback
 *           or a failed model fetch, `field.pose.hands` simply stays null,
 *           so the quale must degrade (e.g. to pose fingertips 19-22).
 * @property {(canvas:HTMLCanvasElement, opts:{ gl?:WebGL2RenderingContext, ctx?:CanvasRenderingContext2D, renderer?:any, paramsContainer?:HTMLElement, applyPreset?:(name:string) => boolean, panel?:{ relabel:(id:string, text:string) => void, setHidden:(id:string, hidden:boolean) => void } }) => Promise<QFXInstance>|QFXInstance} create
 *           `paramsContainer` is the same DOM node the auto-generated param
 *           panel renders into. Quales with extra UI (file pickers, playlist
 *           editors) may append custom controls to it. Cleared on fx switch.
 *           `applyPreset(name)` mirrors the page's preset application path —
 *           updates all sliders + field.params atomically from the named
 *           factory preset. Returns false if no such preset exists.
 *           `panel.relabel(id, text)` / `panel.setHidden(id, hidden)` rename
 *           or hide a row of the auto-generated panel (the param id and its
 *           value are untouched) — for slots whose meaning changes, e.g.
 *           Shade's `k1…k8`.
 */

export {};
