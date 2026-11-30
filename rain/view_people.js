// view_people.js -- PEOPLE MADE OF CODE.
//
// Each mind is a standing figure built from its own falling text, the way people look at the end
// of the film: a body that is nothing but the rain running down inside its outline. A mind at work
// burns bright and dense; a mind that is thinking thins to a ghost. Its own new lines run down
// through its chest. You walk among them.

const COLUMNS = 13;
const ROWS = 30;
const CELL = 2.1;             // height of one cell of a figure
const LANE = 1.5;             // distance between its columns

/** Is cell (column, row) inside the outline of a standing figure? Row 0 is the crown of the head. */
export function inFigure(column, row) {
  const cx = Math.abs(column - 6);
  if (row <= 4) return cx <= (row === 0 || row === 4 ? 1 : 2);        // head
  if (row === 5) return cx <= 1;                                       // neck
  if (row <= 16) return cx <= 3 || (cx <= 5 && row <= 15 && row >= 6 + (cx - 4));     // torso, and arms from the shoulders
  return row <= 29 && cx >= 1 && cx <= 3;                              // two legs, a gap between
}

/** The unbroken runs of body in each column: [[firstRow, lastRow], ...] per column. */
export function figureRuns() {
  const runs = [];
  for (let column = 0; column < COLUMNS; column += 1) {
    const list = [];
    let start = -1;
    for (let row = 0; row <= ROWS; row += 1) {
      const body = row < ROWS && inFigure(column, row);
      if (body && start < 0) start = row;
      if (!body && start >= 0) { list.push([start, row - 1]); start = -1; }
    }
    runs.push(list);
  }
  return runs;
}

export const view = {
  id: 'people',
  label: 'People made of code',
  blurb: 'Every mind is a standing figure made of its own falling text: bright while it works, a ghost while it thinks.',
  create(ctx) {
    const { M, rand } = ctx;
    const runs = figureRuns();
    const state = new Map();              // mind key -> { debt, lines: [], nextLine, named }
    const feet = ctx.GROUND_Y;

    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { debt: 0, lines: [], nextLine: 0, named: -1e9, from: null, chars: [] }; state.set(mind.key, s); }
      return s;
    }
    function stand(mind) {
      const place = M.slotPlace(ctx.slotOf(mind.key));
      return { x: place.x * 0.5 + 34, z: place.z * 0.5 - 30 };
    }
    function centre() {
      let x = 0, z = 0, n = 0;
      for (const mind of ctx.minds.values()) { const at = stand(mind); x += at.x; z += at.z; n += 1; }
      return n ? { x: x / n, z: z / n, n } : { x: 34, z: -30, n: 0 };
    }

    return {
      ground: true,
      enter() { ctx.caption('People made of code · each figure is one mind, made of its own text · pick a mind on the left to stand before it'); },
      leave() { state.clear(); },
      rows(mind, rows) {
        const s = of(mind);
        for (const row of rows) if (row.tone !== 'note') s.lines.push(row);
        if (s.lines.length > 80) s.lines.splice(0, s.lines.length - 80);
      },
      frame(dt) {
        const T = ctx.T();
        const palette = ctx.palette();
        for (const mind of ctx.minds.values()) {
          const s = of(mind);
          const at = stand(mind);
          // a mind nothing has been heard from yet is only a name: no body to draw. Its text is split
          // into characters once per change, not once per strand.
          if (s.from !== mind.reservoir) { s.from = mind.reservoir; s.chars = Array.from(mind.reservoir); }
          const text = s.chars.length ? s.chars : null;
          const awake = Math.min(1, mind.activity / 3);
          // the body: rain running down inside the outline, denser and brighter the busier the mind
          s.debt = text ? s.debt + dt * (3 + awake * 18) : 0;
          while (s.debt >= 1) {
            s.debt -= 1;
            const column = Math.floor(Math.random() * COLUMNS);
            const list = runs[column];
            if (!list.length) continue;
            const run = list[Math.floor(Math.random() * list.length)];
            ctx.strand(mind, text, at.x + (column - 6) * LANE, feet + (ROWS - run[0]) * CELL, at.z, run[1] - run[0] + 1, CELL,
              rand(0.03, 0.05), rand(0.9, 1.5), M.agentInk(mind.info, palette, -0.1 + awake * 0.12, 0.3 + awake * 0.5));
          }
          // its own newest line runs down through its chest, in order, bright
          if (s.lines.length && T >= s.nextLine) {
            const row = s.lines.shift();
            s.nextLine = T + 0.28;
            const tint = M.rowColour(mind.info, row.tone, palette);
            const column = 6 + Math.floor(rand(-1, 2));
            const chars = Array.from(row.text).filter(ch => ch !== ' ').slice(0, ROWS - 6);
            for (let i = 0; i < chars.length; i += 1) {
              ctx.put(mind, chars[i], at.x + (column - 6) * LANE, feet + (ROWS - 6 - i) * CELL, at.z + 0.4, 0, 0,
                T, T + i * 0.03, 1.9, 0, CELL * 1.08, 1, [tint[0], tint[1], tint[2], 1]);
            }
          }
          // its name stands over its head (the name is the family tree's, as on every other view)
          if (T - s.named > 6) {
            s.named = T;
            ctx.line(mind, mind.info.name, at.x, feet + (ROWS + 2.2) * CELL, at.z, 2.6, M.agentInk(mind.info, palette, 0.12, 0.95), 6.6, { typed: 0 });
          }
        }
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        const picked = ctx.current() && ctx.minds.get(ctx.current());
        if (picked && ctx.locked()) {
          const at = stand(picked);
          return { x: at.x, y: feet + ROWS * CELL * 0.56, z: at.z + 96, yaw: ctx.near(0), pitch: 0 };
        }
        // a slow walk around the crowd, always looking at its middle
        const c = centre();
        const turn = now * 0.045;
        const reach = 130 + Math.sqrt(c.n) * 22;
        return { x: c.x + Math.sin(turn) * reach, y: feet + ROWS * CELL * 0.6, z: c.z + Math.cos(turn) * reach, yaw: turn, pitch: -0.03 };
      },
      attend() {},
      forget(mind) { state.delete(mind.key); },
      purge() { state.clear(); },
      census() { return { lines: [...state.values()].reduce((n, s) => n + s.lines.length, 0) }; },
    };
  },
};
