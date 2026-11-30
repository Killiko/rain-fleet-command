// view_metro.js -- THE SUBWAY.
//
// The codebase as an underground map. Every file the fleet touches is a station, and it keeps its
// place; each mind is a line in its own colour, laid as it travels from station to station, the
// way a metro map is drawn: along, then up or down. The mind itself is the train, a bright mark
// that runs to the station it has just reached. Two trains in one station are two minds in one file.

const MAP_Z = -260;
const WIDTH = 330;
const HEIGHT = 150;
const SEGMENT_CAP = 1600;

export const view = {
  id: 'metro',
  label: 'The subway',
  blurb: 'The codebase as a metro map: files are stations, each mind lays a line between them and rides it as a train.',
  create(ctx) {
    const { M, THREE } = ctx;
    const stations = new Map();           // path -> { x, y, name, by, litAt, touchedAt }
    const state = new Map();              // mind key -> { at: station, from: station, leftAt, track: [[a, b]] }
    let lines = null;
    let swept = 0;
    function hash(text) {
      let h = 2166136261;
      for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
      return h >>> 0;
    }
    function stationOf(path, mind) {
      const short = M.shortPath(path);
      let station = stations.get(short);
      if (!station) {
        const h = hash(short);
        // on a grid, like a map: sixteen places across, nine down
        station = { path: short, x: ((h % 16) / 15 - 0.5) * WIDTH, y: (((h >>> 8) % 9) / 8 - 0.5) * HEIGHT, name: short.split('/').pop(), by: mind.key, litAt: -1e9, touchedAt: 0 };
        stations.set(short, station);
      }
      station.touchedAt = ctx.T();
      station.by = mind.key;
      return station;
    }
    function light(station, mind) {
      station.litAt = ctx.T();
      const palette = ctx.palette();
      ctx.line(mind, '◯', station.x, station.y, MAP_Z, 4.4, M.relativeInk(0, 0.25, 0.24, 1), 30, { typed: 0 });
      ctx.line(mind, station.name, station.x + 3.4, station.y - 3.4, MAP_Z, 2, M.agentInk(mind.info, palette, 0, 0.8), 30, { typed: 0.008, align: 0 });
    }
    function of(mind) {
      let s = state.get(mind.key);
      if (!s) { s = { at: null, from: null, leftAt: 0, track: [] }; state.set(mind.key, s); }
      return s;
    }
    function build() {
      if (lines || !ctx.scene) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SEGMENT_CAP * 6), 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(SEGMENT_CAP * 6), 3));
      lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, fog: false, depthWrite: false }));
      lines.frustumCulled = false;
      ctx.scene.add(lines);
    }
    return {
      ground: false,
      enter() { build(); if (lines) lines.visible = true; ctx.caption('The subway · a station is a file, a coloured line is a mind\'s journey · two trains in one station are two minds in one file'); },
      leave() { if (lines) lines.visible = false; for (const station of stations.values()) station.litAt = -1e9; },
      rows(mind, rows, line, call) {
        if (!call || !call.file) return;
        const s = of(mind);
        const station = stationOf(call.file, mind);
        light(station, mind);
        if (s.at === station) return;
        if (s.at) { s.track.push([s.at, station]); if (s.track.length > 60) s.track.shift(); }
        s.from = s.at; s.at = station; s.leftAt = ctx.T();
      },
      frame(dt, now) {
        const T = ctx.T();
        const palette = ctx.palette();
        let n = 0;
        const position = lines ? lines.geometry.getAttribute('position').array : null;
        const colour = lines ? lines.geometry.getAttribute('color').array : null;
        const segment = (x1, y1, x2, y2, rgb, lift) => {
          if (!position || n >= SEGMENT_CAP) return;
          const p = n * 6;
          position[p] = x1; position[p + 1] = y1; position[p + 2] = MAP_Z + lift; position[p + 3] = x2; position[p + 4] = y2; position[p + 5] = MAP_Z + lift;
          for (let c = 0; c < 6; c += 1) colour[p + c] = rgb[c % 3];
          n += 1;
        };
        let lane = 0;
        for (const mind of ctx.minds.values()) {
          const s = state.get(mind.key);
          lane += 1;
          if (!s || !s.at) continue;
          const rgb = M.agentRgb(mind.info, palette);
          const off = (lane % 5 - 2) * 0.7;                 // lines that share a street run side by side
          for (const [a, b] of s.track) {
            segment(a.x, a.y + off, b.x, a.y + off, rgb, 0);      // along
            segment(b.x, a.y + off, b.x, b.y + off, rgb, 0);      // then up or down
          }
          // the train: a bright bar that runs from the last station to this one in about two seconds
          const go = s.from ? Math.min(1, (T - s.leftAt) / 2) : 1;
          const fx = s.from ? s.from.x : s.at.x, fy = s.from ? s.from.y : s.at.y;
          const tx = go < 0.5 ? fx + (s.at.x - fx) * go * 2 : s.at.x;
          const ty = go < 0.5 ? fy : fy + (s.at.y - fy) * (go - 0.5) * 2;
          const white = [1, 1, 1];
          segment(tx - 3, ty + off, tx + 3, ty + off, white, 1);
          segment(tx - 3, ty + off + 0.9, tx + 3, ty + off + 0.9, rgb, 1);
        }
        if (lines) {
          lines.geometry.getAttribute('position').needsUpdate = true;
          lines.geometry.getAttribute('color').needsUpdate = true;
          lines.geometry.setDrawRange(0, n * 2);
        }
        if (now - swept > 1) {
          swept = now;
          let lit = 0;
          for (const [path, station] of [...stations]) {
            if (T - station.touchedAt > 900) { stations.delete(path); continue; }
            const mind = ctx.minds.get(station.by);
            if (mind && lit < 8 && T - station.litAt > 28 && T - station.touchedAt < 600) { light(station, mind); lit += 1; }
          }
        }
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        const s = ctx.locked() && ctx.current() ? state.get(ctx.current()) : null;
        if (s && s.at) return { x: s.at.x, y: s.at.y, z: MAP_Z + 110, yaw: ctx.near(0), pitch: 0 };
        return { x: Math.sin(now * 0.04) * 6, y: 0, z: MAP_Z + Math.max((HEIGHT + 30) / 0.72, (WIDTH + 50) / 1.25), yaw: ctx.near(0), pitch: 0 };
      },
      attend() {},
      forget(mind) {
        state.delete(mind.key);
        for (const [path, station] of [...stations]) if (station.by === mind.key) stations.delete(path);
        const standing = station => stations.get(station.path) === station;
        for (const s of state.values()) s.track = s.track.filter(([a, b]) => standing(a) && standing(b));
      },
      purge() { stations.clear(); state.clear(); },
      census() { return { stations: stations.size, lines: [...state.values()].reduce((sum, s) => sum + s.track.length, 0) }; },
    };
  },
};
