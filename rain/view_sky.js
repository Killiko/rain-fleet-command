// view_sky.js -- THE NIGHT SKY.
//
// Every file the fleet touches is a star, and it stays where it is: the same file is always the
// same star. A mind that goes from one file to another draws a line between them in its own
// colour, so each task becomes a constellation that forms while you watch, and what the mind is
// saying is written beside the star it stands on. Two minds meeting on one file meet on one star.
// The sky starts empty each time the page opens: it knows only what it has seen.

const DOME = 300;             // how far away the stars hang
const STAR_LIFE = 30;         // seconds a star's light is held before it is lit again
const SEGMENT_CAP = 600;

export const view = {
  id: 'sky',
  label: 'The night sky',
  blurb: 'Every file is a star; each mind draws a line from file to file, so a task becomes a constellation.',
  create(ctx) {
    const { M, THREE } = ctx;
    const stars = new Map();              // path -> { x, y, z, name, by, litAt, touchedAt }
    const districts = new Map();          // district -> index (in order of first touch)
    const at = new Map();                 // mind key -> { star, lines: [], nextLine }
    const segments = [];                  // { key, a, b, rgb, born }
    let lines = null;
    let dirty = false;
    let swept = 0;

    function hash(text) {
      let h = 2166136261;
      for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
      return h >>> 0;
    }
    function starOf(path, mind) {
      const short = M.shortPath(path);
      let star = stars.get(short);
      if (!star) {
        const district = M.districtOf(short);
        if (!districts.has(district)) districts.set(district, districts.size);
        const d = districts.get(district);
        const h = hash(short);
        const azimuth = (d % 2 ? -1 : 1) * Math.ceil(d / 2) * 0.5 + ((h & 0xff) / 255 - 0.5) * 0.42;
        const elevation = 0.2 + ((h >>> 8) & 0xff) / 255 * 0.78;
        star = { x: DOME * Math.cos(elevation) * Math.sin(azimuth), y: DOME * Math.sin(elevation), z: -DOME * Math.cos(elevation) * Math.cos(azimuth),
          name: short.split('/').pop(), by: mind.key, litAt: -1e9, touchedAt: 0 };
        stars.set(short, star);
      }
      star.touchedAt = ctx.T();
      star.by = mind.key;
      return star;
    }
    function light(star, mind) {
      const palette = ctx.palette();
      star.litAt = ctx.T();
      ctx.line(mind, '✦', star.x, star.y, star.z, 7, M.relativeInk(0, 0.3, 0.26, 1), STAR_LIFE, { typed: 0 });
      ctx.line(mind, star.name, star.x + 5, star.y, star.z, 3.4, M.agentInk(mind.info, palette, -0.04, 0.7), STAR_LIFE, { typed: 0.01, align: 0 });
    }
    function build() {
      if (lines || !ctx.scene) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SEGMENT_CAP * 6), 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(SEGMENT_CAP * 6), 3));
      lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85,
        fog: false, depthWrite: false }));
      lines.frustumCulled = false;
      ctx.scene.add(lines);
    }
    function redraw() {
      if (!lines) return;
      const T = ctx.T();
      const position = lines.geometry.getAttribute('position');
      const colour = lines.geometry.getAttribute('color');
      for (let i = segments.length - 1; i >= 0; i -= 1) if (T - segments[i].born > 900) segments.splice(i, 1);
      segments.forEach((s, i) => {
        const fade = Math.max(0.12, 1 - (T - s.born) / 500);
        position.array.set([s.a.x, s.a.y, s.a.z, s.b.x, s.b.y, s.b.z], i * 6);
        colour.array.set([s.rgb[0] * fade, s.rgb[1] * fade, s.rgb[2] * fade, s.rgb[0] * fade, s.rgb[1] * fade, s.rgb[2] * fade], i * 6);
      });
      position.needsUpdate = true;
      colour.needsUpdate = true;
      lines.geometry.setDrawRange(0, segments.length * 2);
      dirty = false;
    }
    function of(mind) {
      let s = at.get(mind.key);
      if (!s) { s = { star: null, lines: [], nextLine: 0 }; at.set(mind.key, s); }
      return s;
    }

    return {
      ground: false,
      enter() { build(); if (lines) lines.visible = true; dirty = true; ctx.caption('The night sky · every file a star, every mind a line between them · drag to look around'); },
      leave() { if (lines) lines.visible = false; for (const s of at.values()) s.lines.length = 0; for (const star of stars.values()) star.litAt = -1e9; },
      rows(mind, rows, line, call) {
        const s = of(mind);
        if (call && call.file) {
          const star = starOf(call.file, mind);
          if (s.star && s.star !== star && segments.length < SEGMENT_CAP) {
            segments.push({ key: mind.key, a: s.star, b: star, rgb: M.agentRgb(mind.info, ctx.palette()), born: ctx.T() });
            dirty = true;
          }
          s.star = star;
          light(star, mind);
        }
        const first = rows.find(row => row.tone !== 'note');
        if (first && s.star) { s.lines.push(first); if (s.lines.length > 30) s.lines.splice(0, s.lines.length - 30); }
      },
      frame(dt, now) {
        const T = ctx.T();
        const palette = ctx.palette();
        for (const mind of ctx.minds.values()) {
          const s = at.get(mind.key);
          if (!s || !s.star || !s.lines.length || T < s.nextLine) continue;
          const row = s.lines.shift();
          s.nextLine = T + 0.6;
          // what the mind is saying, written under the star it stands on
          ctx.line(mind, Array.from(row.text).slice(0, 60).join(''), s.star.x, s.star.y - 6.5, s.star.z, 3.9,
            M.rowColour(mind.info, row.tone, palette), 3.6, { typed: 0.012 });
        }
        if (now - swept > 1) {
          swept = now;
          // a star whose light is running out is lit again while anybody still remembers it (a few a second,
          // so a sky that was left and come back to does not relight all at once); one nobody has touched
          // for a quarter of an hour goes out for good
          let lit = 0;
          for (const [path, star] of [...stars]) {
            if (T - star.touchedAt > 900) { stars.delete(path); continue; }
            const mind = ctx.minds.get(star.by);
            if (mind && lit < 8 && T - star.litAt > STAR_LIFE - 2 && T - star.touchedAt < 600) { light(star, mind); lit += 1; }
          }
          dirty = true;
        }
        if (dirty) redraw();
      },
      camera(now) {
        const s = ctx.current() && ctx.locked() ? at.get(ctx.current()) : null;
        if (s && s.star) {
          return { x: 0, y: 0, z: 0, yaw: ctx.near(Math.atan2(-s.star.x, -s.star.z)), pitch: Math.asin(Math.max(-1, Math.min(1, s.star.y / DOME))) - 0.08 };
        }
        return { x: 0, y: 0, z: 0, yaw: ctx.near(Math.sin(now * 0.021) * 0.8), pitch: 0.5 + Math.sin(now * 0.033) * 0.12 };
      },
      attend() {},
      forget(mind) {
        at.delete(mind.key);
        for (let i = segments.length - 1; i >= 0; i -= 1) if (segments[i].key === mind.key) segments.splice(i, 1);
        for (const [path, star] of [...stars]) if (star.by === mind.key) stars.delete(path);
        dirty = true;
        redraw();
      },
      purge() { stars.clear(); districts.clear(); at.clear(); segments.length = 0; dirty = true; redraw(); },
      /** for the rig: what the sky holds */
      census() { return { stars: stars.size, segments: segments.length }; },
    };
  },
};
