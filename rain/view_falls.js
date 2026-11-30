// view_falls.js -- THE WATERFALL.
//
// Each mind is a waterfall. Its lines pour over a cliff edge as falling streams, in its own
// stretch of the cliff, and where a stream reaches the pool the same words lie flat on the water
// for a while and sink. What fell is what the pool is made of.

const CLIFF = 70;             // height of the edge above the eye line
const BAND = 46;              // width of one mind's fall
const FALL_Z = -210;

export const view = {
  id: 'falls',
  label: 'The waterfall',
  blurb: 'Each mind a waterfall of its own text pouring over a cliff; what falls lies on the pool below and sinks.',
  create(ctx) {
    const { M, rand } = ctx;
    const state = new Map();              // mind key -> { queue, next, named }
    const pool = ctx.GROUND_Y + 6;
    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { queue: [], next: 0, named: -1e9 }; state.set(mind.key, s); }
      return s;
    }
    const order = () => [...ctx.minds.values()].sort((a, b) => ctx.slotOf(a.key) - ctx.slotOf(b.key));
    return {
      ground: true,
      enter() { ctx.caption('The waterfall · every fall is one mind · what falls lies on the pool, and sinks'); },
      leave() { state.clear(); },
      rows(mind, rows) {
        const s = of(mind);
        for (const row of rows) if (row.tone !== 'note') s.queue.push(row);
        if (s.queue.length > 240) s.queue.splice(0, s.queue.length - 240);
      },
      frame() {
        const T = ctx.T();
        const palette = ctx.palette();
        const list = order();
        list.forEach((mind, i) => {
          const s = of(mind);
          const left = (i - (list.length - 1) / 2) * (BAND + 10) - BAND / 2;
          if (T - s.named > 5) {
            s.named = T;
            ctx.line(mind, mind.info.name, left + BAND / 2, CLIFF + 5, FALL_Z, 2.4, M.agentInk(mind.info, palette, 0.14, 1), 5.6, { typed: 0 });
          }
          if (!s.queue.length || T < s.next) return;
          const row = s.queue.shift();
          s.next = T + (s.queue.length > 40 ? 0.07 : 0.16);
          const tint = M.rowColour(mind.info, row.tone, palette);
          const chars = Array.from(row.text).filter(ch => ch !== ' ');
          const size = rand(1.5, 2.1);
          const x = left + rand(0, BAND), z = FALL_Z + rand(-26, 26);
          const step = 0.022;
          const drop = (CLIFF - pool) / size;                 // cells from the edge to the water
          for (let c = 0; c < chars.length; c += 1) {
            ctx.put(mind, chars[c], x, CLIFF - c * size, z, 0, 0, T, T + c * step, rand(1.2, 1.9), rand(3, 6), size, 1, tint);
          }
          // when its head reaches the pool the line lies on the water, and slowly goes under
          ctx.line(mind, row.text, x, pool, z, 1.7, [tint[0], tint[1], tint[2], tint[3] * 0.75], 7,
            { typed: 0.01, mode: 5, speed: 0.5 });
          ctx.ripple(x, z, palette.css['--rain'], 16, 1.2, Math.min(chars.length, drop) * step);
        });
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        const count = Math.max(1, ctx.minds.size);
        const width = count * (BAND + 10);
        return { x: Math.sin(now * 0.05) * 8, y: 6, z: FALL_Z + Math.max(170, width / 1.2), yaw: ctx.near(0), pitch: -0.04 };
      },
      attend() {},
      forget(mind) { state.delete(mind.key); },
      purge() { state.clear(); },
      census() { return { queued: [...state.values()].reduce((n, s) => n + s.queue.length, 0) }; },
    };
  },
};
