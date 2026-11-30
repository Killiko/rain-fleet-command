// view_city.js -- THE CITY AT NIGHT.
//
// The codebase as a city seen from the air. Every folder the fleet touches is a district with its
// name on the ground; every file is a building, and it is built of what was written into it: each
// write adds a floor, and the floor is a line of the written words, lit. A read lights the
// building's name. The city starts as bare ground each time the page opens and is built as you watch.

const FLOOR = 2.3;            // height of one floor
const FLOORS = 14;            // a building keeps its newest floors
const LIT = 26;               // seconds a floor's light is held before it is lit again

export const view = {
  id: 'city',
  label: 'The city at night',
  blurb: 'The codebase as a city from the air: folders are districts, files are buildings, and every write adds a lit floor of its own words.',
  create(ctx) {
    const { M } = ctx;
    const buildings = new Map();          // path -> { x, z, name, floors: [{ text, key }], litAt, touchedAt }
    const districts = new Map();          // district -> { index, by, namedAt }
    const ground = ctx.GROUND_Y;
    let swept = 0;

    function light(building) {
      const palette = ctx.palette();
      building.litAt = ctx.T();
      building.floors.forEach((floor, level) => {
        const mind = ctx.minds.get(floor.key);
        if (mind) ctx.line(mind, floor.text, building.x, ground + 2 + level * FLOOR, building.z, 1.9, M.agentInk(mind.info, palette, -0.02 + level * 0.012, 0.85), LIT, { typed: 0.004 });
      });
    }
    return {
      ground: true,
      enter() { ctx.caption('The city at night · a building is a file, a floor is something written into it · it is built as you watch'); },
      leave() { for (const building of buildings.values()) building.litAt = -1e9; for (const district of districts.values()) district.namedAt = -1e9; },
      rows(mind, rows, line, call) {
        if (!call || !call.file) return;
        const T = ctx.T();
        const palette = ctx.palette();
        const short = M.shortPath(call.file);
        const name = M.districtOf(short);
        let district = districts.get(name);
        if (!district) { district = { index: districts.size, by: mind.key, namedAt: -1e9 }; districts.set(name, district); }
        district.by = mind.key;
        if (T - district.namedAt > LIT) {
          district.namedAt = T;
          const lane = Math.ceil(district.index / 2) * (district.index % 2 ? -1 : 1) * 120;
          ctx.line(mind, name, lane, ground + 1.5, -24, 5, M.relativeInk(0, 0.5, -0.16, 0.7), LIT + 2, { typed: 0.02 });
        }
        let building = buildings.get(short);
        if (!building) {
          const spot = M.filePlace(short, district.index);
          building = { x: spot.x, z: spot.z, name: short.split('/').pop(), floors: [], litAt: -1e9, touchedAt: 0 };
          buildings.set(short, building);
        }
        building.touchedAt = T;
        if (call.flow === 'write') {
          // a new floor: the first line of what was written
          const written = call.body.find(row => row.tone === 'add' || row.tone === 'code') || call.body[0];
          const text = Array.from((written ? written.text : call.head).replace(/^[+\-] /, '')).slice(0, 26).join('').trim();
          if (text) {
            building.floors.push({ text, key: mind.key });
            if (building.floors.length > FLOORS) building.floors.shift();
            light(building);
          }
        }
        // its name over the roof: bright for a write, dim for a read
        ctx.line(mind, building.name, building.x, ground + 4 + building.floors.length * FLOOR, building.z, 2.4,
          M.agentInk(mind.info, palette, call.flow === 'write' ? 0.18 : 0, call.flow === 'write' ? 1 : 0.75), 6, { typed: 0.01 });
      },
      frame(dt, now) {
        if (now - swept < 1) return;
        swept = now;
        const T = ctx.T();
        let lit = 0;
        for (const [path, building] of [...buildings]) {
          if (T - building.touchedAt > 900) { buildings.delete(path); continue; }       // a building nobody has touched goes dark for good
          if (lit < 5 && building.floors.length && T - building.litAt > LIT - 2 && T - building.touchedAt < 600) { light(building); lit += 1; }
        }
      },
      camera(now) {
        return { x: Math.sin(now * 0.03) * 60, y: ground + 150, z: 150, yaw: ctx.near(Math.sin(now * 0.021) * 0.12), pitch: -0.42 };
      },
      attend() {},
      forget(mind) {
        for (const [path, building] of [...buildings]) {
          building.floors = building.floors.filter(floor => floor.key !== mind.key);
          building.litAt = -1e9;
          if (!building.floors.length) buildings.delete(path);
        }
        for (const [name, district] of [...districts]) if (district.by === mind.key) districts.delete(name);
      },
      purge() { buildings.clear(); districts.clear(); },
      census() { return { buildings: buildings.size, districts: districts.size }; },
    };
  },
};
