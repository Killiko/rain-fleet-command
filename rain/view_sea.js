// view_sea.js -- THE DEEP SEA.
//
// Black water, and nothing in it but the fleet. Each mind is a creature swimming its own slow
// path; it leaves its words behind it as a wake that hangs in the water and sinks. A tool call is
// a sonar ping, a ring spreading from where the creature is; what it reads rises past it as a
// thread of bubbles made of the file's name.

export const view = {
  id: 'sea',
  label: 'The deep sea',
  blurb: 'Black water: each mind a creature leaving a wake of its own words; a tool call is a sonar ping, a read rises as bubbles.',
  create(ctx) {
    const { M, rand } = ctx;
    const state = new Map();              // mind key -> { queue, next, said }
    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { queue: [], next: 0, said: 0 }; state.set(mind.key, s); }
      return s;
    }
    /** where a creature is at a moment: a slow path of its own, by its slot */
    function swim(mind, now) {
      const n = ctx.slotOf(mind.key) + 1;
      return { x: Math.sin(now * (0.05 + n * 0.007) + n * 1.7) * 150, y: Math.sin(now * (0.04 + n * 0.005) + n) * 46, z: -190 + Math.cos(now * (0.045 + n * 0.006) + n * 0.6) * 90 };
    }
    let clock = 0;
    return {
      ground: false,
      enter() { ctx.caption('The deep sea · each wake of words is one mind swimming · a ring is a tool call, a rising thread is a read'); },
      leave() { state.clear(); },
      rows(mind, rows, line, call) {
        const s = of(mind);
        for (const row of rows) if (row.tone !== 'note') s.queue.push(row);
        if (s.queue.length > 160) s.queue.splice(0, s.queue.length - 160);
        if (!call) return;
        const at = swim(mind, clock);
        const palette = ctx.palette();
        ctx.ripple(at.x, at.z, palette.css['--rain'], 34, 1.8, 0, at.y);          // the ping
        if (call.flow === 'read' && call.file) {
          ctx.strand(mind, call.file.split('/').pop(), at.x + rand(-6, 6), at.y, at.z, 22, 2, 0.05, 1.6, M.relativeInk(0.06, 0.6, 0.1, 0.7), 0, 1, 0);
        }
      },
      frame(dt, now) {
        clock = now;
        const T = ctx.T();
        const palette = ctx.palette();
        for (const mind of ctx.minds.values()) {
          const s = of(mind);
          if (!s.queue.length || T < s.next) continue;
          const row = s.queue.shift();
          s.next = T + (s.queue.length > 30 ? 0.12 : 0.3);
          const at = swim(mind, now);
          // the wake: the line is left where the creature is now, and slowly sinks
          ctx.line(mind, row.text, at.x, at.y, at.z, 2.1, M.rowColour(mind.info, row.tone, palette), 6.5, { typed: 0.008, mode: 5, speed: 0.9 });
          s.said += 1;
          if (s.said % 5 === 1) ctx.line(mind, mind.info.name, at.x, at.y + 4.2, at.z, 2.6, M.agentInk(mind.info, palette, 0.16, 1), 4, { typed: 0, mode: 5, speed: 0.9 });
        }
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        const picked = ctx.locked() && ctx.current() ? ctx.minds.get(ctx.current()) : null;
        if (picked) { const at = swim(picked, now); return { x: at.x, y: at.y + 6, z: at.z + 110, yaw: ctx.near(0), pitch: 0 }; }
        return { x: Math.sin(now * 0.03) * 30, y: Math.sin(now * 0.02) * 10, z: 110, yaw: ctx.near(Math.sin(now * 0.017) * 0.15), pitch: 0 };
      },
      attend() {},
      forget(mind) { state.delete(mind.key); },
      purge() { state.clear(); },
      census() { return { queued: [...state.values()].reduce((n, s) => n + s.queue.length, 0) }; },
    };
  },
};
