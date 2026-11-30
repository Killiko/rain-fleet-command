// view_tree.js -- THE LIVING TREE.
//
// The fleet as one tree, drawn from its own family tree: whoever answers to nobody grows from the
// trunk, and each mind is a bough of the mind that spawned it. Words are leaves: a line grows at
// its mind's bough, holds a while, then lets go and falls. A passed test is blossom on the bough
// that ran it; a failed one, a scatter of dead leaves.

const SEGMENT_CAP = 400;
const TREE_Z = -250;

export const view = {
  id: 'tree',
  label: 'The living tree',
  blurb: 'The fleet as one tree: each mind a bough of the mind that spawned it; words are leaves that grow, hold and fall.',
  create(ctx) {
    const { M, THREE, rand } = ctx;
    const state = new Map();              // mind key -> { queue, next, named, x, y }
    let lines = null;
    const foot = ctx.GROUND_Y;
    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { queue: [], next: 0, named: -1e9, x: 0, y: foot + 60 }; state.set(mind.key, s); }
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
    /** grow the tree: each mind's place from its parent's, fanning upward; -> the segments to draw */
    function grow() {
      const kids = new Map();
      const roots = [];
      for (const mind of ctx.minds.values()) {
        const parent = mind.info.parent && mind.info.parent !== mind.key && ctx.minds.has(mind.info.parent) ? mind.info.parent : null;
        if (!parent) roots.push(mind); else { if (!kids.has(parent)) kids.set(parent, []); kids.get(parent).push(mind); }
      }
      const segments = [];
      const crown = { x: 0, y: foot + 46 };
      segments.push([0, foot, crown.x, crown.y, null]);
      const placed = new Set();           // a mind is placed once: a family tree that loops cannot make this one loop
      const place = (mind, from, angle, reach, spread) => {
        if (placed.has(mind.key)) return;
        placed.add(mind.key);
        const s = of(mind);
        s.x = from.x + Math.sin(angle) * reach;
        s.y = from.y + Math.cos(angle) * reach;
        segments.push([from.x, from.y, s.x, s.y, mind]);
        const list = kids.get(mind.key) || [];
        list.forEach((child, i) => place(child, s, angle + (list.length === 1 ? 0.25 : (i / (list.length - 1) - 0.5) * spread), reach * 0.72, spread * 0.8));
      };
      roots.forEach((mind, i) => place(mind, crown, roots.length === 1 ? 0 : (i / (roots.length - 1) - 0.5) * 2.2, 62, 1.5));
      return segments;
    }
    return {
      ground: true,
      enter() { build(); if (lines) lines.visible = true; ctx.caption('The living tree · each bough is a mind, growing from the mind that spawned it · the leaves are its words'); },
      leave() { if (lines) lines.visible = false; state.clear(); },
      rows(mind, rows) {
        const s = of(mind);
        for (const row of rows) if (row.tone !== 'note') s.queue.push(row);
        if (s.queue.length > 120) s.queue.splice(0, s.queue.length - 120);
      },
      /** a test that passed is blossom on its bough; one that failed, dead leaves */
      event(event) {
        const s = event.key ? state.get(event.key) : null;
        if (!s || (event.type !== 'test_pass' && event.type !== 'test_fail')) return;
        const pass = event.type === 'test_pass';
        const colour = M.hexToRgb(pass ? M.EVENT_COLOURS.pass : M.EVENT_COLOURS.fail);
        for (let i = 0; i < 14; i += 1) {
          ctx.line(null, pass ? '✿' : '✗', s.x + rand(-16, 16), s.y + rand(-9, 12), TREE_Z, rand(2.4, 4), [colour[0], colour[1], colour[2], 1], rand(2.5, 5), { typed: 0 });
        }
      },
      frame() {
        const T = ctx.T();
        const palette = ctx.palette();
        const segments = grow();
        if (lines) {
          const position = lines.geometry.getAttribute('position');
          const colour = lines.geometry.getAttribute('color');
          const bark = M.hslToRgb(palette.ink[0], palette.ink[1] * 0.3, 0.34);
          segments.slice(0, SEGMENT_CAP).forEach((segment, i) => {
            const rgb = segment[4] ? M.agentRgb(segment[4].info, palette) : bark;
            const p = i * 6;
            position.array[p] = segment[0]; position.array[p + 1] = segment[1]; position.array[p + 2] = TREE_Z;
            position.array[p + 3] = segment[2]; position.array[p + 4] = segment[3]; position.array[p + 5] = TREE_Z;
            for (let c = 0; c < 6; c += 1) colour.array[p + c] = rgb[c % 3] * 0.8;
          });
          position.needsUpdate = true; colour.needsUpdate = true;
          lines.geometry.setDrawRange(0, Math.min(segments.length, SEGMENT_CAP) * 2);
        }
        for (const mind of ctx.minds.values()) {
          const s = of(mind);
          if (T - s.named > 5) {
            s.named = T;
            ctx.line(mind, mind.info.name, s.x, s.y + 3.4, TREE_Z, 2.2, M.agentInk(mind.info, palette, 0.14, 1), 5.6, { typed: 0 });
          }
          if (!s.queue.length || T < s.next) continue;
          const row = s.queue.shift();
          s.next = T + (s.queue.length > 30 ? 0.1 : 0.26);
          // a leaf: it grows near its bough, holds, then lets go and falls (the page's own way of ending a line)
          ctx.line(mind, row.text, s.x + rand(-18, 18), s.y + rand(-12, 2), TREE_Z + rand(-6, 6), 1.5, M.rowColour(mind.info, row.tone, palette), rand(3.5, 6), { typed: 0.006 });
        }
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        return { x: Math.sin(now * 0.04) * 16, y: foot + 104, z: TREE_Z + 300, yaw: ctx.near(Math.sin(now * 0.03) * 0.05), pitch: 0.02 };
      },
      attend() {},
      forget(mind) { const s = state.get(mind.key); if (s) s.queue.length = 0; },
      purge() { for (const s of state.values()) s.queue.length = 0; },
      census() { return { queued: [...state.values()].reduce((n, s) => n + s.queue.length, 0) }; },
    };
  },
};
