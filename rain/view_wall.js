// view_wall.js -- THE OPERATORS' WALL.
//
// The control room: one small terminal for every mind, all on one wall, all scrolling at once.
// A new line is typed at the foot of its screen and climbs as the next ones arrive, then fades
// off the top. A glance says who is busy and who has stopped; pick a mind and you step up to its
// screen. A long record simply takes its screen longer; only when ninety lines are already
// waiting for one screen are the oldest of them let go (the reader has them).

const COLS = 46;              // characters across one terminal (lines are wrapped to it, never cut)
const ROWS = 12;
const SIZE = 1.5;
const PACE = 0.34;            // seconds between one line and the next on a screen
const GAP_X = 7;
const GAP_Y = 9;
const WALL_Z = -260;

export const view = {
  id: 'wall',
  label: "The operators' wall",
  blurb: 'One small terminal per mind, all scrolling at once: see at a glance who is busy; pick one to step up to it.',
  create(ctx) {
    const { M } = ctx;
    const wide = SIZE * ctx.CELL_ASPECT;
    const tileW = COLS * wide;
    const tileH = ROWS * SIZE;
    const state = new Map();              // mind key -> { queue, next, named }

    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { queue: [], next: 0, named: -1e9 }; state.set(mind.key, s); }
      return s;
    }
    const order = () => [...ctx.minds.values()].sort((a, b) => ctx.slotOf(a.key) - ctx.slotOf(b.key));
    function shape(count) {
      const across = Math.max(1, Math.ceil(Math.sqrt(count * 1.7)));
      return { across, down: Math.max(1, Math.ceil(count / across)) };
    }
    /** the top-left corner of screen i on a wall of that shape */
    function corner(i, wall) {
      const column = i % wall.across, row = Math.floor(i / wall.across);
      return { x: (column - (wall.across - 1) / 2) * (tileW + GAP_X) - tileW / 2, y: ((wall.down - 1) / 2 - row) * (tileH + GAP_Y) + tileH / 2 };
    }
    /** how far back the camera stands to see a rectangle whole */
    const back = (width, height) => Math.max(height / 0.72, width / 1.25, 30);

    return {
      ground: false,
      enter() { ctx.caption("The operators' wall · one terminal per mind · click a name on the left to step up to its screen"); },
      leave() { state.clear(); },
      rows(mind, rows) {
        const s = of(mind);
        for (const row of rows) {
          if (row.tone === 'note') continue;
          for (const text of M.wrapCode(row.text, COLS)) s.queue.push({ text, tone: row.tone });
        }
        if (s.queue.length > 90) s.queue.splice(0, s.queue.length - 90);
      },
      frame() {
        const T = ctx.T();
        const palette = ctx.palette();
        const list = order();
        const wall = shape(list.length);
        list.forEach((mind, i) => {
          const s = of(mind);
          const at = corner(i, wall);
          if (T - s.named > 5) {
            s.named = T;
            ctx.line(mind, mind.info.name, at.x, at.y + SIZE * 1.5, WALL_Z, SIZE * 1.15, M.agentInk(mind.info, palette, 0.14, 1), 5.6, { typed: 0, align: 0 });
          }
          if (s.queue.length && T >= s.next) {
            const row = s.queue.shift();
            s.next = T + PACE;
            // typed at the foot of the screen; it climbs one row per PACE and fades off the top (mode 5)
            ctx.line(mind, row.text, at.x, at.y - tileH + SIZE * 0.5, WALL_Z, SIZE, M.rowColour(mind.info, row.tone, palette), ROWS * PACE,
              { typed: 0.2 / COLS, align: 0, mode: 5, speed: -SIZE / PACE });
          }
        });
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        const list = order();
        const wall = shape(list.length);
        const picked = ctx.locked() ? list.findIndex(mind => mind.key === ctx.current()) : -1;
        if (picked >= 0) {
          const at = corner(picked, wall);
          return { x: at.x + tileW / 2, y: at.y - tileH / 2 + 1, z: WALL_Z + back(tileW * 1.15, tileH * 1.5), yaw: ctx.near(0), pitch: 0 };
        }
        const width = wall.across * (tileW + GAP_X), height = wall.down * (tileH + GAP_Y) + 8;
        return { x: Math.sin(now * 0.05) * 3, y: 2 + Math.sin(now * 0.04) * 1.5, z: WALL_Z + back(width, height), yaw: ctx.near(0), pitch: 0 };
      },
      attend() {},
      forget(mind) { state.delete(mind.key); },
      purge() { state.clear(); },
      census() { return { queued: [...state.values()].reduce((n, s) => n + s.queue.length, 0) }; },
    };
  },
};
