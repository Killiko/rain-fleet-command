// view_eyes.js -- THROUGH MY EYES.
//
// You sit INSIDE one mind. What the world answers (tool results) comes at you out of the dark:
// lines born far ahead that fly toward the eye and pass. What the mind writes (its words, its calls,
// its code) is typed just below the eye line and leaves, receding down a long road of its own lines
// into the distance. Reading in, writing out. It is the nearest thing to how working feels to me:
// almost everything arrives, a little leaves, and what leaves is all anyone else ever sees.

const OUT_SPEED = -30;        // written lines leave at this speed (units a second, away)
const IN_SPEED = 92;          // answers arrive at this speed (toward the eye)
const IN_FROM = -700;         // and are born this far ahead

export const view = {
  id: 'eyes',
  label: 'Through my eyes',
  blurb: 'You sit inside one mind: what the world answers flies toward you, what it writes leaves ahead of you.',
  create(ctx) {
    const { M, rand, clamp } = ctx;
    let key = null;
    let next = 0;
    const queue = [];                     // { row, dir } of the mind we are inside

    function inside() {
      const picked = ctx.current();
      if (picked && ctx.minds.has(picked)) return picked;
      let best = null;
      for (const mind of ctx.minds.values()) if (!mind.info.finished && (!best || mind.activity > best.activity)) best = mind;
      return best ? best.key : null;
    }
    function settle() {
      const now = inside();
      if (now === key) return;
      key = now;
      queue.length = 0;
      const mind = key && ctx.minds.get(key);
      ctx.caption(mind ? 'Through my eyes · inside ' + mind.info.name + ' · ← → another mind' : 'Through my eyes · waiting for a mind');
    }
    function written(mind, row) {
      const tint = M.rowColour(mind.info, row.tone, ctx.palette());
      ctx.line(mind, row.text, 0, -13, -40, 1.9, tint, 11, { typed: 0.011, mode: 4, speed: OUT_SPEED });
    }
    function answered(mind, row) {
      const tint = M.rowColour(mind.info, row.tone, ctx.palette());
      const side = (Math.random() < 0.5 ? -1 : 1) * rand(26, 120);
      ctx.line(mind, row.text, side, rand(-34, 50), IN_FROM, 2.5, [tint[0], tint[1], tint[2], Math.min(1, tint[3] * 1.9)], 9,
        { typed: 0, mode: 4, speed: IN_SPEED });
    }

    return {
      ground: false,
      enter() { key = null; settle(); },
      leave() { queue.length = 0; },
      rows(mind, rows, line) {
        if (mind.key !== key) return;
        const dir = line.kind === 'tool_result' ? 'in' : 'out';
        for (const row of rows) if (row.tone !== 'note') queue.push({ row, dir });
        if (queue.length > 500) queue.splice(0, queue.length - 500);
      },
      frame() {
        settle();
        const mind = key && ctx.minds.get(key);
        if (!mind) return;
        const T = ctx.T();
        let made = 0;
        while (queue.length && T >= next && made < 4) {
          const item = queue.shift();
          if (item.dir === 'in') answered(mind, item.row); else written(mind, item.row);
          next = T + clamp(2.4 / (queue.length + 1), 0.035, 0.2);     // a long backlog comes faster
          made += 1;
        }
      },
      camera(now) {
        return { x: Math.sin(now * 0.11) * 1.5, y: Math.sin(now * 0.09) * 1, z: 0, yaw: ctx.near(Math.sin(now * 0.05) * 0.05), pitch: 0.02 };
      },
      attend() { settle(); },
      forget(mind) { if (mind.key === key) queue.length = 0; },
      purge() { queue.length = 0; },
      census() { return { queued: queue.length }; },
    };
  },
};
