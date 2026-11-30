// view_glass.js -- RAIN ON GLASS.
//
// A window at night. Behind the pane the fleet's text scrolls slowly upward, calm and whole, the
// way credits do. On the pane itself the same words run down as rain: each line a trickle of its
// own letters that wanders as it falls and leaves a fading trail. The trickles keep off the patch
// of glass under the pointer: hold it still and you have wiped a place to read through.

const PANE_Z = -62;           // the glass, close
const BEHIND_Z = -210;        // the text beyond it
const COLS = 64;

export const view = {
  id: 'glass',
  label: 'Rain on glass',
  blurb: 'A window at night: the text scrolls calmly behind the pane while its own letters run down the glass; the pointer keeps a patch clear.',
  create(ctx) {
    const { M, rand, clamp } = ctx;
    const queue = [];                     // { key, text, tone }
    let next = 0;
    return {
      ground: false,
      enter() { ctx.caption('Rain on glass · the words run down the pane and scroll whole behind it · rest the pointer to keep a patch of glass clear'); },
      leave() { queue.length = 0; },
      rows(mind, rows) {
        for (const row of rows) {
          if (row.tone === 'note') continue;
          for (const text of M.wrapCode(row.text, COLS)) queue.push({ key: mind.key, text, tone: row.tone });
        }
        if (queue.length > 300) queue.splice(0, queue.length - 300);
      },
      frame() {
        const T = ctx.T();
        if (!queue.length || T < next) return;
        const item = queue.shift();
        const mind = ctx.minds.get(item.key);
        if (!mind) return;
        const pace = clamp(5 / (queue.length + 4), 0.12, 0.5);
        next = T + pace;
        const palette = ctx.palette();
        const tint = M.rowColour(mind.info, item.tone, palette);
        // behind the glass: the line, whole, rising slowly
        ctx.line(mind, item.text, -COLS * 1.5 * ctx.CELL_ASPECT, -58, BEHIND_Z, 3, [tint[0], tint[1], tint[2], tint[3] * 0.7], 18,
          { typed: 0.008, align: 0, mode: 5, speed: -(3.6 / pace) * 0.5 });
        // on the glass: its letters, as one trickle that wanders as it runs down
        const pointer = ctx.pointer();
        const clearX = pointer.x * 46, clearY = pointer.y * 28;
        let x = rand(-48, 48);
        const top = rand(8, 30);
        const size = rand(1.1, 1.7);
        const chars = Array.from(item.text).filter(ch => ch !== ' ');
        for (let i = 0; i < chars.length; i += 1) {
          x += rand(-0.5, 0.5) * size;
          const y = top - i * size * 0.92;
          if (Math.hypot(x - clearX, (y - clearY) * 1.4) < 13) continue;       // the wiped patch
          ctx.put(mind, chars[i], x, y, PANE_Z, 0, 0, T, T + i * 0.035, rand(2.2, 3.4), rand(0.6, 1.8), size, 1, [tint[0], tint[1], tint[2], tint[3] * 0.9]);
        }
      },
      camera(now) {
        return { x: Math.sin(now * 0.05) * 1.2, y: Math.sin(now * 0.04) * 0.8, z: 0, yaw: ctx.near(0), pitch: 0 };
      },
      attend() {},
      forget(mind) { for (let i = queue.length - 1; i >= 0; i -= 1) if (queue[i].key === mind.key) queue.splice(i, 1); },
      purge() { queue.length = 0; },
      census() { return { queued: queue.length }; },
    };
  },
};
