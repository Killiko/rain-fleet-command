/**
 * ONE frame-pacing rule for every requestAnimationFrame loop.
 *
 * WHY. A 3D page left open in a window nobody is looking at still competes
 * for the GPU at the display rate. Every loop stops on `document.hidden`;
 * this also slows a loop down when the window is VISIBLE BUT NOT FOCUSED
 * (a second monitor, a tiled window behind the one in use).
 *
 * THE RULE (one place, so a loop cannot invent its own):
 *   hidden   -> no frame at all. The loop stops and restarts on
 *               visibilitychange (a loop that keeps asking for frames is told
 *               "no" here as well, so a missed event costs nothing).
 *   blur     -> about 10 fps (BLUR_FPS). `document.hasFocus()` is false.
 *   focused  -> every frame.
 *
 * USE. A loop makes ONE gate for itself (a gate remembers when its own loop
 * last drew, so two loops never starve each other) and asks it per callback:
 *
 *     const gate = frameGate();
 *     function tick(now) {
 *       if (!gate.shouldRender(now)) { raf = requestAnimationFrame(tick); return; }
 *       const dt = Math.min(elapsed, gate.dtCapS());   // a slow frame is not slow motion
 *       ...draw...
 *     }
 *
 * A tour (or any clock-driven motion) is advanced by the dt of the frames that
 * DID render, so it keeps its place across a hidden spell and runs at the same
 * speed, only coarser, on blur. Pure module: nothing runs at import, no
 * listener exists until `onChange` is used, `document` is read at call time
 * (a node rig swaps it freely).
 *
 * Opt out for a probe: `?blur_fps=0` (no cap); `?blur_fps=N` sets the cap.
 */

/** The cap while the window is visible but not focused. */
export const BLUR_FPS = 10;
/** rAF timestamps sit on vsync multiples; 100 ms must not round up to 117 ms. */
export const TOLERANCE_MS = 4;
/** Allow 10 microseconds of rounding slack for exact foreground periods. */
export const FOREGROUND_TOLERANCE_MS = 0.01;
/** The longest single step a loop integrates, focused (it was 0.1 s everywhere). */
export const BASE_DT_CAP_S = 0.1;

const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now() : Date.now());

/**
 * `?blur_fps=` -> the cap. 0 -> 0 (no cap); a number 1..60 -> that number;
 * absent or anything else -> BLUR_FPS. Pure.
 */
export function parseBlurFps(search) {
  const m = /[?&]blur_fps=([^&#]*)/.exec(String(search || ''));
  if (!m) return BLUR_FPS;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || m[1] === '') return BLUR_FPS;
  if (n === 0) return 0;
  return Math.min(60, Math.max(1, Math.round(n)));
}

/**
 * @param {{doc?: object, win?: object, blurFps?: number}} [opts] doc/win are
 *   injected by a rig; by default the globals, read at call time.
 */
export function createFramePacer(opts = {}) {
  const getDoc = () => opts.doc || (typeof document !== 'undefined' ? document : null);
  const getWin = () => opts.win || (typeof window !== 'undefined' ? window : null);
  const blurFps = opts.blurFps === undefined ? BLUR_FPS : opts.blurFps;

  const hidden = () => Boolean(getDoc()?.hidden);
  const focused = () => {
    const d = getDoc();
    if (!d || typeof d.hasFocus !== 'function') return true;   // cannot tell: never throttle
    try { return d.hasFocus() !== false; } catch { return true; }
  };
  /** 'hidden' | 'blur' | 'full' */
  const mode = () => (hidden() ? 'hidden' : (focused() ? 'full' : 'blur'));
  /** Minimum ms between two drawn frames in the current mode (0 = every frame). */
  const intervalMs = () => (mode() === 'blur' && blurFps > 0 ? 1000 / blurFps : 0);

  /** A gate per loop. */
  function gate({ targetFps = null } = {}) {
    let last = null;
    const gateIntervalMs = () => {
      const fps = typeof targetFps === 'function' ? targetFps() : targetFps;
      return Math.max(intervalMs(), Number.isFinite(fps) && fps > 0 ? 1000 / fps : 0);
    };
    return {
      /** May this callback draw? `now` is the rAF timestamp (default: clock). */
      shouldRender(now) {
        const t = Number.isFinite(now) ? now : nowMs();
        const m = mode();
        if (m === 'hidden') { last = null; return false; }
        const iv = gateIntervalMs();
        const cappedFocus = targetFps !== null && m === 'full';
        const tolerance = cappedFocus ? FOREGROUND_TOLERANCE_MS : TOLERANCE_MS;
        if (iv === 0 || last === null || t < last || t - last >= iv - tolerance) {
          // Count a tolerance-admitted boundary as a whole period. Keep the
          // high-refresh phase, clamped to the actual timestamp so rounding
          // cannot trigger the backwards-clock bypass on an early callback.
          // Legacy gates and the blur gate keep their old behavior.
          last = cappedFocus && iv > 0 && last !== null && t >= last
            ? Math.min(t, last + Math.floor((t - last + tolerance) / iv) * iv) : t;
          return true;
        }
        return false;
      },
      /** The longest step (s) a loop should integrate now: room for a skipped frame on blur. */
      dtCapS(baseS = BASE_DT_CAP_S) {
        const iv = gateIntervalMs();
        return iv > 0 ? Math.max(baseS, (iv * 2.5) / 1000) : baseS;
      },
      /** Forget the last drawn frame (the loop restarted). */
      reset() { last = null; },
    };
  }

  // -- mode-change notification (lazy: no listener until someone subscribes) --
  const subs = new Set();
  let attached = null;
  let reported = null;
  const onEvent = () => {
    const m = mode();
    if (m === reported) return;
    reported = m;
    for (const cb of [...subs]) { try { cb(m); } catch { /* one subscriber never starves the rest */ } }
  };
  function attach() {
    const d = getDoc(), w = getWin();
    attached = { d, w };
    reported = mode();
    d?.addEventListener?.('visibilitychange', onEvent);
    w?.addEventListener?.('focus', onEvent);
    w?.addEventListener?.('blur', onEvent);
  }
  function detach() {
    if (!attached) return;
    attached.d?.removeEventListener?.('visibilitychange', onEvent);
    attached.w?.removeEventListener?.('focus', onEvent);
    attached.w?.removeEventListener?.('blur', onEvent);
    attached = null;
  }
  /** Subscribe to mode changes; cb('hidden'|'blur'|'full'). Returns the unsubscribe. */
  function onChange(cb) {
    if (typeof cb !== 'function') return () => {};
    if (!subs.size) attach();
    subs.add(cb);
    return () => { subs.delete(cb); if (!subs.size) detach(); };
  }

  return { hidden, focused, mode, intervalMs, gate, onChange, blurFps };
}

let shared = null;
/** The page's one pacer (cap from `?blur_fps=`), built on first use. */
export function sharedPacer() {
  if (!shared) {
    const search = typeof location !== 'undefined' ? location.search : '';
    shared = createFramePacer({ blurFps: parseBlurFps(search) });
  }
  return shared;
}

/** A new gate for ONE loop on the shared pacer. */
export function frameGate(options) { return sharedPacer().gate(options); }
