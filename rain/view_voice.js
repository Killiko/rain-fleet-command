// view_voice.js -- ONE VOICE.
//
// No rain at all. The whole fleet is typed as a single line, very large, across the middle of the
// dark: whoever spoke last. Its colour is the speaker's, the speaker's name stands small above it,
// and each line rises and fades as the next is typed. Hypnotic, and the easiest view to read.

const COLS = 58;              // characters across the big line (longer text is wrapped, never cut)
const SIZE = 4.6;
const HOLD = 2.6;             // seconds a line stays before it has risen away

export const view = {
  id: 'voice',
  label: 'One voice',
  blurb: 'No rain: the whole fleet typed as one enormous line that changes colour with whoever is speaking.',
  create(ctx) {
    const { M, clamp } = ctx;
    const queue = [];                     // { key, text, tone }
    let next = 0;
    let last = null;
    return {
      ground: false,
      enter() { ctx.caption('One voice · the whole fleet as a single line · the colour and the small name say who is speaking'); },
      leave() { queue.length = 0; last = null; },
      rows(mind, rows) {
        for (const row of rows) {
          if (row.tone === 'note') continue;
          const parts = row.tone === 'say' ? M.wrap(row.text, COLS) : M.wrapCode(row.text, COLS);
          for (const text of parts) if (text.trim()) queue.push({ key: mind.key, text, tone: row.tone });
        }
        if (queue.length > 400) queue.splice(0, queue.length - 400);
      },
      frame() {
        const T = ctx.T();
        if (!queue.length || T < next) return;
        const item = queue.shift();
        const mind = ctx.minds.get(item.key);
        if (!mind) return;
        // a long backlog is spoken faster; a lone line is given its time
        const pace = clamp(6 / (queue.length + 4), 0.16, 0.7);
        next = T + pace;
        const palette = ctx.palette();
        const tint = M.rowColour(mind.info, item.tone, palette);
        // typed at the centre line, then it rises (one line-height per pace) and fades
        ctx.line(mind, item.text, 0, 0, -200, SIZE, [tint[0], tint[1], tint[2], Math.min(1, tint[3] * 1.6)], Math.max(HOLD, pace * 5),
          { typed: Math.min(0.012, pace / COLS), mode: 5, speed: -(SIZE * 1.25) / pace });
        if (last !== item.key) {
          last = item.key;
          ctx.line(mind, mind.info.name, 0, -SIZE * 1.6, -200, 1.9, M.agentInk(mind.info, palette, 0.1, 0.85), Math.max(1.2, pace * 3), { typed: 0 });
        }
      },
      camera(now) {
        return { x: Math.sin(now * 0.07) * 4, y: 10 + Math.sin(now * 0.05) * 2, z: 20, yaw: ctx.near(0), pitch: 0 };
      },
      attend() {},
      forget(mind) { for (let i = queue.length - 1; i >= 0; i -= 1) if (queue[i].key === mind.key) queue.splice(i, 1); },
      purge() { queue.length = 0; last = null; },
      census() { return { queued: queue.length }; },
    };
  },
};
