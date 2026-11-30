// view_loom.js -- THE LOOM.
//
// Every file is a place across the loom; every mind is one thread, and time runs down the cloth.
// A thread hangs where its mind is working and crosses over when the mind moves to another file,
// the file's name written at the turn. Two minds in one file are two threads in one place: where
// they meet there is a knot. The cloth that grows downward is the session's work.

const WIDTH = 300;
const PLACES = 24;            // places across the loom a file can hang
const HEIGHT = 136;
const SPEED = 2.4;            // units a second the cloth runs down
const LOOM_Z = -240;
const SEGMENT_CAP = 9000;

export const view = {
  id: 'loom',
  label: 'The loom',
  blurb: 'Each mind is a thread, each file a place across the loom; where two minds touch one file their threads knot.',
  create(ctx) {
    const { M, THREE } = ctx;
    const state = new Map();              // mind key -> { moves: [{ t, x }], named, home }
    let lines = null;
    const top = HEIGHT / 2;
    function hash(text) {
      let h = 2166136261;
      for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
      return h >>> 0;
    }
    const placeOf = path => ((hash(M.shortPath(path)) % PLACES) / (PLACES - 1) - 0.5) * WIDTH;
    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { moves: [], named: -1e9, home: ((ctx.slotOf(mind.key) % PLACES) / (PLACES - 1) - 0.5) * WIDTH * 0.8 }; state.set(mind.key, s); }
      return s;
    }
    function build() {
      if (lines || !ctx.scene) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SEGMENT_CAP * 6), 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(SEGMENT_CAP * 6), 3));
      lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, fog: false, depthWrite: false }));
      lines.frustumCulled = false;
      ctx.scene.add(lines);
    }
    const where = s => (s.moves.length ? s.moves[s.moves.length - 1].x : s.home);
    return {
      ground: false,
      enter() { build(); if (lines) lines.visible = true; ctx.caption('The loom · a thread is a mind, a place across is a file · where two threads meet, two minds are in one file'); },
      leave() { if (lines) lines.visible = false; state.clear(); },
      rows(mind, rows, line, call) {
        if (!call || !call.file) return;
        const s = of(mind);
        const T = ctx.T();
        const x = placeOf(call.file);
        if (where(s) === x && s.moves.length) return;       // still in the same file
        s.moves.push({ t: T, x });
        if (s.moves.length > 300) s.moves.shift();
        const palette = ctx.palette();
        // the file's name is written at the turn and rides down with the cloth
        ctx.line(mind, call.file.split('/').pop(), x + 3, top, LOOM_Z, 1.7, M.agentInk(mind.info, palette, 0.05, 0.95), HEIGHT / SPEED - 1.5,
          { typed: 0.01, align: 0, mode: 5, speed: SPEED });
        for (const other of ctx.minds.values()) {
          const o = other.key === mind.key ? null : state.get(other.key);
          if (o && o.moves.length && where(o) === x) {
            ctx.line(mind, '✦', x, top, LOOM_Z, 4.2, M.relativeInk(0, 0.2, 0.3, 1), HEIGHT / SPEED - 1.5, { typed: 0, mode: 5, speed: SPEED });
            break;
          }
        }
      },
      frame() {
        const T = ctx.T();
        const palette = ctx.palette();
        let n = 0;
        const position = lines ? lines.geometry.getAttribute('position').array : null;
        const colour = lines ? lines.geometry.getAttribute('color').array : null;
        const segment = (x1, y1, x2, y2, rgb) => {
          if (!position || n >= SEGMENT_CAP) return;
          const p = n * 6;
          position[p] = x1; position[p + 1] = y1; position[p + 2] = LOOM_Z; position[p + 3] = x2; position[p + 4] = y2; position[p + 5] = LOOM_Z;
          colour[p] = rgb[0]; colour[p + 1] = rgb[1]; colour[p + 2] = rgb[2]; colour[p + 3] = rgb[0]; colour[p + 4] = rgb[1]; colour[p + 5] = rgb[2];
          n += 1;
        };
        for (const mind of ctx.minds.values()) {
          const s = of(mind);
          if (T - s.named > 5) {
            s.named = T;
            ctx.line(mind, mind.info.name, where(s), top + 4, LOOM_Z, 1.6, M.agentInk(mind.info, palette, 0.14, 1), 5.6, { typed: 0 });
          }
          while (s.moves.length > 1 && top - (T - s.moves[1].t) * SPEED < -top) s.moves.shift();      // woven off the bottom
          const rgb = M.agentRgb(mind.info, palette);
          // from the present (the top) back through each move: straight down, then across at the move
          let y = top, x = where(s);
          for (let m = s.moves.length - 1; m >= 0; m -= 1) {
            const at = Math.max(-top, top - (T - s.moves[m].t) * SPEED);
            segment(x, y, x, at, rgb);
            const before = m > 0 ? s.moves[m - 1].x : s.home;
            segment(x, at, before, at - 2.4, rgb);
            x = before; y = at - 2.4;
            if (y <= -top) break;
          }
          if (y > -top) segment(x, y, x, -top, rgb);
        }
        if (lines) {
          lines.geometry.getAttribute('position').needsUpdate = true;
          lines.geometry.getAttribute('color').needsUpdate = true;
          lines.geometry.setDrawRange(0, n * 2);
        }
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        return { x: Math.sin(now * 0.05) * 5, y: 2, z: LOOM_Z + Math.max((HEIGHT + 18) / 0.72, (WIDTH + 40) / 1.25), yaw: ctx.near(0), pitch: 0 };
      },
      attend() {},
      forget(mind) { state.delete(mind.key); },
      purge() { state.clear(); },
      census() { return { moves: [...state.values()].reduce((n, s) => n + s.moves.length, 0) }; },
    };
  },
};
