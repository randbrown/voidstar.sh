// Guardian — GL plumbing: programs that build without stalling the page, the
// render targets the frame is assembled in, images that load on the side, and
// the strip of numbers the shaders look things up in.
//
// Why a builder of its own: the world shaders are large, and asking a program
// for its link status before the driver is done blocks the main thread — the
// same thread that schedules the music. So a program is submitted and left
// alone until the driver says it is finished:
//   · with KHR_parallel_shader_compile the driver compiles off-thread and
//     answers "done yet?" without waiting; several programs build at once.
//   · without it (Firefox), a fence placed right behind the link tells when
//     the driver has got past it; programs then build one at a time.
// And "linked" is still not "can be drawn without a hitch": several backends
// finish their work only at a program's first draw. warm() spends that on a
// single pixel and reports back, again through a fence, when it is over.

import { makeUniformGetter } from '../../webgl.js';

/**
 * @param {WebGL2RenderingContext} gl
 * @param {{ tag?: string, quiet?: boolean, attribs?: string[] }} [opts]
 *   tag      whose builder this is, for the console
 *   quiet    say nothing when a shader does not build (the caller reads `e.log` and tells the performer itself)
 *   attribs  vertex attributes to pin to locations 0, 1, … before the link
 */
export function makeBuilder(gl, { tag = 'guardian', quiet = false, attribs = null } = {}) {
  // (asked for before the first shader is submitted: it is also what switches the off-thread compile on)
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  const DONE = ext ? ext.COMPLETION_STATUS_KHR : 0;
  const LIMIT = ext ? 4 : 1;
  const all = new Map();
  const queue = [];
  const active = [];
  const verts = new Map();       // vertex shaders are shared: source → shader
  let warming = null;

  function add(key, vertSrc, fragSrc) {
    const e = { key, vertSrc, fragSrc, state: 'queued', prog: null, fs: null, fence: null, U: null, t0: 0, ms: 0, warm: 0, warmMs: 0, log: '' };
    all.set(key, e);
    queue.push(e);
    return e;
  }

  function start(e) {
    let vs = verts.get(e.vertSrc);
    if (!vs) {
      vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vs, e.vertSrc);
      gl.compileShader(vs);
      verts.set(e.vertSrc, vs);
    }
    e.fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(e.fs, e.fragSrc);
    gl.compileShader(e.fs);
    e.prog = gl.createProgram();
    gl.attachShader(e.prog, vs);
    gl.attachShader(e.prog, e.fs);
    if (attribs) for (let i = 0; i < attribs.length; i++) gl.bindAttribLocation(e.prog, i, attribs[i]);
    gl.linkProgram(e.prog);
    // No status query here: asking is what blocks.
    e.fence = ext ? null : gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();                  // or the link may sit in the page's command buffer until the frame ends
    e.state = 'building';
    e.t0 = performance.now();
  }

  const passed = (fence, t0) => !fence || gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED || performance.now() - t0 > 20000;

  function settle(e) {
    const ok = gl.getProgramParameter(e.prog, gl.LINK_STATUS);
    if (!ok && gl.isContextLost()) return false;         // a lost context answers nothing; that is not a failed shader
    if (e.fence) { gl.deleteSync(e.fence); e.fence = null; }
    if (ok) {
      e.U = makeUniformGetter(gl, e.prog);
      e.state = 'ready';
    } else {
      const log = (gl.getShaderInfoLog(e.fs) || '') + (gl.getProgramInfoLog(e.prog) || '');
      e.log = log;
      if (!quiet) console.warn(`[${tag}] the "${e.key}" shader did not build; carrying on without it.\n${log.slice(0, 1200)}`);
      gl.deleteProgram(e.prog);
      e.prog = null;
      e.state = 'failed';
    }
    if (e.prog) gl.detachShader(e.prog, e.fs);
    gl.deleteShader(e.fs);
    e.fs = null;
    e.ms = performance.now() - e.t0;
    return true;
  }

  /** Advance the queue; call once a frame. True while anything is still building. */
  function pump() {
    let settled = false;
    for (let i = active.length - 1; i >= 0; i--) {
      const e = active[i];
      if (ext ? !gl.getProgramParameter(e.prog, DONE) : !passed(e.fence, e.t0)) continue;
      if (settle(e)) { active.splice(i, 1); settled = true; }
    }
    // (where a build holds the driver up, leave a frame's room between two of them, so the picture can move)
    while ((ext || !settled) && active.length < LIMIT && queue.length) {
      const e = queue.shift();
      start(e);
      active.push(e);
    }
    if (warming && passed(warming.fence, warming.t0)) {
      if (warming.fence) gl.deleteSync(warming.fence);
      warming.fence = null;
      warming.warm = 2;
      warming.warmMs = performance.now() - warming.t0;
      warming = null;
    }
    return active.length > 0;
  }

  /**
   * A built program's first draw, spent early. Call with the program's real
   * draw state set and its textures bound, in the target it will be used with;
   * `draw` issues the (one-pixel) draw. False if another warm-up is under way.
   */
  function warm(e, draw) {
    if (warming || !e || e.state !== 'ready' || e.warm) return false;
    e.warm = 1;
    e.t0 = performance.now();
    draw(e);
    e.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    warming = e;
    return true;
  }

  function dispose() {
    for (const e of all.values()) {
      if (e.fence) gl.deleteSync(e.fence);
      if (e.fs) gl.deleteShader(e.fs);
      if (e.prog) gl.deleteProgram(e.prog);
      e.fence = e.fs = e.prog = null;
      e.state = 'failed';
    }
    for (const vs of verts.values()) gl.deleteShader(vs);
    verts.clear();
    all.clear();
    queue.length = 0;
    active.length = 0;
    warming = null;
  }

  /** Forget one program, built or not, and free what it holds. */
  function drop(key) {
    const e = all.get(key);
    if (!e) return;
    if (e.fence) gl.deleteSync(e.fence);
    if (e.fs) gl.deleteShader(e.fs);
    if (e.prog) gl.deleteProgram(e.prog);
    e.fence = e.fs = e.prog = null;
    e.state = 'failed';
    all.delete(key);
    let i = queue.indexOf(e); if (i >= 0) queue.splice(i, 1);
    i = active.indexOf(e); if (i >= 0) active.splice(i, 1);
    if (warming === e) warming = null;
  }

  return {
    add, pump, warm, drop, dispose,
    get: (key) => all.get(key) || null,
    /** Linked (it may still hitch on its first draw). */
    ready: (key) => { const e = all.get(key); return !!e && e.state === 'ready'; },
    /** Linked and past its first draw. */
    warmed: (key) => { const e = all.get(key); return !!e && e.state === 'ready' && e.warm === 2; },
    failed: (key) => { const e = all.get(key); return !e || e.state === 'failed'; },
    /** Anything still to build or warm? */
    busy: () => active.length > 0 || queue.length > 0 || !!warming,
    /** True while a build holds the driver up (no off-thread compile): frames drawn now only queue behind it. */
    stalling: () => !ext && active.length > 0,
    parallel: !!ext,
  };
}

/**
 * Rows of numbers a shader looks up at a place it works out per pixel (a
 * bead's colour, a band of the spectrum), w to a row, as a texture that blends
 * between neighbours and goes round and round. Not as arrays of uniforms: an
 * array read at a computed place is written out in full at each of the hundreds
 * of places a world asks for a colour, and took most of the time its shader
 * took to build.
 */
export function makeStrip(gl, w, rows) {
  const data = new Float32Array(w * rows * 4);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, rows, 0, gl.RGBA, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return {
    tex, data,
    /** Fill a row with colours (three numbers each), over and over until it is full. */
    colours(row, from) {
      for (let i = 0, o = row * w * 4; i < w; i++, o += 4) {
        const k = (i * 3) % from.length;
        data[o] = from[k]; data[o + 1] = from[k + 1]; data[o + 2] = from[k + 2];
      }
    },
    /** Fill a row with single numbers. */
    values(row, from) { for (let i = 0, o = row * w * 4; i < w; i++, o += 4) data[o] = from[i]; },
    /** Hand the rows to the GPU, once they are filled. Leaves TEXTURE_2D unbound. */
    send() {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, rows, gl.RGBA, gl.FLOAT, data);
      gl.bindTexture(gl.TEXTURE_2D, null);
    },
    dispose() { gl.deleteTexture(tex); },
  };
}

/**
 * Render targets. Half-float where the context can render to it (so glints
 * and portal light can exceed 1 and bloom), 8-bit otherwise. A target may have
 * further pictures beside its colour (`more` of them), and a target may be
 * nothing but such a picture (`data`): 8 bits a channel whatever the context
 * can do, read texel by texel.
 */
export function makeTargets(gl) {
  let hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));

  function alloc(t, w, h) {
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    if (hdr && t.one) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.HALF_FLOAT, null);
    else if (hdr && !t.data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, t.data ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, t.data ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, t.wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, t.wrap);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    if (t.more.length) {
      const bufs = [gl.COLOR_ATTACHMENT0];
      for (let i = 0; i < t.more.length; i++) {
        gl.bindTexture(gl.TEXTURE_2D, t.more[i]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1 + i, gl.TEXTURE_2D, t.more[i], 0);
        bufs.push(gl.COLOR_ATTACHMENT1 + i);
      }
      gl.drawBuffers(bufs);
    }
    if (t.rbo) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, t.rbo);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.rbo);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    }
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  }

  /** (Re)size a target in place; clears it. */
  function size(t, w, h) {
    w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    if (t.w === w && t.h === h && t.ok && t.hdr === hdr) return t;
    let ok = alloc(t, w, h);
    if (!ok && hdr && t.one && !gl.isContextLost()) { t.one = false; ok = alloc(t, w, h); }     // a context that will only draw into all four channels
    if (!ok && hdr && !t.data && !gl.isContextLost()) { hdr = false; ok = alloc(t, w, h); }       // a context that refuses float targets after all
    t.w = w; t.h = h; t.ok = ok; t.hdr = hdr;
    if (ok) {
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return t;
  }

  function make({ depth = false, wrap = gl.CLAMP_TO_EDGE, more = 0, data = false, one = false } = {}) {
    return { tex: gl.createTexture(), data, one, more: Array.from({ length: more }, () => gl.createTexture()), fbo: gl.createFramebuffer(), rbo: depth ? gl.createRenderbuffer() : null, wrap, w: 0, h: 0, ok: false, hdr: false };
  }

  function free(t) {
    if (!t) return;
    gl.deleteFramebuffer(t.fbo);
    gl.deleteTexture(t.tex);
    for (const x of t.more) gl.deleteTexture(x);
    if (t.rbo) gl.deleteRenderbuffer(t.rbo);
    t.ok = false; t.w = t.h = 0;
  }

  return { make, size, free, isHdr: () => hdr };
}

/**
 * Images a world needs as textures (the Mahākāla mask, say). Nothing here
 * waits: load() returns at once, the decode happens off the main thread, and
 * pump() uploads at most one finished image per frame. Until an image is in,
 * blank() stands in for it: one clear pixel, so that a program which samples
 * the image can have its first draw at once and never waits on the network.
 */
export function makeImages(gl) {
  const all = new Map();
  let gone = false, clear = null;

  /** The stand-in for an image that has not arrived. Leaves TEXTURE_2D unbound. */
  function blank() {
    if (clear || gone) return clear;
    clear = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, clear);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return clear;
  }

  /**
   * opts: { mips = true, wrap = CLAMP_TO_EDGE }. Returns the image's record
   * ({ state: 'loading' | 'decoded' | 'ready' | 'failed', tex, w, h }), which is filled in as it arrives.
   */
  function load(key, url, opts = {}) {
    if (all.has(key)) return all.get(key);
    const it = { key, state: 'loading', tex: null, bitmap: null, w: 0, h: 0, mips: opts.mips !== false, wrap: opts.wrap || gl.CLAMP_TO_EDGE };
    all.set(key, it);
    fetch(url)
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      // straight alpha, untouched colour: the art carries data in its channels
      .then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      .then((bm) => {
        if (gone) { bm.close(); return; }
        it.bitmap = bm;
        it.state = 'decoded';
      })
      .catch((err) => {
        it.state = 'failed';
        if (!gone) console.warn(`[guardian] the image "${key}" did not load; carrying on without it.`, err);
      });
    return it;
  }

  /** Upload one decoded image, if there is one; call once a frame. Leaves TEXTURE_2D unbound. */
  function pump() {
    for (const it of all.values()) {
      if (it.state !== 'decoded') continue;
      const bm = it.bitmap;
      it.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, it.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bm);
      it.w = bm.width; it.h = bm.height;
      if (it.mips) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, it.mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, it.wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, it.wrap);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);     // back as other fx expect it
      bm.close();
      it.bitmap = null;
      it.state = 'ready';
      return true;
    }
    return false;
  }

  function dispose() {
    gone = true;
    for (const it of all.values()) {
      if (it.tex) gl.deleteTexture(it.tex);
      if (it.bitmap) it.bitmap.close();
      it.tex = it.bitmap = null;
      it.state = 'failed';
    }
    all.clear();
    if (clear) gl.deleteTexture(clear);
    clear = null;
  }

  return {
    load, pump, dispose, blank,
    get: (key) => all.get(key) || null,
    ready: (key) => { const it = all.get(key); return !!it && it.state === 'ready'; },
    failed: (key) => { const it = all.get(key); return !it || it.state === 'failed'; },
    busy: () => { for (const it of all.values()) if (it.state === 'loading' || it.state === 'decoded') return true; return false; },
  };
}
