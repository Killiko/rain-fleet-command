// view_corridor.js -- THE CODE CORRIDOR.
//
// You fly down an endless tunnel whose walls are the text being written right now. Each mind owns
// one bearing around the tunnel; its lines are born far ahead on that bearing and rush past you on
// their wall. A tool call comes larger and faster: a pulse running the length of the corridor.

const RADIUS = 56;
const FAR = -640;
const SPEED = 74;

export const view = {
  id: 'corridor',
  label: 'The code corridor',
  blurb: 'You fly down a tunnel whose walls are the text being written now; each mind is one wall, each call a pulse rushing past.',
  create(ctx) {
    const { M } = ctx;
    const state = new Map();              // mind key -> { queue, next }
    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { queue: [], next: 0 }; state.set(mind.key, s); }
      return s;
    }
    const order = () => [...ctx.minds.values()].sort((a, b) => ctx.slotOf(a.key) - ctx.slotOf(b.key));
    return {
      ground: false,
      enter() { ctx.caption('The code corridor · every wall is one mind writing · the bright pulses are tool calls'); },
      leave() { state.clear(); },
      rows(mind, rows) {
        const s = of(mind);
        for (const row of rows) if (row.tone !== 'note') s.queue.push(row);
        if (s.queue.length > 200) s.queue.splice(0, s.queue.length - 200);
      },
      frame() {
        const T = ctx.T();
        const palette = ctx.palette();
        const list = order();
        list.forEach((mind, i) => {
          const s = of(mind);
          if (!s.queue.length || T < s.next) return;
          const row = s.queue.shift();
          s.next = T + 0.17;
          // its bearing round the tunnel: evenly spaced, starting on the right-hand wall
          const bearing = (i / Math.max(1, list.length)) * Math.PI * 2;
          const x = Math.cos(bearing) * RADIUS, y = Math.sin(bearing) * RADIUS * 0.62;
          const call = row.tone === 'call';
          const tint = M.rowColour(mind.info, row.tone, palette);
          // a line grows outward from its wall, so the middle of the corridor stays open
          ctx.line(mind, row.text, x, y, FAR, call ? 3.4 : 2.3, [tint[0], tint[1], tint[2], Math.min(1, tint[3] * 1.5)], 12,
            { typed: 0, align: x > 8 ? 0 : x < -8 ? 1 : 0.5, mode: 4, speed: call ? SPEED * 1.7 : SPEED });
        });
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        return { x: Math.sin(now * 0.13) * 3, y: Math.sin(now * 0.1) * 2, z: 0, yaw: ctx.near(Math.sin(now * 0.06) * 0.06), pitch: Math.sin(now * 0.05) * 0.03 };
      },
      attend() {},
      forget(mind) { state.delete(mind.key); },
      purge() { state.clear(); },
      census() { return { queued: [...state.values()].reduce((n, s) => n + s.queue.length, 0) }; },
    };
  },
};
