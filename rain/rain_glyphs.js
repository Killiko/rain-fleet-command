// rain_glyphs.js -- the glyph engine of the Rain page.
//
// One instanced quad per character, drawn from a glyph atlas the page paints
// itself from the vendored font (no asset is fetched off the box). There is NO
// post-processing: a glyph's glow is painted into its own atlas cell, so light
// exists only where a glyph is and the sky is black. The CPU
// only WRITES a glyph once, when it is born; everything after that (the
// white-hot head cooling, the line sinking, the crumble into rain, the trail
// fading) is a function of time in the vertex shader. So freezing the rain is
// one uniform that stops moving, and the camera still flies through it.

import * as THREE from 'three';

export const CELL_W = 26;                 // close to the font's own advance: letters stand as in a terminal, not spaced out
export const CELL_H = 48;
export const ATLAS_SIZE = 2048;
export const CELL_ASPECT = CELL_W / CELL_H;
/** The halo's blur in atlas pixels: small enough to stay inside a glyph's cell. */
export const HALO_BLUR = 6;

export class GlyphAtlas {
  constructor(fontFamily) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_SIZE; this.canvas.height = ATLAS_SIZE;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
    this.columns = Math.floor(ATLAS_SIZE / CELL_W);
    this.capacity = this.columns * Math.floor(ATLAS_SIZE / CELL_H);
    this.font = '500 38px ' + fontFamily;
    this.cells = new Map();
    this.next = 1;                      // cell 0 stays empty: an unknown glyph draws nothing
    this.dirty = false;
    this.uploadedAt = 0;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.anisotropy = 2;
    for (let code = 33; code < 127; code += 1) this.cell(String.fromCharCode(code));
    for (const ch of '▶◀⋯…·→←↑↓—–“”‘’•✓✗│─┌┐└┘├┤░▒▓') this.cell(ch);
  }

  /** The atlas cell of one character, painted on first use. -> cell number (0 = nothing to draw) */
  cell(ch) {
    if (ch === ' ' || ch === '\u{a0}' || ch === '') return 0;
    const known = this.cells.get(ch);
    if (known !== undefined) return known;
    if (this.next >= this.capacity) return this.cells.get('?') || 0;
    const index = this.next;
    this.next += 1;
    const x = (index % this.columns) * CELL_W;
    const y = Math.floor(index / this.columns) * CELL_H;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 1, y + 1, CELL_W - 2, CELL_H - 2);     // a clear border, so a neighbour never bleeds in
    ctx.clip();
    ctx.font = this.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalCompositeOperation = 'lighter';             // channels add: red is the stroke, green is its halo
    const wide = ctx.measureText(ch).width;
    let px = x + CELL_W / 2, py = y + CELL_H / 2 + 2;
    if (wide > CELL_W - 4) {                              // a wide glyph is squeezed into the cell, never cut
      ctx.translate(px, py);
      ctx.scale((CELL_W - 4) / wide, 1);
      px = 0; py = 0;
    }
    // GREEN: the same glyph, blurred. It is the glow, and it lives INSIDE the glyph's own cell, so no
    // glow can ever reach a pixel where no glyph is drawn: the sky stays black.
    ctx.shadowColor = '#00ff00';
    ctx.shadowBlur = HALO_BLUR;
    ctx.fillStyle = '#00ff00';
    ctx.fillText(ch, px, py);
    // RED: the sharp stroke
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ff0000';
    ctx.fillText(ch, px, py);
    ctx.restore();
    this.cells.set(ch, index);
    this.dirty = true;
    return index;
  }

  /** Does this box have a font that draws half-width katakana? (If not, cipher uses plain glyphs.) */
  static canDraw(sample, fontFamily) {
    try {
      const probe = document.createElement('canvas');
      probe.width = 48; probe.height = 48;
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      const paint = ch => {
        ctx.clearRect(0, 0, 48, 48);
        ctx.font = '32px ' + fontFamily; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
        ctx.fillText(ch, 4, 24);
        return ctx.getImageData(0, 0, 48, 48).data.join(',');
      };
      const missing = paint('\u{10ffff}');
      return paint(sample) !== missing && paint(sample) !== paint('\u{e000}');
    } catch (_) { return false; }
  }

  /** Upload new glyphs, at most a few times a second (the atlas is 16 MB on the GPU). */
  flush(nowMs) {
    if (!this.dirty || nowMs - this.uploadedAt < 300) return;
    this.texture.needsUpdate = true;
    this.dirty = false;
    this.uploadedAt = nowMs;
  }

  uv(index, out, at) {
    out[at] = (index % this.columns) * CELL_W / ATLAS_SIZE;
    out[at + 1] = 1 - (Math.floor(index / this.columns) + 1) * CELL_H / ATLAS_SIZE;
  }
}

const VERTEX = /* glsl */ `
uniform float uTime;
uniform vec2 uCell;
uniform float uAspect;
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uInk;
uniform float uTwist;
uniform float uRadius;
attribute vec3 aAnchor;
attribute vec3 aOffset;
attribute vec4 aTime;
attribute vec4 aGlyph;
attribute vec4 aColor;
varying vec2 vUv;
varying vec4 vColor;
varying float vHot;

float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

// the same arithmetic as hslToRgb in rain_model.js
vec3 hsl2rgb(float h, float s, float l) {
  vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return vec3(l) + s * (k - 0.5) * (1.0 - abs(2.0 * l - 1.0));
}

void main() {
  float t0 = aTime.x;
  float born = aTime.y;
  float life = aTime.z;
  float speed = aTime.w;
  float size = aGlyph.z;
  float age = uTime - born;
  float alive = step(0.0, age);
  vec2 off = aOffset.xy;
  vec3 anchor = aAnchor;
  float fade = 1.0;
  if (aGlyph.w > 4.5) {
    // A scrolling glyph (mode 5): its line rides at a steady speed (up when speed is negative), and at
    // the end of its life it simply fades: a line leaving a screen, not a line falling.
    float ride = max(uTime - t0, 0.0);
    off.y -= speed * ride;
    fade = clamp(1.0 - (ride - life) / 0.5, 0.0, 1.0);
  } else if (aGlyph.w > 3.5) {
    // A drifting glyph (mode 4): its line travels along the world's depth axis, toward the eye when
    // speed is positive and away into the dark when it is negative; then it lets go like any other.
    float ride = max(uTime - t0, 0.0);
    anchor.z += speed * ride;
    float over = max(0.0, ride - life - hash(aOffset.z) * 0.3);
    off.y -= 20.0 * over * over;
    off.x += (hash(aOffset.z + 7.0) - 0.5) * 2.0 * over;
    fade = clamp(1.0 - over / 1.1, 0.0, 1.0);
  } else if (aGlyph.w > 1.5) {
    // A helix glyph: its line sinks AND turns about the mind's vertical axis (mode 2 one way, mode 3
    // the other). It is born at the front, facing the reader, and winds away behind the axis, dimming
    // as it turns, until it lets go. The line itself stays level and faces the camera: it can be read.
    float ride = max(uTime - t0, 0.0);
    float phi = ride * uTwist * (aGlyph.w > 2.5 ? -1.0 : 1.0);
    anchor += vec3(uRadius * sin(phi), -speed * ride, uRadius * (cos(phi) - 1.0));
    float over = max(0.0, ride - life - hash(aOffset.z) * 0.3);
    off.y -= 20.0 * over * over;
    off.x += (hash(aOffset.z + 7.0) - 0.5) * 2.0 * over;
    float facing = 0.5 + 0.5 * cos(phi);
    fade = mix(0.14, 1.0, facing * facing) * clamp(1.0 - over / 1.1, 0.0, 1.0);
    fade *= 0.92 + 0.08 * sin(uTime * 2.6 + aOffset.z * 40.0);
  } else if (aGlyph.w < 0.5) {
    // A sheet glyph: it rides its line down, then lets go and falls as rain.
    float ride = max(uTime - t0, 0.0);
    off.y -= speed * ride;
    // It lets go only at the very bottom, almost together with its row, and is gone quickly: letters
    // must not hang scattered over the rows still being read above the edge.
    float over = max(0.0, ride - life - hash(aOffset.z) * 0.3);
    off.y -= 20.0 * over * over;
    off.x += (hash(aOffset.z + 7.0) - 0.5) * 2.0 * over;
    fade = mix(1.0, 0.5, clamp(ride / max(life, 0.001), 0.0, 1.0));
    fade *= clamp(1.0 - over / 1.1, 0.0, 1.0);
    fade *= 0.92 + 0.08 * sin(uTime * 2.6 + aOffset.z * 40.0);
  } else {
    // A strand glyph: it stays where it is and the light passes through it. The head swells as it
    // lights, like a drop catching the light, and settles.
    fade = exp(-max(age, 0.0) / max(life, 0.001));
    off.y -= speed * max(age, 0.0);
    size *= 1.0 + 0.4 * exp(-max(age, 0.0) * 5.0);
  }
  vec4 mv = modelViewMatrix * vec4(anchor, 1.0);
  mv.xy += off + position.xy * vec2(size * uAspect, size);
  float depth = -mv.z;
  float fog = clamp((uFogFar - depth) / (uFogFar - uFogNear), 0.0, 1.0);
  float nearFade = smoothstep(3.0, 16.0, depth);
  // distant rain fades to NOTHING: a floor here would add up to a haze over a black sky
  float a = alive * fade * aColor.a * fog * fog * nearFade;
  gl_Position = projectionMatrix * mv;
  if (a < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vUv = aGlyph.xy + uv * uCell;
  // A colour whose first number is above 5 is RELATIVE to the palette's ink: (10.5 + hue offset, share
  // of the ink's saturation, 0.5 + lightness offset). Changing uInk recolours every such glyph already
  // on screen, in hue, saturation and lightness.
  vec3 rgb = aColor.rgb;
  if (aColor.r > 5.0) rgb = hsl2rgb(fract(uInk.x + aColor.r - 10.5 + 1.0), clamp(uInk.y * aColor.g, 0.0, 1.0), clamp(uInk.z + aColor.b - 0.5, 0.05, 0.97));
  vColor = vec4(rgb, a);
  vHot = alive * exp(-max(age, 0.0) * 3.4);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec3 uHot;
uniform float uGlow;
varying vec2 vUv;
varying vec4 vColor;
varying float vHot;

void main() {
  // red is the stroke, green the stroke blurred: the halo is the light outside the stroke. Both are
  // zero where the atlas is black, so this shader can only ever light a glyph's own cell.
  vec4 cell = texture2D(uAtlas, vUv);
  float ink = cell.r;
  float halo = max(cell.g - cell.r, 0.0) * uGlow * (0.4 + vHot);
  float a = (ink + halo) * vColor.a * (1.0 + vHot * 1.1);
  if (a < 0.004) discard;
  vec3 colour = mix(vColor.rgb, uHot, vHot * 0.9);
  gl_FragColor = vec4(colour, a);
}
`;

/** How many floats each instance attribute carries. */
const LAYOUT = [['aAnchor', 3], ['aOffset', 3], ['aTime', 4], ['aGlyph', 4], ['aColor', 4]];

export class GlyphField {
  /**
   * capacity: the most glyphs alive at once (past that, the oldest in turn is overwritten).
   * Only the slots in use are drawn (count), and a slot whose glyph has gone dark is used again.
   * onShaderError: told when the GPU refuses the program, in the GPU's own words.
   */
  constructor(atlas, capacity, options = {}) {
    this.atlas = atlas;
    this.capacity = capacity;
    this.count = 0;                       // slots in use: the GPU draws this many instances, not the capacity
    this.scan = 0;                        // where the search for a dark slot goes on
    this.expiry = new Float32Array(capacity);       // rain-time at which each slot's glyph is dark for good
    // Slots written since the last upload, as TWO spans: dark slots taken again lie below the count the
    // last frame drew (base), new ones at or above it. One span over both would re-send everything between.
    this.base = 0;
    this.lowFrom = capacity; this.lowTo = -1;
    this.highFrom = capacity; this.highTo = -1;
    this.wholeNext = false;               // a clear touched glyphs anywhere in the field: the next upload is the whole buffer
    this.written = 0;
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(quad.getIndex());
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    this.attributes = {};
    for (const [name, size] of LAYOUT) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      this.attributes[name] = attribute;
    }
    geometry.instanceCount = 0;
    this.geometry = geometry;
    this.uniforms = {
      uTime: { value: 0 },
      uAtlas: { value: atlas.texture },
      uCell: { value: new THREE.Vector2(CELL_W / ATLAS_SIZE, CELL_H / ATLAS_SIZE) },
      uAspect: { value: CELL_ASPECT },
      uFogNear: { value: options.fogNear == null ? 60 : options.fogNear },
      uFogFar: { value: options.fogFar == null ? 900 : options.fogFar },
      uInk: { value: [0.36, 1, 0.6] },        // hue (turns), saturation, lightness: plain arrays, so a rig can read them
      uHot: { value: [0.9, 1, 0.94] },
      uGlow: { value: 0.5 },
      uTwist: { value: 0.22 },                // radians a second a helix line turns about its axis
      uRadius: { value: 44 },                 // how far from that axis it rides
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      transparent: true, depthWrite: false, depthTest: options.depthTest !== false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = options.renderOrder || 0;
  }

  /**
   * Write one glyph. mode 0 rides a sheet line (life = seconds until it lets
   * go), mode 1 is a strand cell (life = how slowly its light fades), mode 2
   * and 3 ride a helix line (as mode 0, turning about the anchor's axis), mode 4
   * drifts along the world's depth axis at `speed` (toward the eye when positive),
   * mode 5 scrolls like mode 0 and fades at its end instead of falling.
   * -> the slot written, or -1 when the character draws nothing.
   */
  put(ch, ax, ay, az, ox, oy, t0, born, life, speed, size, mode, r, g, b, a) {
    const cell = this.atlas.cell(ch);
    if (!cell) return -1;
    const i = this.slot();
    const A = this.attributes;
    let p = i * 3;
    A.aAnchor.array[p] = ax; A.aAnchor.array[p + 1] = ay; A.aAnchor.array[p + 2] = az;
    A.aOffset.array[p] = ox; A.aOffset.array[p + 1] = oy; A.aOffset.array[p + 2] = Math.random();
    p = i * 4;
    A.aTime.array[p] = t0; A.aTime.array[p + 1] = born; A.aTime.array[p + 2] = life; A.aTime.array[p + 3] = speed;
    this.atlas.uv(cell, A.aGlyph.array, p);
    A.aGlyph.array[p + 2] = size; A.aGlyph.array[p + 3] = mode;
    A.aColor.array[p] = r; A.aColor.array[p + 1] = g; A.aColor.array[p + 2] = b; A.aColor.array[p + 3] = a;
    // when this glyph will have gone dark for good (the shader's own arithmetic, with room to spare):
    // a strand cell fades as exp(-age / life); every other kind lets go or fades shortly after its life
    const dark = mode > 0.5 && mode < 1.5 ? born + life * 6 + 0.5 : Math.max(t0, born) + life + (mode > 4.5 ? 1 : 2.4);
    // a time that is not a number would hold its slot for ever: such a glyph is given a minute
    this.expiry[i] = Number.isFinite(dark) ? dark : this.uniforms.uTime.value + 60;
    if (i < this.base) { if (i < this.lowFrom) this.lowFrom = i; if (i > this.lowTo) this.lowTo = i; }
    else { if (i < this.highFrom) this.highFrom = i; if (i > this.highTo) this.highTo = i; }
    this.written += 1;
    return i;
  }

  /**
   * A slot for a new glyph. One that has gone dark is taken again before the field grows, so the
   * number of glyphs the GPU is asked to draw follows what is ALIVE, not what the field could hold:
   * a quiet fleet costs a quiet frame. (The field used to be a ring, drawn whole every frame.)
   */
  slot() {
    const now = this.uniforms.uTime.value;
    for (let tries = 0; tries < 8 && this.count > 0; tries += 1) {
      const i = this.scan;
      this.scan = (this.scan + 1) % this.count;
      if (this.expiry[i] <= now) return i;
    }
    if (this.count < this.capacity) { this.count += 1; return this.count - 1; }
    const i = this.scan;                  // full, and nothing near has gone dark: the next in turn is overwritten
    this.scan = (this.scan + 1) % this.count;
    return i;
  }

  /** Send what was written since the last frame to the GPU (one span), and draw only as far as anything is alive. */
  commit() {
    const now = this.uniforms.uTime.value;
    // the drawn count falls back as the glyphs at its end go dark
    while (this.count > 0 && this.count - 1 > this.highTo && this.count - 1 > this.lowTo && this.expiry[this.count - 1] <= now) this.count -= 1;
    if (this.scan >= this.count) this.scan = 0;
    this.geometry.instanceCount = this.count;
    const wrote = this.lowTo >= 0 || this.highTo >= 0;
    if (!wrote && !this.wholeNext) { this.base = this.count; return; }
    // ⚠ A clear() zeroes alphas ANYWHERE in the field. If the same frame also wrote new glyphs, sending
    // only the written span would leave the cleared glyphs lit on the GPU: text the page was told to
    // forget would stay on screen. So after a clear everything that can be DRAWN goes: every slot below
    // the count (a slot beyond it is never drawn, and is written afresh before the count reaches it).
    for (const [name, size] of LAYOUT) {
      const attribute = this.attributes[name];
      if (!wrote && name !== 'aColor') continue;            // nothing was written: only colours changed
      attribute.clearUpdateRanges();
      if (this.wholeNext) {
        if (this.count > 0) attribute.addUpdateRange(0, this.count * size);
        else continue;                                      // nothing is drawn at all: nothing to send
      } else {
        if (this.lowTo >= 0) attribute.addUpdateRange(this.lowFrom * size, (this.lowTo - this.lowFrom + 1) * size);
        if (this.highTo >= 0) attribute.addUpdateRange(this.highFrom * size, (this.highTo - this.highFrom + 1) * size);
      }
      attribute.needsUpdate = true;
    }
    this.base = this.count;
    this.lowFrom = this.capacity; this.lowTo = -1;
    this.highFrom = this.capacity; this.highTo = -1;
    this.wholeNext = false;
  }

  /** Every glyph gone at once: the privacy screen changed, or one agent's text is no longer its own. */
  clear(predicate) {
    const colour = this.attributes.aColor.array;
    if (!predicate) { colour.fill(0); this.expiry.fill(0); this.count = 0; this.scan = 0; }
    else for (let i = 0; i < this.capacity; i += 1) if (predicate(i)) { colour[i * 4 + 3] = 0; this.expiry[i] = 0; }
    this.wholeNext = true;                // commit() sends the whole colour buffer before the next draw
  }

  setTime(t) { this.uniforms.uTime.value = t; }

  /** How much each glyph's own halo shows: 0 is none. */
  setGlow(amount) { this.uniforms.uGlow.value = amount; }

  /** The palette: ink as [hue, saturation, lightness], hot as [r, g, b]. Takes effect on the next frame, for every glyph. */
  setInk(ink, hot) {
    this.uniforms.uInk.value = [ink[0], ink[1], ink[2]];
    this.uniforms.uHot.value = [hot[0], hot[1], hot[2]];
  }
}
