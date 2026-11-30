// view_radar.js -- THE WEATHER MAP.
//
// The codebase seen from high above, like a storm radar. Every folder the fleet touches is a region
// on the ground with its name written across it; a touch is a ring spreading from the file, with
// the file's name beside it, and a write also drops the written words there as a short shower.
// Where the rings are thick is where the work is. The map starts empty: it knows what it has seen.

const HIGH = 430;

export const view = {
  id: 'radar',
  label: 'The weather map',
  blurb: 'The codebase from high above, like a storm radar: where it is raining code right now, folder by folder.',
  create(ctx) {
    const { M, rand } = ctx;
    const regions = new Map();            // district -> { index, by, namedAt }
    const ground = ctx.GROUND_Y;
    return {
      ground: true,
      enter() { ctx.caption('The weather map · the codebase from above · a ring is a file being touched, a shower is a write'); },
      leave() { for (const region of regions.values()) region.namedAt = -1e9; },
      rows(mind, rows, line, call) {
        if (!call || !call.file) return;
        const T = ctx.T();
        const palette = ctx.palette();
        const district = M.districtOf(call.file);
        let region = regions.get(district);
        if (!region) { region = { index: regions.size, by: mind.key, namedAt: -1e9 }; regions.set(district, region); }
        region.by = mind.key;
        const spot = M.filePlace(call.file, region.index);
        if (T - region.namedAt > 26) {
          region.namedAt = T;
          // the folder's name, large, across its region (it came out of a tool call: it is that mind's text)
          const lane = Math.ceil(region.index / 2) * (region.index % 2 ? -1 : 1) * 120;
          ctx.line(mind, district, lane, ground + 3, -300, 9, M.relativeInk(0, 0.5, -0.16, 0.7), 28, { typed: 0.02 });
        }
        const write = call.flow === 'write';
        ctx.ripple(spot.x, spot.z, write ? palette.css['--ink-hot'] : palette.css['--rain'], write ? 46 : 24, write ? 2.2 : 1.4, 0);
        ctx.line(mind, call.file.split('/').pop(), spot.x, ground + 2, spot.z - 9, 4.4, M.agentInk(mind.info, palette, write ? 0.16 : -0.02, write ? 1 : 0.7), write ? 9 : 5, { typed: 0.01 });
        if (write) {
          const text = call.body.map(row => row.text).join(' ');
          for (let i = 0; i < 5; i += 1) {
            ctx.strand(mind, text || call.head, spot.x + rand(-14, 14), ground + 60, spot.z + rand(-14, 14), 14, 3.2, 0.03, 1.4, M.agentInk(mind.info, palette, 0.1, 0.9));
          }
        }
      },
      frame() {},
      camera(now) {
        return { x: Math.sin(now * 0.04) * 30, y: ground + HIGH, z: -230 + Math.cos(now * 0.033) * 30, yaw: ctx.near(0), pitch: -1.3 };
      },
      attend() {},
      forget(mind) { for (const [district, region] of [...regions]) if (region.by === mind.key) regions.delete(district); },
      purge() { regions.clear(); },
      census() { return { regions: regions.size }; },
    };
  },
};
