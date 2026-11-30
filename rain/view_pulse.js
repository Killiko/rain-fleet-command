// view_pulse.js -- THE HEARTBEAT WALL.
//
// Each mind is a pulse line, and time runs down it like paper through a seismograph: the present
// is at the top. A tool call is a spike, the world's answer a smaller beat, a spoken line a ripple;
// between them the line runs flat, and a flat line is a mind thinking, or waiting, or stuck. The
// call's own headline rides down beside its spike. A line that has been flat a long time goes dim:
// that is the one to look at.

const LANE = 34;              // distance between two minds' lines
const HEIGHT = 132;           // how much of the past a line shows, in world units
const SPEED = 2.2;            // units a second the paper runs
const SIZE = 1.55;
const WALL_Z = -240;
const SEGMENT_CAP = 12000;

export const view = {
  id: 'pulse',
  label: 'The heartbeat wall',
  blurb: 'Each mind a pulse line, time running down it: a spike per tool call, flat while it thinks. Who races, who is stuck.',
  create(ctx) {
    const { M, THREE, clamp } = ctx;
    const state = new Map();              // mind key -> { beats: [{ t, h, bad }], named }
    let lines = null;
    const top = HEIGHT / 2;

    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { beats: [], named: -1e9 }; state.set(mind.key, s); }
      return s;
    }
    const order = () => [...ctx.minds.values()].sort((a, b) => ctx.slotOf(a.key) - ctx.slotOf(b.key));
    function build() {
      if (lines || !ctx.scene) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SEGMENT_CAP * 6), 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(SEGMENT_CAP * 6), 3));
      lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95,
        fog: false, depthWrite: false }));
      lines.frustumCulled = false;
      ctx.scene.add(lines);
    }

    return {
      ground: false,
      enter() { build(); if (lines) lines.visible = true; ctx.caption('The heartbeat wall · time runs down: a spike is a tool call, a flat line is a mind thinking or stuck'); },
      leave() { if (lines) lines.visible = false; state.clear(); },
      rows(mind, rows, line, call) {
        const s = of(mind);
        const T = ctx.T();
        const bad = line.status === 'error';
        s.beats.push({ t: T, h: call ? 1 : line.kind === 'tool_result' ? 0.45 : 0.22, bad });
        if (s.beats.length > 600) s.beats.splice(0, s.beats.length - 600);
        if (!call && !bad) return;
        // the call's own headline (or the error's first line) rides down beside its spike
        const list = order();
        const x = (list.findIndex(other => other.key === mind.key) - (list.length - 1) / 2) * LANE;
        const text = call ? call.head : (rows.find(row => row.tone !== 'note') || { text: 'error' }).text;
        const tint = bad ? [1, 0.3, 0.24, 0.9] : M.rowColour(mind.info, 'call', ctx.palette());
        M.wrapCode(text, 18).slice(0, 3).forEach((part, i) => {
          ctx.line(mind, part, x + 4, top - i * SIZE * 1.05, WALL_Z, SIZE, tint, HEIGHT / SPEED - 1.5, { typed: 0.008, align: 0, mode: 5, speed: SPEED });
        });
      },
      frame(dt, now) {
        const T = ctx.T();
        const palette = ctx.palette();
        const list = order();
        let n = 0;
        const position = lines ? lines.geometry.getAttribute('position').array : null;
        const colour = lines ? lines.geometry.getAttribute('color').array : null;
        const segment = (x1, y1, x2, y2, rgb, gain) => {
          if (!position || n >= SEGMENT_CAP) return;
          const p = n * 6;                // written in place: no array is made per segment, per frame
          position[p] = x1; position[p + 1] = y1; position[p + 2] = WALL_Z; position[p + 3] = x2; position[p + 4] = y2; position[p + 5] = WALL_Z;
          for (let c = 0; c < 6; c += 1) colour[p + c] = rgb[c % 3] * gain;
          n += 1;
        };
        list.forEach((mind, i) => {
          const s = of(mind);
          const x = (i - (list.length - 1) / 2) * LANE;
          if (T - s.named > 5) {
            s.named = T;
            ctx.line(mind, mind.info.name, x, top + SIZE * 2.2, WALL_Z, SIZE * 1.1, M.agentInk(mind.info, palette, 0.14, 1), 5.6, { typed: 0 });
          }
          while (s.beats.length && top - (T - s.beats[0].t) * SPEED < -top) s.beats.shift();      // run off the paper
          // a line that has been flat for minutes goes dim: nobody has heard from that mind
          const silent = now - mind.lastLineAt;
          const calm = mind.info.finished ? 0.25 : clamp(1.15 - silent / 240, 0.28, 1);
          const rgb = M.agentRgb(mind.info, palette);
          let y = top;
          for (let b = s.beats.length - 1; b >= 0; b -= 1) {
            const beat = s.beats[b];
            const at = top - (T - beat.t) * SPEED;
            const ink = beat.bad ? [1, 0.3, 0.24] : rgb;
            segment(x, y, x, at + 0.5, rgb, calm);
            segment(x, at + 0.5, x + beat.h * 10, at, ink, 1);
            segment(x + beat.h * 10, at, x - beat.h * 3.5, at - 0.6, ink, 1);
            segment(x - beat.h * 3.5, at - 0.6, x, at - 1.2, ink, 1);
            y = at - 1.2;
          }
          segment(x, y, x, -top, rgb, calm * 0.8);
        });
        if (lines) {
          lines.geometry.getAttribute('position').needsUpdate = true;
          lines.geometry.getAttribute('color').needsUpdate = true;
          lines.geometry.setDrawRange(0, n * 2);
        }
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        const list = order();
        const picked = ctx.locked() ? list.findIndex(mind => mind.key === ctx.current()) : -1;
        if (picked >= 0) {
          return { x: (picked - (list.length - 1) / 2) * LANE + 10, y: top - 34, z: WALL_Z + 92, yaw: ctx.near(0), pitch: 0 };
        }
        const width = Math.max(1, list.length) * LANE + 30;
        return { x: 8 + Math.sin(now * 0.05) * 2, y: 4, z: WALL_Z + Math.max((HEIGHT + 16) / 0.72, width / 1.25), yaw: ctx.near(0), pitch: 0 };
      },
      attend() {},
      forget(mind) { state.delete(mind.key); },
      purge() { state.clear(); },
      census() { return { beats: [...state.values()].reduce((n, s) => n + s.beats.length, 0) }; },
    };
  },
};
