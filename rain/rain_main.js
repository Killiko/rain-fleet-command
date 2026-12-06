// rain_main.js -- the Rain page: the scene, the camera and the words around it.
//
// WHAT THIS IS. Every agent in the fleet is a sheet of its own real text,
// typed by a white-hot head and sinking; a line that reaches the bottom lets
// go and falls as rain. The rain around you is made of the same characters.
// A write falls as a bolt into the engine below (the ground: the files really
// touched); a read rises out of it. Space stops time and the camera keeps
// flying, so the rain can be read where it hangs.
//
// WHAT IT IS NOT. A second projection of agent text: every character comes
// from rain_feed.js, which reads the server's screened door and tells this file
// when to forget (purge / reset). This file never keeps text past those calls.

import * as THREE from 'three';
import { GlyphAtlas, GlyphField, CELL_ASPECT } from './rain_glyphs.js';
import { createFeed } from './rain_feed.js';
import * as M from './rain_model.js';
import { frameGate } from './frame_pacing.js';
import { createMockServer } from '../mock/mock_fleet.js';
import { VIEW_FILES } from './rain_views.js';

const FONT = '"Chivo Mono", ui-monospace, "DejaVu Sans Mono", monospace';
const GLYPH = 1.7;                        // world height of one sheet character cell
const CHAR_W = GLYPH * CELL_ASPECT;
const LINE_H = GLYPH;
const SHEET_W = M.COLS * CHAR_W;
const SHEET_H = M.ROWS * LINE_H;
const FALL = LINE_H * 4;                  // a line sinks four rows a second
const LINE_LIFE = SHEET_H / FALL;         // seconds a line rides before it lets go
const ROW_EVERY = LINE_H / FALL;          // so two lines never share a row
const TYPE_TIME = 0.2;                    // seconds the head takes to cross a row
const GROUND_Y = -96;
const GRID_CELL = 30;
const FOV = 50;
const READ_DEPTH = 68;                    // the closest the camera stands to a sheet it reads
const READ_YAW = 0.3;                     // how far it turns to look past that sheet
const READ_SHIFT = 0.22;                  // how far off-centre the sheet stands (share of half the view)
const READ_WIDTH = 0.54;                  // the share of half the view a sheet's half-width may take
const RAIN_FRONT = 52;                    // real rain falls in fronts this far apart in depth
const RAIN_FLIGHT = 7;                    // and the camera flies forward through it this fast (units a second)
const HELIX_LIFE = LINE_LIFE * 2.1;       // seconds a line winds down the helix before it lets go (about half a turn)
const RAIN_RING = 120000;                 // glyphs of loose rain and streams alive at once (a ring)
const POUR_GLYPHS = 7000;                // stream glyphs born per SECOND at most (whatever the frame rate): the ring then lasts a stream's whole life
const SEED_LINES = 6;                     // history shown when a mind is first seen
const RECORD_CAP = 400;                   // records the reader keeps per mind
const PLATE_ALPHA = 0.9;                  // the slab behind a board, all there (an idle board fades it away)
const POLL = { streams: 1000, tree: 5000, children: 6000, landings: 6000, room: 5000, questions: 7000, waiting: 15000 };

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── the words around the scene ───────────────────────────────────────────────
const ui = {
  stage: $('rain-stage'), boot: $('rain-boot'), status: $('rain-status'), flash: $('rain-flash'),
  labels: $('rain-labels'), minds: $('rain-minds'), ticker: $('rain-ticker'), banner: $('rain-banner'),
  statMinds: $('stat-minds'), statFall: $('stat-fall'), statCalls: $('stat-calls'), statCost: $('stat-cost'), fps: $('set-fps'),
  flowIn: $('flow-in'), flowOut: $('flow-out'), flowText: $('flow-text'),
  freeze: $('btn-freeze'), auto: $('btn-auto'), overview: $('btn-overview'), readerBtn: $('btn-reader'),
  help: $('btn-help'), helpCard: $('rain-help'), speed: $('stat-speed'),
  colour: $('btn-colour'), settings: $('rain-settings'), presets: $('set-presets'), custom: $('set-custom'), density: $('set-density'),
  glow: $('set-glow'), calls: $('rain-calls-list'), view: $('set-view'), viewBtn: $('btn-view'), helixBtn: $('btn-helix'),
  viewsBtn: $('btn-views'), views: $('rain-views'), viewList: $('view-list'), caption: $('rain-caption'), sound: $('btn-sound'),
  reader: $('rain-reader'), readerTitle: $('reader-title'), readerMeta: $('reader-meta'),
  readerBody: $('reader-body'), readerHold: $('reader-hold'), readerClose: $('reader-close'),
};

const notes = new Map();                  // source -> words; shown together, plainly
function note(source, text) {
  if (text) notes.set(source, text); else notes.delete(source);
  const lines = [...notes.entries()].map(([name, words]) => name + ': ' + words);
  ui.status.textContent = lines.join('\n');
  ui.status.hidden = !lines.length;
}
window.addEventListener('error', event => note('page error', String(event.message || event.error || 'unknown')));
window.addEventListener('unhandledrejection', event => note('page error', String((event.reason && event.reason.message) || event.reason)));

// ── state ────────────────────────────────────────────────────────────────────
const minds = new Map();                  // stream key -> mind
let slots = new Map();
let T = 0;                                // rain time: stops in bullet time
let timeScale = 1;
let frozen = false;
let kana = true;
let current = null;                       // key of the mind the camera attends
let mode = 'auto';                        // auto | manual | locked | overview
let manualUntil = 0;
let lastSwitch = 0;
let readerKey = null;
let readerHold = false;
let sawText = false;
const flow = [];                          // [realSeconds, charsIn, charsOut, rowsSpawnedChars, calls]
const SETTINGS_KEY = 'rain:settings:v1';
function storedSetting() {
  try { return M.readSetting(window.localStorage.getItem(SETTINGS_KEY)); } catch (_) { return M.readSetting(null); }
}
let setting = storedSetting();            // { preset, custom, density }: what the owner chose, kept per browser
let palette = M.makePalette(setting.preset, setting.custom);
let grid = null;
let warp = 1;                             // a dip into slow motion whenever the camera turns to another mind
let opened = false;                       // the opening curtain has fallen
let orbit = null;                         // bullet time: what the camera circles while time stands still
let wind = 0;                             // how far the rain leans, in cells sideways per cell fallen: it gusts
let flight = null;                        // real rain: where and when the flight through it began
const parallax = { x: 0, y: 0, tx: 0, ty: 0 };
const districts = new Map();              // district -> { index, labelAt }

let renderer = null, scene = null, camera = null, atlas = null, sheets = null, rain = null;
let sheetOwner = null, rainOwner = null;
const rings = [];
const HOME = Object.freeze({ x: SHEET_W / 2, y: 30, z: 320, yaw: 0, pitch: -0.05 });
const cam = { ...HOME };
const goal = { ...cam };
const keys = new Set();
const right = new THREE.Vector3(), up = new THREE.Vector3(), forward = new THREE.Vector3();
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

function setupScene() {
  const canvas = $('rain-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    note('shader', (gl.getShaderInfoLog(vertex) || '') + ' ' + (gl.getShaderInfoLog(fragment) || '')
      + ' ' + (gl.getProgramInfoLog(program) || ''));
  };
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x000000, 140, 1200);
  camera = new THREE.PerspectiveCamera(FOV, 1, 1, 3000);
  camera.rotation.order = 'YXZ';
  kana = GlyphAtlas.canDraw('ｦ', FONT);
  atlas = new GlyphAtlas(FONT);
  rain = new GlyphField(atlas, RAIN_RING, { renderOrder: 1, fogNear: 80, fogFar: 1000 });
  // sheets stay visible much farther than the loose rain: Overview stands a large fleet's back rows over a thousand units away
  sheets = new GlyphField(atlas, 64000, { renderOrder: 2, fogNear: 110, fogFar: 2400 });
  rainOwner = new Int16Array(rain.capacity);
  sheetOwner = new Int16Array(sheets.capacity);
  scene.add(rain.mesh, sheets.mesh);
  resize();
  window.addEventListener('resize', resize);
}

// ── colour ───────────────────────────────────────────────────────────────────
function buildGrid() {
  if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); }
  grid = new THREE.GridHelper(GRID_CELL * 120, 120, palette.grid[0], palette.grid[1]);
  grid.position.y = GROUND_Y;
  grid.material.transparent = true;
  grid.material.opacity = 0.55;
  grid.material.depthWrite = false;
  scene.add(grid);
}

/**
 * Put the chosen palette on everything: the panels (CSS variables), the sky, the plates, the
 * ground, the labels and the ink the glyph shader resolves relative colours against. Nothing is
 * reloaded and nothing falling is lost: the rain already on screen changes colour with the rest.
 */
function applyPalette() {
  palette = M.makePalette(setting.preset, setting.custom);
  const root = document.documentElement.style;
  for (const [name, value] of Object.entries(palette.css)) root.setProperty(name, value);
  for (const [name, hex] of Object.entries(M.EVENT_COLOURS)) root.setProperty('--' + name, hex);
  if (renderer) {
    renderer.setClearColor(palette.space, 1);
    scene.fog.color.set(palette.space);
    rain.setInk(palette.ink, palette.hot);
    sheets.setInk(palette.ink, palette.hot);
    // the glow is each glyph's own halo, drawn by the glyph shader: nothing is ever drawn over the black sky
    rain.setGlow(M.GLOW_AMOUNT[setting.glow]);
    sheets.setGlow(M.GLOW_AMOUNT[setting.glow]);
    for (const mind of minds.values()) if (mind.plate) mind.plate.material.color.set(palette.plate);
    buildGrid();
    grid.visible = !plugin() || plugin().ground === true;        // a view under an open sky has no ground
  }
  for (const mind of minds.values()) paintMind(mind);
  for (const button of ui.presets.children) button.setAttribute('aria-pressed', String(button.dataset.preset === palette.id));
  for (const button of ui.density.children) button.setAttribute('aria-pressed', String(Number(button.dataset.density) === setting.density));
  for (const button of ui.glow.children) button.setAttribute('aria-pressed', String(button.dataset.glow === setting.glow));
  for (const button of ui.fps.children) button.setAttribute('aria-pressed', String(Number(button.dataset.fps) === setting.fps));
  for (const button of ui.view.children) button.setAttribute('aria-pressed', String(button.dataset.view === setting.view));
  for (const button of ui.viewList.children) button.setAttribute('aria-pressed', String(button.dataset.view === setting.view));
  ui.sound.hidden = !(plugin() && plugin().sound === true);
  ui.sound.setAttribute('aria-pressed', String(soundOn));
  const shown = VIEW_LIST.find(view => view.id === setting.view);
  ui.viewsBtn.textContent = 'View: ' + (shown ? shown.label : 'Boards');
  ui.viewBtn.setAttribute('aria-pressed', String(setting.view === 'rain'));
  ui.helixBtn.setAttribute('aria-pressed', String(setting.view === 'helix'));
  document.body.dataset.view = setting.view;
  // in real rain there is no board, so no slab behind one: the streams fall through open depth
  for (const mind of minds.values()) if (mind.plate) mind.plate.visible = setting.view === 'boards' && mind.presence > 0;
  if (ui.custom.value !== setting.custom) ui.custom.value = setting.custom;
  document.body.dataset.palette = palette.id;
}

function choose(change) {
  // changing the view takes the boards (or lets the streams fade) at once: the two never draw over each other
  if (change.view && change.view !== setting.view) {
    const leaving = plugin();
    const entering = plugins.get(change.view) || null;
    if (soundOn) { viewDo(leaving, setting.view, 'setSound', false); soundOn = false; }
    viewDo(leaving, setting.view, 'leave');
    if (sheets) sheets.clear();
    // a view of its own leaves nothing behind and finds nothing waiting: its glyphs are its own
    if ((leaving || entering) && rain) rain.clear();
    if (leaving || entering) for (const mind of minds.values()) { mind.queue.length = 0; mind.streams.length = 0; }
    // the camera comes back by the short way round, however far a view has turned it
    cam.yaw -= TURN * Math.round(cam.yaw / TURN); goal.yaw = cam.yaw; orbit = null;
    if (mode !== 'manual') setMode('auto');
    viewTools.caption('');
    // going to real rain, the rows waiting for a board fall instead; between boards and helix they simply keep their turn
    if (change.view === 'rain') for (const mind of minds.values()) { toStreams(mind, mind.queue); mind.queue.length = 0; }
    if (change.view === 'rain' && mode !== 'manual') setMode('auto');
    flight = null;                          // a new flight starts from wherever the camera is
  }
  const entered = change.view && change.view !== setting.view ? plugins.get(change.view) || null : null;
  setting = { ...setting, ...change };
  try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(setting)); } catch (_) { /* kept for this visit only */ }
  viewDo(entered, setting.view, 'enter');
  applyPalette();
}

/** A view is whole when it has every required part of the contract; half a view is refused. -> the view */
function wholeView(built) {
  for (const part of ['enter', 'leave', 'rows', 'frame', 'camera', 'attend', 'forget', 'purge', 'census']) {
    if (!built || typeof built[part] !== 'function') throw new Error('it has no ' + part + '()');
  }
  return built;
}

/**
 * Load the views of their own, one by one. A file that will not load, or a view that cannot be built,
 * is left out of the chooser and named in the red box; nothing else is touched by its failure.
 */
async function loadViews() {
  for (const file of VIEW_FILES) {
    try {
      const view = (await import(file)).view;
      // an id that is missing, a built-in's, or already taken would hijack another view: it is refused
      if (!view || typeof view.id !== 'string' || !view.id || M.BUILT_IN_VIEWS.includes(view.id) || plugins.has(view.id)) {
        throw new Error('its id is missing or already taken');
      }
      const built = wholeView(view.create(viewTools));
      plugins.set(view.id, built);
      viewModules.set(view.id, view);
      VIEW_LIST.push({ id: view.id, label: view.label, blurb: view.blurb });
    } catch (error) {
      note('views', 'a view could not be loaded and is left out (' + String(file).slice(0, 60) + ': ' + String((error && error.message) || error) + ')');
    }
  }
}

function toggleViews(open) {
  ui.views.hidden = !open;
  ui.viewsBtn.setAttribute('aria-expanded', String(open));
  if (open) { ui.settings.hidden = true; ui.helpCard.hidden = true; ui.colour.setAttribute('aria-expanded', 'false'); }
}

function wireSettings() {
  for (const id of [...Object.keys(M.PRESETS), 'custom']) {
    const button = el('button', 'set-preset', id === 'custom' ? 'Your own' : M.PRESETS[id].label);
    button.type = 'button';
    button.dataset.preset = id;
    button.addEventListener('click', () => choose({ preset: id }));
    ui.presets.appendChild(button);
  }
  for (const [value, label] of [[0.5, 'Light'], [1, 'Steady'], [2, 'Storm']]) {
    const button = el('button', 'set-density', label);
    button.type = 'button';
    button.dataset.density = String(value);
    button.addEventListener('click', () => choose({ density: value }));
    ui.density.appendChild(button);
  }
  for (const { id, label } of VIEW_LIST) {
    const button = el('button', 'set-view', label);
    button.type = 'button';
    button.dataset.view = id;
    button.addEventListener('click', () => choose({ view: id }));
    ui.view.appendChild(button);
  }
  // the chooser: every view by name, with one line saying what it is, and a number to press
  VIEW_LIST.forEach(({ id, label, blurb }, index) => {
    const button = el('button', 'view-card');
    button.type = 'button';
    button.dataset.view = id;
    button.append(el('span', 'view-card-key', index < 9 ? String(index + 1) : ''), el('span', 'view-card-name', label), el('span', 'view-card-blurb', blurb));
    button.addEventListener('click', () => { choose({ view: id }); toggleViews(false); });
    ui.viewList.appendChild(button);
  });
  ui.viewsBtn.addEventListener('click', () => toggleViews(ui.views.hidden));
  ui.sound.addEventListener('click', () => {
    soundOn = Boolean(viewNow('setSound', !soundOn));
    ui.sound.setAttribute('aria-pressed', String(soundOn));
  });
  ui.viewBtn.addEventListener('click', () => choose({ view: setting.view === 'rain' ? 'boards' : 'rain' }));
  ui.helixBtn.addEventListener('click', () => choose({ view: setting.view === 'helix' ? 'boards' : 'helix' }));
  for (const [fps, label] of [[15, 'Light'], [30, 'Easy'], [60, 'Smooth']]) {
    const button = el('button', 'set-fps', label);
    button.type = 'button';
    button.dataset.fps = String(fps);
    button.title = fps + ' frames a second';
    button.addEventListener('click', () => { choose({ fps }); if (renderer) resize(); });
    ui.fps.appendChild(button);
  }
  for (const level of M.GLOW_LEVELS) {
    const button = el('button', 'set-glow', level[0].toUpperCase() + level.slice(1));
    button.type = 'button';
    button.dataset.glow = level;
    button.addEventListener('click', () => choose({ glow: level }));
    ui.glow.appendChild(button);
  }
  // dragging the picker recolours the rain as it moves
  ui.custom.addEventListener('input', () => choose({ preset: 'custom', custom: ui.custom.value }));
  ui.colour.addEventListener('click', () => {
    ui.settings.hidden = !ui.settings.hidden;
    ui.colour.setAttribute('aria-expanded', String(!ui.settings.hidden));
    if (!ui.settings.hidden) ui.helpCard.hidden = true;
  });
}

function resize() {
  const w = ui.stage.clientWidth || window.innerWidth;
  const h = ui.stage.clientHeight || window.innerHeight;
  // a dense screen is drawn at one and a half device pixels at most (two only when Smooth is asked for):
  // the glyphs stay sharp and the GPU is asked for a little over half the pixels
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, setting.fps >= 60 ? 2 : 1.5));
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}

// ── minds ────────────────────────────────────────────────────────────────────
let ownerSeq = 0;
function makeMind(info) {
  ownerSeq = ownerSeq >= 32000 ? 1 : ownerSeq + 1;
  // the plate: a dark slab just behind the text, so the rain beyond a sheet never muddies its words
  let plate = null;
  if (scene) {
    plate = new THREE.Mesh(
      new THREE.PlaneGeometry(SHEET_W + 6, SHEET_H + 5),
      new THREE.MeshBasicMaterial({ color: palette.plate, transparent: true, opacity: PLATE_ALPHA, fog: false }));
    plate.renderOrder = 0;
    plate.visible = false;                  // the frame shows it as its board comes on the stage
    // four corner brackets in the mind's own colour: a board is an object you can find in the dark
    const hw = SHEET_W / 2 + 3, hh = SHEET_H / 2 + 2.5, arm = 5;
    const corners = [];
    for (const [sx, sy] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
      corners.push(sx * hw, sy * hh, 0.2, sx * (hw - arm), sy * hh, 0.2, sx * hw, sy * hh, 0.2, sx * hw, sy * (hh - arm), 0.2);
    }
    const edges = new THREE.BufferGeometry();
    edges.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
    plate.add(new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: M.toHex(M.agentRgb(info, palette)),
      transparent: true, opacity: 0.5, fog: false, depthWrite: false })));
    scene.add(plate);
  }
  // the cursor: where this mind's next word will appear. It breathes while the mind is silent,
  // because silence here is not absence: it is the part of the work no stream records.
  let cursor = null;
  if (scene) {
    cursor = new THREE.Mesh(new THREE.PlaneGeometry(CHAR_W * 0.82, LINE_H * 0.9),
      new THREE.MeshBasicMaterial({ color: M.toHex(M.agentRgb(info, palette)), transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    cursor.renderOrder = 3;
    cursor.visible = false;
    scene.add(cursor);
  }
  const label = el('button', 'rain-label');
  label.type = 'button';
  const name = el('span', 'rain-label-name');
  const meta = el('span', 'rain-label-meta');
  label.append(name, meta);
  label.hidden = true;                    // until its board is on the stage and a frame has placed it
  ui.labels.appendChild(label);
  const row = el('button', 'rain-mind');
  row.type = 'button';
  const rowName = el('span', 'rain-mind-name');
  const rowMeta = el('span', 'rain-mind-meta');
  const rowBar = el('span', 'rain-mind-bar');
  row.append(rowName, rowMeta, rowBar);
  ui.minds.appendChild(row);
  const mind = {
    key: info.key, info, owner: ownerSeq, place: { x: 0, y: 0, z: 0 }, queue: [], nextRowAt: 0,
    reservoir: '', open: null, records: [], recordSeq: 0, calls: new Map(), lastCallRan: false, streams: [], streamDebt: 0, activity: 0, lastLineAt: -1e9, visitedAt: -1e9, goneAt: null,
    note: '', quiet: '', plate, cursor, label, name, meta, row, rowName, rowMeta, rowBar,
    // its board on the stage: when it was last seen to do something, how much of its board is there
    // (0 to 1), whether it belongs there now, whether it stands there (it has a place), and the share last painted
    since: -Infinity, presence: 0, wanted: false, staged: false, alpha: null,
  };
  label.addEventListener('click', () => attend(mind.key, true));
  row.addEventListener('click', () => attend(mind.key, true));
  row.addEventListener('dblclick', () => openReader(mind.key));
  return mind;
}

function paintMind(mind) {
  const info = mind.info;
  const css = M.toHex(M.agentRgb(info, palette));
  const state = info.finished ? (info.state === 'failed' ? 'finished with failure' : 'finished') : info.state;
  const words = [info.engine, info.model, state].filter(Boolean).join(' · ');
  for (const [nameNode, metaNode, host] of [[mind.name, mind.meta, mind.label], [mind.rowName, mind.rowMeta, mind.row]]) {
    if (nameNode.textContent !== info.name) nameNode.textContent = info.name;
    const metaText = host === mind.label ? words + (mind.quiet ? ' · quiet ' + mind.quiet : '') + (mind.note ? ' · ' + mind.note : '')
      : words + (info.last ? ' · ' + info.last : '');           // the list says the last thing each one did
    if (metaNode.textContent !== metaText) metaNode.textContent = metaText;
    host.style.setProperty('--hue', css);
    host.dataset.finished = String(Boolean(info.finished));
    host.dataset.depth = String(Math.min(info.depth || 0, 3));    // a helper stands under whoever it answers to
    if (info.role) host.dataset.role = info.role; else delete host.dataset.role;
  }
  mind.label.title = info.task || info.name;
  mind.labelWide = null;                            // its words may have changed: measure it again when it is next shown
  if (mind.cursor) mind.cursor.material.color.set(css);
  const frame = mind.plate && mind.plate.children[0];
  if (frame) frame.material.color.set(css);
  paintFrame(mind);
}

function dropMind(mind) {
  if (mind.cursor) { scene.remove(mind.cursor); mind.cursor.geometry.dispose(); mind.cursor.material.dispose(); }
  if (mind.plate) {
    for (const child of mind.plate.children) { child.geometry.dispose(); child.material.dispose(); }
    scene.remove(mind.plate); mind.plate.geometry.dispose(); mind.plate.material.dispose();
  }
  mind.label.remove(); mind.row.remove();
  minds.delete(mind.key);
  if (current === mind.key) current = null;
  if (readerKey === mind.key) closeReader();
}

function forget(mind) {
  mind.queue.length = 0; mind.streams.length = 0; mind.records.length = 0; mind.reservoir = ''; mind.calls.clear(); mind.lastCallRan = false;
  mind.chars = null; mind.charsFrom = null;         // the split copy of its text goes with the text
  mind.open = null;                                 // and so do the pieces of a line still being gathered
  const id = mind.owner;
  if (sheets) { sheets.clear(i => sheetOwner[i] === id); rain.clear(i => rainOwner[i] === id); }
  for (const entry of districts.values()) entry.labelAt = -1e9;      // a district is named again by whoever touches it next
  forgetCalls(mind.key);
  if (readerKey === mind.key) ui.readerBody.replaceChildren();
  for (const [viewId, view] of plugins) viewDo(view, viewId, 'forget', mind);
}

// ── the stage: an idle board steps back ─────────────────────────
// Boards of minds sitting idle fade away until they have activity again; every mind stays
// listed on the left. A mind's board stands on the stage while M.onStage says it belongs there, and fades away
// when it does not; the Minds list is never touched by it. A board on the stage keeps its place (one that moved would
// leave its words behind: a line falls from where it was typed); a board coming on takes the lowest free place, so the
// stage fills from the front. Its presence goes 0 to 1 in M.FADE_IN_S and back in M.FADE_OUT_S, and its slab, corner
// brackets, cursor and label are all drawn at that one share, so they fade together.
let stageSlots = new Map();               // key -> place number, for the boards on the stage only

/** Has the owner chosen this mind: is its reader open, or is the camera held on it? */
const picked = mind => mind.key === readerKey || (mind.key === current && (mode === 'locked' || mode === 'manual'));

function restage() {
  stageSlots = M.assignSlots(stageSlots, [...minds.values()].filter(mind => mind.staged).map(mind => mind.key));
  for (const mind of minds.values()) if (mind.staged) mind.place = M.slotPlace(stageSlots.get(mind.key));
}

/** A board comes on the stage: it takes its place now, and fades in frame by frame. */
function enterStage(mind) {
  if (!mind.staged) { mind.staged = true; restage(); }
}

/** A board that has faded away leaves the stage, and its place is free for the next to come on. */
function leaveStage(mind) {
  mind.staged = false;
  mind.rect = null;
  restage();
}

/** Does this mind's board belong on the stage now? If it does, it stands there. -> boolean */
function stageMind(mind, now) {
  mind.wanted = M.onStage(mind.info, mind.since, now, mind.queue.length > 0, picked(mind));
  if (mind.wanted) enterStage(mind);
  return mind.wanted;
}

/** The mind did something (a new line, a turn starting or ending, a new act): its board comes back, or stays. */
function rouse(mind, now) {
  mind.since = now;
  return stageMind(mind, now);
}

/** The corner brackets: brighter on the mind being read, and as much there as their board is. */
function paintFrame(mind) {
  const frame = mind.plate && mind.plate.children[0];
  if (frame) frame.material.opacity = (mind.key === current ? 0.95 : 0.45) * M.presenceAlpha(mind.presence);
}

/**
 * The slab and its brackets at a share of their presence. All there, the slab is drawn first and hides the rain behind
 * it (it writes depth, as it always has). Part there, it is drawn over that rain instead, so the rain comes through it
 * as it fades, and its brackets are drawn over it.
 */
function paintSlab(mind, seen) {
  const full = seen >= 1;
  mind.plate.material.opacity = PLATE_ALPHA * seen;
  mind.plate.material.depthWrite = full;
  mind.plate.renderOrder = full ? 0 : 1.5;
  const frame = mind.plate.children[0];
  if (frame) frame.renderOrder = full ? 0 : 1.6;
  paintFrame(mind);
}

// ── what the feed tells the page ─────────────────────────────────────────────
const hooks = {
  agents(list) {
    const live = list.filter(agent => !agent.finished || minds.has(agent.key));
    const now = performance.now() / 1000;
    const present = new Set();
    for (const info of live) {
      present.add(info.key);
      let mind = minds.get(info.key);
      if (!mind) {
        if (info.finished) continue;
        mind = makeMind(info); minds.set(info.key, mind);
      } else if (M.treeNews(mind.info, info)) mind.since = now;     // a turn started or ended, a new act
      mind.info = info;
      if (info.finished && mind.goneAt == null) mind.goneAt = now + 40;      // let its last lines fall
      if (!info.finished) mind.goneAt = null;
      paintMind(mind);
    }
    // the list reads in the tree's own order: each orchestrator, and under it the helpers that answer to it
    const ordered = list.map(info => minds.get(info.key)).filter(Boolean);
    ordered.forEach((mind, at) => { if (ui.minds.children[at] !== mind.row) ui.minds.insertBefore(mind.row, ui.minds.children[at] || null); });
    slots = M.assignSlots(slots, [...minds.keys()]);      // every mind's own number: the views of their own lay out by it
    // the boards that belong on the stage stand there; an idle mind's does not come on
    for (const mind of minds.values()) stageMind(mind, now);
    restage();
    ui.statMinds.textContent = String([...minds.values()].filter(mind => !mind.info.finished).length);
  },
  gone(key) {
    // it left the family tree: its text goes at once
    const mind = minds.get(key);
    if (mind) { forget(mind); dropMind(mind); }
  },
  reset(key, words) {
    const mind = minds.get(key);
    if (!mind) return;
    forget(mind);
    mind.note = words || '';
    paintMind(mind);
  },
  note(key, words) {
    const mind = minds.get(key);
    if (!mind || mind.note === (words || '')) return;
    mind.note = words || '';
    paintMind(mind);
  },
  purge(reason) {
    for (const mind of minds.values()) {
      mind.queue.length = 0; mind.streams.length = 0; mind.records.length = 0; mind.reservoir = ''; mind.calls.clear(); mind.lastCallRan = false;
      mind.chars = null; mind.charsFrom = null; mind.open = null;
    }
    if (sheets) { sheets.clear(); rain.clear(); }
    districts.clear();
    forgetCalls(null);
    ui.readerBody.replaceChildren();
    // the page's own clears are done; now every view drops what it keeps, each on its own
    for (const [id, view] of plugins) viewDo(view, id, 'purge');
    note('screen', reason || '');
  },
  lines(key, lines, meta) {
    const mind = minds.get(key);
    if (!mind) return;
    note('screen', '');
    const now = performance.now() / 1000;
    // THE ONE WAY IN. What is drawn, read or rained is what comes out of whole(): an AGY mind's pieces
    // gathered into lines, and every line masked (a second layer: the server masks first).
    const ready = meta.whole ? lines.map(M.maskLine) : whole(mind, lines, now, Boolean(meta.seed));
    const batch = meta.seed ? ready.slice(-SEED_LINES) : ready;
    // new words are news: the board comes back (or stays) before they are laid on it. History is not:
    // a mind at rest keeps its history for the reader, and no board comes on to show it.
    const onBoard = !meta.seed && batch.length ? rouse(mind, now) : stageMind(mind, now);
    let chars = 0;
    for (const line of batch) {
      remember(mind, line);
      const callNow = line.kind === 'tool_call' ? M.describeCall(line) : null;
      if (plugin()) {
        // a view of its own gets the whole record as rows, and decides what to make of it
        viewNow('rows', mind, M.toRows(line, { kana, cols: 96, caps: 'none' }), line, callNow);
      } else if (setting.view === 'rain') {
        // real rain: the whole record falls, nothing is collapsed (and nothing the server clipped is invented)
        toStreams(mind, M.toRows(line, { kana, cols: 96, caps: 'none' }));
      } else if (onBoard) {
        const busy = mind.queue.length > M.BUSY_QUEUE;
        const hidden = [];
        for (const row of M.toRows(line, { busy, kana, hidden })) mind.queue.push(row);
        toStreams(mind, hidden);             // what the board has no room for falls around it as rain
      }
      if (line.kind !== 'notice') {
        const call = line.kind === 'tool_call' ? M.describeCall(line) : null;
        const text = call ? call.body.map(row => row.text).join('') || call.head : line.text;
        if (call && typeof line.call_id === 'string' && line.call_id) {
          // remember whether this call was a test run, so only ITS result can raise a test flash
          mind.calls.set(line.call_id, M.isTestRun(call.head + '\n' + call.body.map(row => row.text).join('\n')));
          if (mind.calls.size > 200) mind.calls.delete(mind.calls.keys().next().value);
        }
        // an engine whose records carry no call id (AGY): its result answers the call just before it
        if (call) mind.lastCallRan = M.isTestRun(call.head + '\n' + call.body.map(row => row.text).join('\n'));
        mind.reservoir = M.pushReservoir(mind.reservoir, text);
        if (!meta.seed) {
          const moved = M.flowChars(line);
          flow.push([now, moved.dir === 'in' ? moved.chars : 0, moved.dir === 'out' ? moved.chars : 0, 0, call ? 1 : 0]);
          chars += moved.chars;
          if (call) callLine(mind, call.head);
          if (rain && call && call.file && boardish()) {
            if (call.flow === 'write') bolt(mind, call.file, text);
            else if (call.flow === 'read') rise(mind, call.file);
          }
          const ran = typeof line.call_id === 'string' && line.call_id ? mind.calls.get(line.call_id) === true : mind.lastCallRan === true;
          const seen = M.classify(line, ran);
          if (seen) fleetEvent({ type: seen.type, who: mind.info.name, text: seen.label, mind });
        }
      }
    }
    if (mind.queue.length > M.QUEUE_CAP) {
      const lost = mind.queue.length - M.QUEUE_CAP + 1;
      toStreams(mind, mind.queue.slice(0, lost));
      mind.queue.splice(0, lost, { text: '⋯ ' + lost + ' rows came too fast for the board · falling as rain', tone: 'note' });
    }
    if (!meta.seed && batch.length) { mind.lastLineAt = now; mind.activity += batch.length + chars / 400; }
    if (batch.length && !sawText) { sawText = true; ui.boot.dataset.gone = 'true'; }
    if (readerKey === key && !readerHold) paintReader();
  },
  event(event) { fleetEvent(event); },
  status(part) {
    if ('tree' in part) note('family tree', part.tree);
    if ('screen' in part) note('screen', part.screen);
    if ('waiting' in part) { hooks.waitingOnOwner = part.waiting; paintBanner(); }
  },
  waitingOnOwner: null,
};

/**
 * The calls rail: every tool call of every mind, newest on top, as it happens. The words are the
 * call's own headline (tool and target, from the screened stream), so a row belongs to its mind
 * and goes when that mind's text goes.
 */
function callLine(mind, head) {
  const row = el('li', 'rain-call');
  row.dataset.key = mind.key;
  const who = el('span', 'rain-call-who', mind.info.name);
  who.style.color = M.toHex(M.agentRgb(mind.info, palette));
  row.append(who, el('span', 'rain-call-what', head));
  if (head.length > 240) row.lastElementChild.textContent = head.slice(0, 240) + ' …';
  ui.calls.prepend(row);
  while (ui.calls.children.length > 14) ui.calls.lastElementChild.remove();
}

function forgetCalls(key) {
  for (const row of [...ui.calls.children]) if (key == null || row.dataset.key === key) row.remove();
}

/**
 * The lines of one read of the feed, as they will be shown. A line that is a PIECE of what its agent
 * is writing (M.isPiece: AGY's text, Qwen's stream) is gathered with the pieces before it into whole
 * lines; what is not yet a line waits in mind.open, which goes with the mind's text on a reset or a
 * purge. History (seed) is shown as far as it goes, at once. Every line is masked.
 */
function whole(mind, lines, now, seed) {
  const out = [];
  for (const line of lines) {
    const got = M.gather(mind.open, line, now, M.isPiece(mind.info, line));
    mind.open = got.open;
    for (const made of got.out) out.push(M.maskLine(made));
  }
  if (seed) {
    const rest = M.settle(mind.open, now, true);
    mind.open = null;
    if (rest) out.push(M.maskLine(rest));
  }
  return out;
}

function remember(mind, line) {
  mind.recordSeq += 1;
  mind.records.push({
    n: mind.recordSeq, kind: String(line.kind || 'output'), tool: typeof line.tool === 'string' ? line.tool : '',
    status: typeof line.status === 'string' ? line.status : '', at: typeof line.at === 'string' ? line.at : '',
    text: typeof line.text === 'string' ? line.text : '', clipped: Boolean(line.clipped),
  });
  if (mind.records.length > RECORD_CAP) mind.records.splice(0, mind.records.length - RECORD_CAP);
}

// ── the views that are modules of their own ──────────────────────────────────
// Boards, Helix and Real rain are drawn in this file. Every other view (rain_views.js) is handed this
// one set of tools. A view draws agent text only through put / line / strand, which stamp each glyph
// with its mind, so forget() and the purge reach whatever a view has drawn.
const VIEW_LIST = [
  { id: 'boards', label: 'Boards', blurb: 'Each mind is a sheet of its own text, typed by a bright head and sinking. What a board has no room for falls around it as rain.' },
  { id: 'helix', label: 'Helix', blurb: 'Each mind is a strand: its lines wind down a spiral of memory, the newest facing you.' },
  { id: 'rain', label: 'Real rain', blurb: 'Everything falls as vertical streams, in columns and fronts of depth; you fly through it.' },
];                                        // the views of their own are added as each one loads (loadViews)
const plugins = new Map();                // view id -> the view's own instance
const viewModules = new Map();            // view id -> its module, to build a fresh instance from
const plugin = () => plugins.get(setting.view) || null;
let viewFailing = false;
let soundOn = false;                      // never remembered: sound is off until the owner presses the button, every time

/**
 * Call one thing on one view, guarded. A view that throws must never take the page with it, and above
 * all never the purge: the failure is said in the red box and the page goes back to Boards.
 */
function viewDo(view, id, what, ...args) {
  if (!view || typeof view[what] !== 'function') return undefined;      // an optional part of the contract a view does not have
  try { return view[what](...args); } catch (error) {
    note('view', 'the view "' + id + '" failed in ' + what + ' (' + String((error && error.message) || error) + '); back to Boards');
    if (what === 'purge' || what === 'forget') {
      // What it kept can no longer be trusted to be gone, so the whole instance goes: a fresh one is
      // built in its place (or, if even that fails, the view is no more).
      try { plugins.set(id, wholeView(viewModules.get(id).create(viewTools))); } catch (_) { plugins.delete(id); }
    }
    if (!viewFailing && setting.view === id) {
      viewFailing = true;
      try { choose({ view: 'boards' }); } finally { viewFailing = false; }
    }
    return undefined;
  }
}
const viewNow = (what, ...args) => viewDo(plugin(), setting.view, what, ...args);
const boardish = () => setting.view === 'boards' || setting.view === 'helix';
const TURN = Math.PI * 2;

function viewPut(mind, ch, x, y, z, ox, oy, t0, born, life, speed, size, mode, tint) {
  if (!rain) return -1;
  const at = rain.put(ch, x, y, z, ox, oy, t0, born, life, speed, size, mode, tint[0], tint[1], tint[2], tint[3]);
  if (at >= 0) rainOwner[at] = mind ? mind.owner : 0;
  return at;
}

/** One line of text standing level in space, facing the camera: typed in, held for `hold` seconds, then let go. */
function viewLine(mind, text, x, y, z, size, tint, hold, options = {}) {
  const chars = Array.from(text).slice(0, 120);
  const wide = size * CELL_ASPECT;
  const align = options.align == null ? 0.5 : options.align;
  const typed = options.typed == null ? 0.02 : options.typed;
  for (let i = 0; i < chars.length; i += 1) {
    if (chars[i] === ' ') continue;
    viewPut(mind, chars[i], x, y, z, (i - chars.length * align + 0.5) * wide, 0, T, T + i * typed, hold, options.speed || 0, size,
      options.mode || 0, tint);
  }
}

const viewTools = {
  THREE, M, minds, rand, clamp, GROUND_Y, CELL_ASPECT, reducedMotion,
  get scene() { return scene; },
  T: () => T,
  palette: () => palette,
  current: () => current,
  locked: () => mode === 'locked',
  slotOf: key => slots.get(key) || 0,
  /** the turn nearest to where the camera already looks: a view never spins the camera round to reach an angle */
  near: angle => angle + TURN * Math.round((cam.yaw - angle) / TURN),
  put: viewPut,
  line: viewLine,
  strand: (mind, text, x, yTop, z, cells, size, step, decay, tint, dx, dy, dz, startAt) => {
    if (rain) strand(mind, text, x, yTop, z, cells, size, step, decay, tint, dx || 0, dy == null ? -1 : dy, dz || 0, startAt || 0);
  },
  /** where the pointer is over the picture: x and y from -1 to 1, y up */
  pointer: () => ({ x: parallax.tx * 2, y: -parallax.ty * 2 }),
  caption: text => { ui.caption.textContent = text || ''; ui.caption.hidden = !text; },
  ripple: (x, z, colour, grow, life, delay, y) => { if (scene) ripple(x, z, colour, grow, life, delay || 0, y); },
};

// ── rain ─────────────────────────────────────────────────────────────────────
function basis() {
  camera.updateMatrixWorld();
  right.setFromMatrixColumn(camera.matrixWorld, 0);
  up.setFromMatrixColumn(camera.matrixWorld, 1);
  forward.setFromMatrixColumn(camera.matrixWorld, 2).negate();
}

/**
 * THE HELIX. A way to
 * see a mind at work: not a page but a strand. A line is born at the front, under the bright head,
 * where it can be read; then it sinks and turns away around the mind's axis, into the dark behind,
 * dimmer with every degree, until it lets go. The newest words face you. Everything older is still
 * there, wound behind them, and it is leaving. That is what a context window is.
 * The glyph shader does the winding (mode 2 or 3: one turn direction each); nothing is moved here.
 */
function spawnHelixRow(mind, row) {
  const [r, g, b, gain] = M.rowColour(mind.info, row.tone, palette);
  const text = Array.from(row.text);
  const step = TYPE_TIME / M.COLS;
  const turn = (stageSlots.get(mind.key) || 0) % 2 ? 3 : 2;      // neighbours on the stage wind opposite ways
  const x = mind.place.x + SHEET_W / 2, y = mind.place.y, z = mind.place.z;
  let drawn = 0;
  for (let i = 0; i < text.length && i < M.COLS; i += 1) {
    if (text[i] === ' ') continue;
    const at = sheets.put(text[i], x, y, z, (i + 0.5) * CHAR_W - SHEET_W / 2, -0.5 * LINE_H, T, T + i * step,
      HELIX_LIFE, FALL, GLYPH, turn, r, g, b, gain);
    if (at >= 0) { sheetOwner[at] = mind.owner; drawn += 1; }
  }
  flow.push([performance.now() / 1000, 0, 0, drawn, 0]);
}

/**
 * REAL RAIN: a row falls as one vertical stream, top to bottom in reading order,
 * a bright head running down it and the trail fading behind. The streams use the WIDE space: anywhere
 * across the view and at any depth, thin and far or large and near. In the boards view they are the
 * lines a board had no room for ("70 more lines"), falling around the boards and never across the one
 * being read; in the rain view they are everything.
 */
function spawnStream(mind, row) {
  const tint = M.rowColour(mind.info, row.tone, palette);
  const text = Array.from(row.text);
  const boards = setting.view !== 'rain';
  // In real rain, what a mind SAYS and what it CALLS often comes down close and large and slow: a hero
  // stream you can read top to bottom. Results and code fill the depth behind in finer, faster rain.
  const hero = !boards && (row.tone === 'say' || row.tone === 'call') && Math.random() < 0.6;
  let depth = hero ? rand(36, 84) : (boards ? READ_DEPTH + 14 : 70) + 640 * Math.pow(Math.random(), 1.6);
  if (!boards && !hero) depth = Math.round(depth / RAIN_FRONT) * RAIN_FRONT + 14;      // rain comes in fronts of depth
  const side = rand(-1, 1) * (depth * 0.86 + 10);
  tmp.set(cam.x, cam.y, cam.z).addScaledVector(forward, depth).addScaledVector(right, side);
  const size = hero ? rand(2.3, 3.0) : rand(1.15, 1.9) * (1 + depth / 520);
  const lane = size * 1.3;
  const x = boards ? tmp.x : Math.round(tmp.x / lane) * lane;                          // and it falls in columns
  const z = tmp.z;
  const top = tmp.y + depth * 0.47 * rand(0.15, 1.1);
  const step = hero ? rand(0.045, 0.062) : rand(0.02, 0.038);    // seconds between one character lighting and the next
  const decay = hero ? rand(2.6, 3.4) : rand(1.5, 2.6);
  const fall = rand(2, 5);                 // and the lit characters really do fall
  const lean = boards ? 0 : wind;          // the whole sky leans with the wind of the moment
  let drawn = 0, line = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === ' ') { line += 0.45; continue; }       // a word gap is a short breath in the stream
    const at = rain.put(text[i], x + lean * line * size, top - line * size, z, 0, 0, T, T + line * step, decay, fall, size, 1,
      tint[0], tint[1], tint[2], tint[3] * (boards ? 0.8 : 1));
    if (at >= 0) { rainOwner[at] = mind.owner; drawn += 1; }
    line += 1;
  }
  // a stream long enough to reach the ground splashes there, when its head arrives
  const reach = (top - GROUND_Y) / size;
  if (!boards && depth < 300 && reach > 0 && reach < line && rings.length < 36) {
    ripple(x + lean * reach * size, z, palette.css['--rain'], hero ? 20 : 12, 0.9, reach * step);
  }
  flow.push([performance.now() / 1000, 0, 0, drawn, 0]);
}

/**
 * Let the waiting rows fall: faster when more are waiting. The budget is in GLYPHS a frame, because
 * the rain's glyphs live in a ring: more than the ring can hold for a stream's lifetime would
 * overwrite streams that are still lit. Each frame starts with a different mind, so a busy one
 * cannot starve the rest.
 */
let pourFrom = 0;
function pour(dt) {
  let budget = Math.max(40, POUR_GLYPHS * dt);
  const order = [...minds.values()];
  pourFrom = order.length ? (pourFrom + 1) % order.length : 0;
  for (let n = 0; n < order.length; n += 1) {
    const mind = order[(pourFrom + n) % order.length];
    if (!mind.streams.length) { mind.streamDebt = 0; continue; }
    mind.streamDebt = Math.min(6, mind.streamDebt + dt * clamp(mind.streams.length / 4, 3, 40));
    while (mind.streamDebt >= 1 && mind.streams.length && budget > 0) {
      mind.streamDebt -= 1;
      budget -= mind.streams[0].text.length;
      spawnStream(mind, mind.streams.shift());
    }
  }
}

function toStreams(mind, rows) {
  for (const row of rows) if (row.tone !== 'note') mind.streams.push(row);
  if (mind.streams.length > M.STREAM_CAP) mind.streams.splice(0, mind.streams.length - M.STREAM_CAP);
}

function spawnRow(mind, row) {
  if (setting.view === 'helix') { spawnHelixRow(mind, row); return; }
  const [r, g, b, gain] = M.rowColour(mind.info, row.tone, palette);
  const text = Array.from(row.text);        // by character, not by UTF-16 unit: an emoji is one glyph
  const step = TYPE_TIME / M.COLS;
  const { x, y, z } = mind.place;
  let drawn = 0;
  for (let i = 0; i < text.length && i < M.COLS; i += 1) {
    const ch = text[i];
    if (ch === ' ') continue;
    const at = sheets.put(ch, x, y, z, (i + 0.5) * CHAR_W, -0.5 * LINE_H, T, T + i * step,
      LINE_LIFE, FALL, GLYPH, 0, r, g, b, gain);
    if (at >= 0) { sheetOwner[at] = mind.owner; drawn += 1; }
  }
  flow.push([performance.now() / 1000, 0, 0, drawn, 0]);
}

/**
 * A strand: a line of cells that stay put while the light runs along them (straight down unless
 * a direction is given). tint is four numbers as rowColour returns them.
 */
function strand(mind, text, x, yTop, z, cells, size, step, decay, tint, dx = 0, dy = -1, dz = 0, startAt = 0) {
  const chars = Array.isArray(text) ? text : Array.from(text || '').filter(ch => ch !== ' ');
  if (!chars.length) return;
  let at = Math.floor(Math.random() * chars.length);
  for (let i = 0; i < cells; i += 1) {
    const ch = chars[at % chars.length];
    at += 1;
    const index = rain.put(ch, x + dx * i * size, yTop + dy * i * size, z + dz * i * size, 0, 0,
      T + startAt, T + startAt + i * step, decay, 0, size, 1, tint[0], tint[1], tint[2], tint[3]);
    if (index >= 0) rainOwner[index] = mind ? mind.owner : 0;
  }
}

let strandDebt = 0;
function weather(dt) {
  const pool = [...minds.values()].filter(mind => mind.reservoir.length >= 8);
  if (!pool.length) return;
  // in real rain the streams themselves fill the sky: the loose background rain steps back
  const mist = setting.view === 'rain';   // in real rain the loose rain is the far mist behind the streams
  strandDebt += dt * (reducedMotion ? 12 : 36) * setting.density * (mist ? 0.9 : 1);
  while (strandDebt >= 1) {
    strandDebt -= 1;
    // a busy mind rains harder
    let pick = pool[Math.floor(Math.random() * pool.length)];
    const other = pool[Math.floor(Math.random() * pool.length)];
    if (other.activity > pick.activity) pick = other;
    // always beyond the sheet being read (so no strand crosses its words), and starting inside the view
    const depth = mist ? rand(280, 940) : rand(READ_DEPTH + 12, 900);
    const side = rand(-1, 1) * (depth * 0.9 + 20);
    tmp.set(cam.x, cam.y, cam.z).addScaledVector(forward, depth).addScaledVector(right, side);
    const size = mist ? rand(1.6, 2.4) * (1 + depth / 900) : rand(1.5, 2.6) * (1 + depth / 600);
    const lane = size * 1.3;
    // the mind's characters are split once per change of its text, not once per strand
    if (pick.charsFrom !== pick.reservoir) { pick.charsFrom = pick.reservoir; pick.chars = Array.from(pick.reservoir); }
    strand(pick, pick.chars, mist ? Math.round(tmp.x / lane) * lane : tmp.x, tmp.y + depth * 0.47 * rand(-0.3, 1.25), tmp.z,
      Math.floor(rand(12, 40)), size, mist ? rand(0.028, 0.05) : rand(0.045, 0.1), rand(0.7, 1.7),
      M.agentInk(pick.info, palette, mist ? -0.08 : 0, mist ? rand(0.2, 0.42) : rand(0.3, 0.62)), mist ? wind : 0);
  }
}

function sheetPoint(mind, u, v, out) {
  // a point of the sheet in the world, as the camera sees the sheet right now
  return out.set(mind.place.x, mind.place.y, mind.place.z)
    .addScaledVector(right, u * SHEET_W).addScaledVector(up, -v * SHEET_H);
}

function groundSpot(mind, path) {
  const district = M.districtOf(path);
  let entry = districts.get(district);
  if (!entry) { entry = { index: districts.size, labelAt: -1e9 }; districts.set(district, entry); }
  const place = M.filePlace(path, entry.index);
  if (T - entry.labelAt > 24) {
    entry.labelAt = T;
    // a district's name came out of a tool call, so it is that mind's text: it goes when the mind's text goes
    writeGround(mind, district, Math.ceil(entry.index / 2) * (entry.index % 2 ? -1 : 1) * 120, -18, 4.6, 30,
      M.relativeInk(0, 0.7, -0.12, 0.6), 0);
  }
  return place;
}

function writeGround(mind, text, x, z, size, decay, tint, startAt) {
  const wide = size * CELL_ASPECT;
  const shown = Array.from(text).slice(0, 48);
  for (let i = 0; i < shown.length; i += 1) {
    if (shown[i] === ' ') continue;
    const index = rain.put(shown[i], x, GROUND_Y + size, z, (i - shown.length / 2) * wide, 0,
      T + startAt, T + startAt + i * 0.018, decay, 0, size, 1, tint[0], tint[1], tint[2], tint[3]);
    if (index >= 0) rainOwner[index] = mind ? mind.owner : 0;
  }
}

/** A write: the new text falls from the sheet into the file it changes. */
function bolt(mind, path, text) {
  const spot = groundSpot(mind, path);
  sheetPoint(mind, 0.5, 1, tmp);
  tmp2.set(spot.x, GROUND_Y, spot.z).sub(tmp);
  const size = 2.5;
  const cells = clamp(Math.floor(tmp2.length() / size), 10, 90);
  tmp2.multiplyScalar(1 / (cells * size));
  const bright = M.relativeInk(0, 0.45, 0.2, 1.0);           // the ink, nearly white: this is the text landing
  strand(mind, text || path, tmp.x, tmp.y, tmp.z, cells, size, 0.011, 0.9, bright, tmp2.x, tmp2.y, tmp2.z);
  writeGround(mind, path.split('/').pop(), spot.x, spot.z, 3.0, 11, bright, cells * 0.011);
  ripple(spot.x, spot.z, palette.css['--rain'], 26, 1.1, cells * 0.011);          // where the write comes down
}

/** A read: the file's name rises out of the engine toward the mind that asked. */
function rise(mind, path) {
  const spot = groundSpot(mind, path);
  sheetPoint(mind, 0.5, 0, tmp);
  tmp2.set(tmp.x - spot.x, tmp.y - GROUND_Y, tmp.z - spot.z);
  const size = 2.2;
  const cells = clamp(Math.floor(tmp2.length() / size), 10, 80);
  tmp2.multiplyScalar(1 / (cells * size));
  const cool = M.relativeInk(0.07, 0.8, -0.06, 0.5);         // a step off the ink, and quieter than a write
  strand(mind, path, spot.x, GROUND_Y, spot.z, cells, size, 0.02, 0.8, cool, tmp2.x, tmp2.y, tmp2.z);
  writeGround(mind, path.split('/').pop(), spot.x, spot.z, 2.6, 5, cool, 0);
}

function pillar(mind, text, colour) {
  const { x, y, z } = mind.place;
  const cells = Math.floor((y + 110 - GROUND_Y) / 3.2);
  for (let i = 0; i < 16; i += 1) {
    strand(null, text, x + SHEET_W / 2 + rand(-34, 34), y + 110, z + rand(-14, 14), cells, 3.2,
      0.006, rand(1.2, 2.2), [colour[0], colour[1], colour[2], 1.0], 0, -1, 0, rand(0, 0.25));
  }
}

function burst(text, colour, count) {
  for (let i = 0; i < count; i += 1) {
    const depth = rand(READ_DEPTH + 12, 520);
    tmp.set(cam.x, cam.y, cam.z).addScaledVector(forward, depth).addScaledVector(right, rand(-1, 1) * depth * 0.9);
    strand(null, text, tmp.x, tmp.y + depth * 0.47 * rand(0.2, 1.2), tmp.z, Math.floor(rand(24, 60)),
      rand(2.6, 4.2), 0.012, rand(1.4, 2.6), [colour[0], colour[1], colour[2], 0.95], 0, -1, 0, rand(0, 0.5));
  }
}

/** A ring spreading over the ground: a landing's shockwave, or the small ripple where a write comes down. */
function ripple(x, z, colour, grow, life, delay = 0, y = GROUND_Y + 0.6) {
  if (rings.length >= 48) return;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 96),
    new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, y, z);
  ring.userData = { born: performance.now() / 1000 + delay, grow, life };
  scene.add(ring);
  rings.push(ring);
}

function shockwave(colour) {
  ripple(cam.x + forward.x * 180, cam.z + forward.z * 180, colour, 300, 3.4);
}

/**
 * Words written large across the sky for an event: typed in, held, then let go to fall as rain with
 * everything else. FIXED words only (and a runner's own counts, a short sha): see the events note.
 */
function skyWords(text, colour, size, x, y, z, hold) {
  const chars = Array.from(text);
  const wide = size * CELL_ASPECT;
  for (let i = 0; i < chars.length; i += 1) {
    if (chars[i] === ' ') continue;
    const at = rain.put(chars[i], x, y, z, (i - chars.length / 2 + 0.5) * wide, 0, T, T + i * 0.028, hold, 0, size, 0,
      colour[0], colour[1], colour[2], 1.0);
    if (at >= 0) rainOwner[at] = 0;       // nobody's text: a later reset of whoever held this slot must not take it
  }
}

/** The opening: a curtain of the page's own opening lines sweeps across once, and the sky is the fleet's. */
function curtain() {
  const words = M.clean(ui.boot.textContent || '').replace(/\s+/g, ' ').trim();
  if (!words || reducedMotion) return;
  for (let i = 0; i < 110; i += 1) {
    const depth = rand(110, 520);
    const across = (i / 110) * 2 - 1;
    tmp.set(cam.x, cam.y, cam.z).addScaledVector(forward, depth).addScaledVector(right, across * depth * 0.92);
    strand(null, words, tmp.x, tmp.y + depth * 0.47 * rand(0.5, 1.2), tmp.z, Math.floor(rand(26, 64)),
      rand(1.6, 2.6) * (1 + depth / 600), 0.012, rand(1.1, 1.9), M.relativeInk(0, 0.85, 0.06, 0.85), 0, -1, 0,
      (across + 1) * 0.8 + rand(0, 0.25));
  }
}

// ── events ───────────────────────────────────────────────────────────────────
// The words of an event are FIXED here. A test flash adds the runner's own counts (numbers and its
// outcome words, held by classify) and the agent's name from the family tree. A landing adds a short
// sha; an owner call and a question add a number. Nothing else: the room, the commit log and the
// question desk are not screened, so their text never reaches this page.
const EVENT_LOOK = {
  test_pass: { mark: '✓', word: 'tests passed', flash: 'pass', rain: 'TESTS PASSED' },
  test_fail: { mark: '✗', word: 'tests FAILED', flash: 'fail', rain: 'TESTS FAILED' },
  landing: { mark: '◆', word: 'landed on main', flash: 'land', rain: 'LANDED ON MAIN' },
  owner: { mark: '!', word: 'owner needed', flash: 'owner', rain: 'OWNER NEEDED' },
  question: { mark: '?', word: 'a question is open', flash: 'ask', rain: 'A QUESTION IS OPEN' },
};
let ownerCall = null;

function eventWords(event, look) {
  if (event.type === 'test_pass' || event.type === 'test_fail') return event.who + ' · ' + look.word + ' · ' + event.text;
  if (event.type === 'landing') return look.word + (event.sha ? ' · ' + event.sha : '') + (event.files == null ? '' : ' · ' + event.files + (event.files === 1 ? ' file' : ' files'));
  if (event.type === 'owner') return event.waiting ? look.word + ' · ' + event.waiting + ' decisions waiting' : look.word + ' · a call in the room';
  return look.word;
}

function fleetEvent(event) {
  const look = EVENT_LOOK[event.type];
  if (!look) return;
  const words = eventWords(event, look);
  const item = el('li', 'rain-tick');
  item.dataset.type = event.type;
  item.append(el('span', 'rain-tick-time', new Date().toTimeString().slice(0, 8)),
    el('span', 'rain-tick-mark', look.mark), el('span', 'rain-tick-text', words));
  ui.ticker.prepend(item);
  while (ui.ticker.children.length > 7) ui.ticker.lastElementChild.remove();
  ui.flash.dataset.type = '';
  void ui.flash.offsetWidth;                // restart the animation
  ui.flash.dataset.type = look.flash;
  if (event.type === 'owner') { ownerCall = { words, at: performance.now() / 1000 }; paintBanner(); }
  viewNow('event', { type: event.type, key: event.mind ? event.mind.key : null });
  if (!rain) return;
  const colour = M.hexToRgb(M.EVENT_COLOURS[look.flash]);
  const falling = look.rain + (event.sha ? ' ' + event.sha : '') + (event.type.startsWith('test_') ? ' ' + event.text : '');
  // the words stand in the sky ahead, above the board being read, then let go and rain
  // (its place is worked out FIRST and kept in its own numbers: pillar and burst reuse the scratch vectors)
  tmp.set(cam.x, cam.y, cam.z).addScaledVector(forward, 175).addScaledVector(up, 62);
  const sx = tmp.x, sy = tmp.y, sz = tmp.z;
  if (event.mind) {
    if (setting.view === 'rain') skyWords(look.mark + ' ' + falling, colour, 5, sx, sy - 16, sz, 2.6);
    else { sheetPoint(event.mind, 0.5, 0, tmp2); skyWords(look.mark + ' ' + falling, colour, 2.7, tmp2.x, tmp2.y + 9, tmp2.z, 3); }
    pillar(event.mind, falling, colour);
  }
  if (event.type === 'landing') { skyWords(falling, colour, 7.5, sx, sy, sz, 3); shockwave(M.EVENT_COLOURS.land); burst(falling, colour, 26); }
  if (event.type === 'owner') { skyWords(falling, colour, 10, sx, sy, sz, 4); burst(falling, colour, 30); }
  if (event.type === 'question') burst(falling, colour, 8);
}

function paintBanner() {
  const live = Boolean(ownerCall && performance.now() / 1000 - ownerCall.at < 600);
  let words = '';
  if (live) words = 'OWNER NEEDED · ' + ownerCall.words.replace(/^owner needed · /, '') + ' · see the room';
  else if (hooks.waitingOnOwner) words = hooks.waitingOnOwner + (hooks.waitingOnOwner === 1 ? ' decision is' : ' decisions are') + ' waiting on the owner';
  if (ui.banner.textContent !== words) ui.banner.textContent = words;
  ui.banner.hidden = !words;
  ui.banner.dataset.live = String(live);
}
ui.banner.addEventListener('click', () => { ownerCall = null; paintBanner(); });

// ── camera ───────────────────────────────────────────────────────────────────
/**
 * Where the camera stands to read one mind. The sheet is not centred: it stands to one side,
 * and the camera is turned a little so the other minds recede across the open side. (A sheet
 * always faces the camera, so the turn costs no legibility.)
 */
function readingPose(mind) {
  let sum = 0, count = 0;
  for (const other of minds.values()) if (other.staged) { sum += other.place.x; count += 1; }      // the boards on the stage
  const side = count > 1 && mind.place.x > sum / count + 1 ? -1 : 1;    // +1: the others are to the right
  const yaw = -side * READ_YAW;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const half = Math.tan(FOV * Math.PI / 360);
  const dist = Math.max(SHEET_H * 1.42 / (2 * half), SHEET_W / (2 * READ_WIDTH * half * camera.aspect), READ_DEPTH);
  const shift = side * READ_SHIFT * dist * half * camera.aspect;        // the sheet's centre, off the view's centre
  const cx = mind.place.x + rx * SHEET_W / 2, cz = mind.place.z + rz * SHEET_W / 2;
  return { x: cx - fx * dist + rx * shift, y: mind.place.y - SHEET_H / 2 + 3, z: cz - fz * dist + rz * shift, yaw, pitch: 0 };
}

function overviewPose() {
  let far = 0, high = 0;
  for (const mind of minds.values()) if (mind.staged) { far = Math.max(far, -mind.place.z); high = Math.max(high, mind.place.y); }
  return { x: SHEET_W / 2, y: high / 2 + 8, z: 300 + far * 0.25, yaw: 0, pitch: -0.04 };
}

function attend(key, lock) {
  const mind = minds.get(key);
  if (!mind) return;
  // the mind the camera goes to has its board on the stage; one the owner picks stays there while picked
  enterStage(mind);
  if (plugin() && camera) {
    // a view of its own: the mind is picked, and the view decides what picking means there
    current = key;
    if (lock) setMode('locked');
    for (const other of minds.values()) other.row.dataset.current = String(other.key === key);
    viewNow('attend', key);
    if (readerKey && readerKey !== key) openReader(key);
    return;
  }
  if (!camera || setting.view === 'rain') { current = key; openReader(key); return; }      // no board to fly to: the list opens the reader
  if (current === key && lock && mode === 'locked') { openReader(key); return; }
  if (current !== key) warp = 0.3;        // the rain slows as the camera turns to a new mind, then comes back up
  current = key;
  mind.visitedAt = performance.now() / 1000;
  lastSwitch = mind.visitedAt;
  Object.assign(goal, readingPose(mind));
  if (lock) setMode('locked');
  for (const other of minds.values()) {
    other.label.dataset.current = String(other.key === key);
    other.row.dataset.current = String(other.key === key);
    paintFrame(other);
  }
  if (readerKey && readerKey !== key) openReader(key);
}

function setMode(next) {
  mode = next;
  ui.auto.setAttribute('aria-pressed', String(mode === 'auto'));
  ui.overview.setAttribute('aria-pressed', String(mode === 'overview'));
  document.body.dataset.mode = mode;
}

function direct(now) {
  // Whenever the camera is HELD (somebody reads, time is frozen, a hand is on it) the rain flight ends;
  // it starts again from wherever the camera then is, so it never leaps to make up the pause.
  if (readerKey && mode !== 'manual') { flight = null; return; }     // somebody is reading: the camera stays (in overview too)
  if (frozen && orbit && mode !== 'manual') {
    // BULLET TIME: the rain hangs where it was and the camera swings slowly around it
    const swing = orbit.yaw + Math.sin((now - orbit.at) * 0.22) * 0.6;
    // a mind that left while time stood still: the camera keeps circling the place where its board was
    const mind = orbit.key ? minds.get(orbit.key) : null;
    const px = mind ? mind.place.x + Math.cos(swing) * SHEET_W / 2 : orbit.x;
    const pz = mind ? mind.place.z - Math.sin(swing) * SHEET_W / 2 : orbit.z;
    Object.assign(goal, { x: px + Math.sin(swing) * orbit.dist, z: pz + Math.cos(swing) * orbit.dist,
      y: orbit.y + Math.sin((now - orbit.at) * 0.31) * 5, yaw: swing, pitch: orbit.pitch });
    flight = null;
    return;
  }
  // frozen with nothing to circle (reduced motion asks for no swing): time stands still and so does the camera
  if (frozen && mode !== 'manual') { flight = null; return; }
  if (mode === 'manual' && now > manualUntil) setMode('auto');
  if (plugin()) {
    // a view of its own says where the camera belongs; a hand on the camera still wins
    flight = null;
    if (mode === 'manual') return;
    const pose = viewNow('camera', now);
    if (pose) Object.assign(goal, pose);
    return;
  }
  if (setting.view === 'rain') {
    // no board to stand in front of: the camera wanders slowly through the rain (something to get lost in)
    if (mode !== 'auto' && mode !== 'overview') { flight = null; return; }
    // an endless slow flight forward: the rain is made around the camera wherever it is, so there is always more ahead
    if (!flight) flight = { at: now, z: Number.isFinite(cam.z) ? cam.z : HOME.z };
    Object.assign(goal, { x: Math.sin(now * 0.05) * 90, y: 14 + Math.sin(now * 0.037) * 22, z: flight.z - (now - flight.at) * RAIN_FLIGHT,
      yaw: Math.sin(now * 0.03) * 0.3, pitch: 0.04 + Math.sin(now * 0.021) * 0.08 });
    return;
  }
  if (mode === 'overview') { Object.assign(goal, overviewPose()); return; }
  if (mode !== 'auto') return;
  // only boards that belong on the stage: the camera never drifts to one stepping back, nor waits on one
  const live = [...minds.values()].filter(mind => mind.goneAt == null && mind.wanted);
  if (!live.length) { Object.assign(goal, overviewPose()); current = null; return; }
  const here = current && minds.get(current);
  const quiet = here ? now - here.lastLineAt > 9 : true;
  if (here && here.wanted && now - lastSwitch < (quiet ? 5 : 18)) return;
  let best = null, bestScore = -1e9;
  for (const mind of live) {
    const score = mind.activity * 4 - Math.max(0, 50 - (now - mind.visitedAt)) * 0.35 + Math.random() * 0.4;
    if (score > bestScore) { best = mind; bestScore = score; }
  }
  if (best && (best !== here || !here)) attend(best.key, false);
  else lastSwitch = now;
}

function fly(dt, now) {
  const move = (keys.has('w') ? 1 : 0) - (keys.has('s') ? 1 : 0);
  const strafe = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0);
  const lift = (keys.has('e') ? 1 : 0) - (keys.has('q') ? 1 : 0);
  if (move || strafe || lift) {
    const pace = (keys.has('shift') ? 260 : 110) * dt;
    const cy = Math.cos(goal.yaw), sy = Math.sin(goal.yaw);
    goal.x += (-sy * move + cy * strafe) * pace;
    goal.z += (-cy * move - sy * strafe) * pace;
    goal.y += lift * pace + Math.sin(goal.pitch) * move * pace;
    manual(now);
  }
  // a camera that is not a number can never come back: whatever asked for one is refused here
  for (const axis of ['x', 'y', 'z', 'yaw', 'pitch']) {
    if (!Number.isFinite(goal[axis])) goal[axis] = Number.isFinite(cam[axis]) ? cam[axis] : HOME[axis];
    if (!Number.isFinite(cam[axis])) cam[axis] = goal[axis];
  }
  const k = 1 - Math.exp(-dt * (mode === 'manual' ? 7 : 2.1));
  cam.x += (goal.x - cam.x) * k; cam.y += (goal.y - cam.y) * k; cam.z += (goal.z - cam.z) * k;
  cam.yaw += (goal.yaw - cam.yaw) * k; cam.pitch += (goal.pitch - cam.pitch) * k;
  const sway = reducedMotion || mode === 'manual' ? 0 : 1;
  camera.position.set(cam.x + Math.sin(now * 0.21) * 2.6 * sway, cam.y + Math.sin(now * 0.17 + 1) * 1.4 * sway, cam.z);
  // the view leans a little toward the pointer: depth you can feel without touching anything
  parallax.x += (parallax.tx - parallax.x) * Math.min(1, dt * 4);
  parallax.y += (parallax.ty - parallax.y) * Math.min(1, dt * 4);
  camera.rotation.set(cam.pitch - parallax.y * 0.045 * sway, cam.yaw - parallax.x * 0.07 * sway + Math.sin(now * 0.13) * 0.018 * sway, 0);
  basis();
}

function manual(now) {
  if (mode !== 'locked') setMode('manual');
  manualUntil = now + 25;
}

// ── the reader ───────────────────────────────────────────────────────────────
function recordNode(record) {
  const box = el('div', 'reader-record');
  box.dataset.kind = record.kind;
  if (record.status === 'error') box.dataset.error = 'true';
  let headline = record.kind.replace('_', ' ');
  let body = M.clean(record.text);
  if (record.kind === 'tool_call') {
    const call = M.describeCall({ tool: record.tool, text: record.text });
    headline = '▶ ' + call.head;
    if (call.body.length) body = call.body.map(row => row.text).join('\n');
    else body = '';
  } else if (record.kind === 'tool_result') {
    headline = record.status === 'error' ? '◀ result · error' : '◀ result';
    body = M.clean(M.resultText(record.text));
  }
  else if (record.kind === 'turn' || record.kind === 'result') headline = 'says';
  else if (record.kind === 'notice') headline = 'notice';
  const head = el('div', 'reader-record-head', headline + (record.at ? '   ' + record.at.slice(11, 19) : ''));
  box.appendChild(head);
  if (body) box.appendChild(el('pre', 'reader-record-text', body + (record.clipped ? '\n[' + M.CLIPPED_NOTE.slice(2) + ']' : '')));
  box.dataset.n = String(record.n);
  return box;
}

function paintReader() {
  const mind = readerKey && minds.get(readerKey);
  if (!mind) return;
  ui.readerTitle.textContent = mind.info.name;
  ui.readerMeta.textContent = [mind.info.engine, mind.info.model, mind.info.state, mind.info.task].filter(Boolean).join(' · ');
  const body = ui.readerBody;
  const last = body.lastElementChild ? Number(body.lastElementChild.dataset.n) : 0;
  const first = mind.records.length ? mind.records[0].n : 0;
  if (last && (last < first || last > mind.recordSeq)) body.replaceChildren();
  const from = body.lastElementChild ? Number(body.lastElementChild.dataset.n) : 0;
  const stick = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
  for (const record of mind.records) if (record.n > from) body.appendChild(recordNode(record));
  while (body.children.length > RECORD_CAP) body.firstElementChild.remove();
  if (stick) body.scrollTop = body.scrollHeight;
}

function openReader(key) {
  const mind = minds.get(key || current);
  if (!mind) return;
  if (readerKey !== mind.key) ui.readerBody.replaceChildren();
  readerKey = mind.key;
  readerHold = false;
  ui.readerHold.setAttribute('aria-pressed', 'false');
  ui.reader.hidden = false;
  document.body.dataset.reader = 'true';
  paintReader();
  ui.readerBody.scrollTop = ui.readerBody.scrollHeight;
  resizeSoon();
}

function closeReader() {
  readerKey = null;
  ui.reader.hidden = true;
  document.body.dataset.reader = 'false';
  ui.readerBody.replaceChildren();
  resizeSoon();
}
function resizeSoon() { if (renderer) requestAnimationFrame(resize); }

// ── controls ─────────────────────────────────────────────────────────────────
function setFrozen(next) {
  const now = performance.now() / 1000;
  if (next && !reducedMotion && camera) {
    // what to circle: the board being read, or (in real rain, or with nobody attended) the rain just ahead
    const here = boardish() && current ? minds.get(current) : null;
    const mind = here && here.staged ? here : null;      // a board that left the stage is not circled
    const ahead = 150;
    orbit = mind
      ? { key: mind.key, at: now, yaw: goal.yaw, pitch: goal.pitch, y: goal.y, x: mind.place.x + SHEET_W / 2, z: mind.place.z,
        dist: Math.max(READ_DEPTH, Math.hypot(goal.x - (mind.place.x + SHEET_W / 2), goal.z - mind.place.z)) }
      : { key: null, at: now, yaw: goal.yaw, pitch: goal.pitch, y: goal.y, dist: ahead,
        x: goal.x - Math.sin(goal.yaw) * ahead, z: goal.z - Math.cos(goal.yaw) * ahead };
  } else if (!next) {
    const was = orbit;
    orbit = null;
    if (was && was.key && mode !== 'manual' && minds.has(was.key)) Object.assign(goal, readingPose(minds.get(was.key)));
  }
  frozen = next;
  ui.freeze.setAttribute('aria-pressed', String(frozen));
  ui.freeze.textContent = frozen ? 'Release time' : 'Freeze time';
  document.body.dataset.frozen = String(frozen);
}
function setScale(next) {
  timeScale = clamp(next, 0.125, 2);
  ui.speed.textContent = timeScale === 1 ? '' : '×' + timeScale;
}
function step(delta) {
  // the arrows walk the boards on the stage, in their places
  const order = [...minds.values()].filter(mind => mind.goneAt == null && mind.staged && mind.wanted)
    .sort((a, b) => stageSlots.get(a.key) - stageSlots.get(b.key));
  if (!order.length) return;
  const at = order.findIndex(mind => mind.key === current);
  attend(order[(at + delta + order.length) % order.length].key, true);
}

function wireControls() {
  const canvas = $('rain-canvas');
  let drag = null;
  canvas.addEventListener('pointerdown', event => {
    drag = { x: event.clientX, y: event.clientY, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag) {
      const box = canvas.getBoundingClientRect();
      parallax.tx = clamp((event.clientX - box.left) / Math.max(1, box.width) - 0.5, -0.5, 0.5);
      parallax.ty = clamp((event.clientY - box.top) / Math.max(1, box.height) - 0.5, -0.5, 0.5);
      return;
    }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true; drag.x = event.clientX; drag.y = event.clientY;
    goal.yaw += dx * 0.0026;
    goal.pitch = clamp(goal.pitch + dy * 0.0022, -1.2, 1.2);
    if (mode === 'locked' || mode === 'overview') setMode('manual');
    manual(performance.now() / 1000);
  });
  canvas.addEventListener('pointerup', event => {
    const was = drag; drag = null;
    if (!was || was.moved) return;
    const hit = pick(event.clientX, event.clientY);
    if (hit) attend(hit.key, true);
  });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerleave', () => { parallax.tx = 0; parallax.ty = 0; });
  canvas.addEventListener('dblclick', event => { const hit = pick(event.clientX, event.clientY); if (hit) openReader(hit.key); });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const reach = clamp(-event.deltaY, -240, 240) * 0.45;
    const cp = Math.cos(goal.pitch);
    goal.x += -Math.sin(goal.yaw) * cp * reach; goal.z += -Math.cos(goal.yaw) * cp * reach; goal.y += Math.sin(goal.pitch) * reach;
    if (mode === 'locked' || mode === 'overview') setMode('manual');
    manual(performance.now() / 1000);
  }, { passive: false });
  window.addEventListener('keydown', event => {
    // Typing in a field is the field's. On a button or a link only the two keys that PRESS it are its own:
    // every other key (arrows, W A S D, O, H ...) still drives the rain, so clicking a button never kills the keyboard.
    const tag = event.target instanceof HTMLElement ? event.target.tagName : '';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
    if (/^(BUTTON|A)$/.test(tag) && (event.key === 'Enter' || event.key === ' ')) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === ' ') { event.preventDefault(); setFrozen(!frozen); }
    else if (key === 'ArrowRight') step(1);
    else if (key === 'ArrowLeft') step(-1);
    else if (key === 'r' || key === 'Enter') { if (readerKey) closeReader(); else openReader(current); }
    else if (key === 'o') setMode(mode === 'overview' ? 'auto' : 'overview');
    else if (key === 'f') { setMode('auto'); lastSwitch = 0; }
    else if (key === '[') setScale(timeScale / 2);
    else if (key === ']') setScale(timeScale * 2);
    else if (key === 'h') document.body.dataset.bare = String(document.body.dataset.bare !== 'true');
    else if (key === 'c') ui.colour.click();
    else if (key === 'v') choose({ view: VIEW_LIST[(VIEW_LIST.findIndex(view => view.id === setting.view) + 1) % VIEW_LIST.length].id });
    else if (key === 'g') toggleViews(ui.views.hidden);
    else if (key >= '1' && key <= '9' && VIEW_LIST[Number(key) - 1]) choose({ view: VIEW_LIST[Number(key) - 1].id });
    else if (key === 'Escape') { if (!ui.views.hidden) toggleViews(false); else if (!ui.settings.hidden) ui.colour.click(); else if (readerKey) closeReader(); else setMode('auto'); }
    else if (key === 'Shift') keys.add('shift');
    else if ('wasdqe'.includes(key)) keys.add(key);
  });
  window.addEventListener('keyup', event => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === 'Shift') keys.delete('shift'); else keys.delete(key);
  });
  window.addEventListener('blur', () => keys.clear());
  ui.freeze.addEventListener('click', () => setFrozen(!frozen));
  ui.auto.addEventListener('click', () => { setMode('auto'); lastSwitch = 0; });
  ui.overview.addEventListener('click', () => setMode(mode === 'overview' ? 'auto' : 'overview'));
  ui.readerBtn.addEventListener('click', () => { if (readerKey) closeReader(); else openReader(current); });
  ui.help.addEventListener('click', () => {
    ui.helpCard.hidden = !ui.helpCard.hidden;
    ui.help.setAttribute('aria-expanded', String(!ui.helpCard.hidden));
    if (!ui.helpCard.hidden) { ui.settings.hidden = true; ui.colour.setAttribute('aria-expanded', 'false'); }
  });
  ui.readerClose.addEventListener('click', closeReader);
  ui.readerHold.addEventListener('click', () => {
    readerHold = !readerHold;
    ui.readerHold.setAttribute('aria-pressed', String(readerHold));
    if (!readerHold) paintReader();
  });
}

/** Is this mind's label behind a nearer sheet? (The plates hide the rain behind them; the labels are DOM, so they are hidden by hand.) */
function covered(mind) {
  // the label's whole box is tested, not its corner (its width as measured, or as its words suggest)
  const wideOf = one => one.labelWide || M.labelWide(one.info.name, one.meta.textContent);
  const sheetsOnScreen = [];
  for (const other of minds.values()) if (other !== mind && other.rect) sheetsOnScreen.push([other.rect, wideOf(other)]);
  return M.labelCovered(mind.rect, wideOf(mind), sheetsOnScreen);
}

const corner = new THREE.Vector3();
function sheetRect(mind) {
  // the sheet's box on screen: [left, top, right, bottom, depth] in CSS pixels, or null behind the camera
  corner.set(mind.place.x, mind.place.y, mind.place.z).applyMatrix4(camera.matrixWorldInverse);
  const depth = -corner.z;
  if (depth < 2) return null;
  const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
  const f = (h / 2) / Math.tan(THREE.MathUtils.degToRad(FOV / 2)) / depth;
  const left = w / 2 + corner.x * f, top = h / 2 - corner.y * f;
  return [left, top, left + SHEET_W * f, top + SHEET_H * f, depth, f];
}

function pick(clientX, clientY) {
  if (!boardish()) return null;                   // no boards to click: the minds are in the list
  const box = renderer.domElement.getBoundingClientRect();
  const x = clientX - box.left, y = clientY - box.top;
  let best = null, bestDepth = Infinity;
  for (const mind of minds.values()) {
    if (!mind.staged || !(mind.presence > 0)) continue;      // a board off the stage is not there to click
    const rect = sheetRect(mind);
    if (!rect || x < rect[0] || x > rect[2] || y < rect[1] || y > rect[3]) continue;
    if (rect[4] < bestDepth) { best = mind; bestDepth = rect[4]; }
  }
  return best;
}

// ── the frame ────────────────────────────────────────────────────────────────
// One pacing rule (rain/frame_pacing.js): no frame while the tab is hidden, about 10 a second while
// the window is visible but not focused, every frame otherwise, so a background tab leaves the GPU
// to other work. The frame rate is capped to keep CPU cost low: 30 a second by default, 15 or 60 by
// the Motion setting. The gate skips the frames in between before any work is done.
const pacing = frameGate({ targetFps: () => setting.fps });
const cost = { frames: 0, ms: 0 };         // what the page itself costs: frames drawn and time spent in them, per second
let lastFrame = performance.now() / 1000;
let lastStats = 0;
function frame(stamp) {
  requestAnimationFrame(frame);
  if (!pacing.shouldRender(stamp)) return;
  const began = performance.now();
  const now = began / 1000;
  const away = Math.max(0, now - lastFrame);
  const dt = Math.min(pacing.dtCapS(), away);
  lastFrame = now;
  // a spell with no frame drawn (a hidden tab) was the page's own silence, not the minds': no board steps
  // back for it (stats() makes the same allowance for the quiet clock)
  if (away > 6) for (const mind of minds.values()) mind.since = Math.min(now, mind.since + away);
  direct(now);
  fly(dt, now);
  if (!opened) { opened = true; curtain(); }
  wind = reducedMotion ? 0 : Math.sin(now * 0.07) * 0.15 + Math.sin(now * 0.23) * 0.05;
  // the ground has no edge: its grid steps along under the camera, a whole square at a time
  if (grid) { grid.position.x = Math.round(cam.x / GRID_CELL) * GRID_CELL; grid.position.z = Math.round(cam.z / GRID_CELL) * GRID_CELL; }
  warp += (1 - warp) * (1 - Math.exp(-dt * 1.6));
  if (!frozen) {
    const elapsed = dt * timeScale * warp;
    T += elapsed;
    const active = plugin();
    for (const mind of minds.values()) {
      mind.activity *= Math.exp(-dt / 8);
      if (!active && mind.queue.length && T >= mind.nextRowAt) {
        spawnRow(mind, mind.queue.shift());
        mind.nextRowAt = T + ROW_EVERY;
      }
    }
    if (active) viewNow('frame', elapsed, now);
    else { pour(elapsed); weather(elapsed); }
  }
  for (const mind of [...minds.values()]) {
    if (mind.goneAt != null && now > mind.goneAt) { forget(mind); dropMind(mind); continue; }
    // a mind that writes in pieces went quiet: the line it was in the middle of is shown as it stands
    if (mind.open && now - mind.open.at >= M.PIECE_QUIET_S) {
      const rest = M.settle(mind.open, now);
      mind.open = null;
      if (rest) hooks.lines(mind.key, [rest], { seed: false, whole: true });
    }
    // an idle board steps back: its presence follows M.onStage in every view (a change of view finds it as
    // it is) and holds still while time does; wholly gone, it leaves the stage and frees its place
    stageMind(mind, now);
    if (!frozen) mind.presence = M.fade(mind.presence, mind.wanted, dt);
    if (mind.staged && !mind.wanted && mind.presence === 0) leaveStage(mind);
    // only the two board views have boards: everywhere else there is no plate, cursor or label to place
    if (!boardish()) { if (mind.cursor.visible) mind.cursor.visible = false; continue; }
    const seen = M.presenceAlpha(mind.presence);          // how much of its board is there: slab, brackets, cursor, label
    mind.plate.visible = setting.view === 'boards' && seen > 0;
    if (mind.alpha !== seen) { mind.alpha = seen; paintSlab(mind, seen); }
    if (!seen) {
      // off the stage: nothing of its board is drawn, placed or hit, and the Minds list still has it
      if (mind.cursor.visible) mind.cursor.visible = false;
      if (!mind.label.hidden) mind.label.hidden = true;
      mind.rect = null;
      continue;
    }
    // the plate stands just behind the text and faces the camera with it
    sheetPoint(mind, 0.5, 0.5, tmp).addScaledVector(forward, 0.7);
    mind.plate.position.copy(tmp);
    mind.plate.quaternion.copy(camera.quaternion);
    // the breathing cursor stands on the first cell of the top line, whenever nothing is being typed there
    const waiting = boardish() && !mind.info.finished && !mind.queue.length && T >= mind.nextRowAt + 0.4;
    mind.cursor.visible = waiting;
    if (waiting) {
      sheetPoint(mind, 0.5 * CHAR_W / SHEET_W, 0.5 * LINE_H / SHEET_H, tmp);
      mind.cursor.position.copy(tmp);
      mind.cursor.quaternion.copy(camera.quaternion);
      mind.cursor.material.opacity = (frozen ? 0.5 : 0.18 + 0.5 * (0.5 + 0.5 * Math.sin(now * 2.6 + mind.owner))) * seen;
    }
    const rect = sheetRect(mind);
    mind.rect = rect;
    const label = mind.label;
    if (!rect || rect[4] > 1100 || covered(mind)) { if (!label.hidden) label.hidden = true; }
    else {
      if (label.hidden) label.hidden = false;
      if (mind.labelWide == null) mind.labelWide = label.offsetWidth || null;      // measured once per change of its words
      const scale = M.labelScale(rect);
      label.style.transform = 'translate(' + rect[0].toFixed(1) + 'px,' + (rect[1] - 6).toFixed(1) + 'px) translateY(-100%) scale(' + scale.toFixed(3) + ')';
      label.style.opacity = (clamp(1.25 - rect[4] / 900, 0.25, 1) * seen).toFixed(2);
    }
  }
  // a stage whose every board has stepped back says why, in the caption the views of their own use
  if (boardish()) {
    let resting = minds.size > 0;
    for (const mind of minds.values()) if (mind.wanted || mind.presence > 0) { resting = false; break; }
    const words = resting ? 'Every mind is resting · a board comes back the moment its mind does something · pick a mind on the left to bring its board up' : '';
    if (ui.caption.textContent !== words) viewTools.caption(words);
  }
  for (let i = rings.length - 1; i >= 0; i -= 1) {
    const ring = rings[i];
    const age = now - ring.userData.born;
    if (age < 0) continue;                 // a ripple waits for its bolt to land
    const s = 2 + age * ring.userData.grow;
    ring.scale.set(s, s, 1);
    ring.material.opacity = Math.max(0, 0.9 * (1 - age / ring.userData.life));
    if (age > ring.userData.life) { scene.remove(ring); ring.geometry.dispose(); ring.material.dispose(); rings.splice(i, 1); }
  }
  rain.setTime(T); sheets.setTime(T);
  rain.commit(); sheets.commit();
  atlas.flush(now * 1000);
  renderer.render(scene, camera);
  cost.frames += 1;
  cost.ms += performance.now() - began;
  if (now - lastStats > 1) {
    // the page was not running (a hidden tab): that silence was ours, not the minds'
    if (now - lastStats > 6) for (const mind of minds.values()) mind.lastLineAt = Math.min(now, mind.lastLineAt + now - lastStats);
    lastStats = now; stats(now);
  }
}

function stats(now) {
  while (flow.length && now - flow[0][0] > 300) flow.shift();
  let read = 0, wrote = 0, fell = 0, calls = 0;
  for (const [at, charsIn, charsOut, drawn, called] of flow) {
    read += charsIn; wrote += charsOut;
    if (now - at <= 5) fell += drawn;
    if (now - at <= 60) calls += called;
  }
  // the cost meter: frames drawn in the last second, the page's own time in each, and how many glyphs the GPU is asked for
  ui.statCost.textContent = cost.frames + ' fps · ' + (cost.frames ? (cost.ms / cost.frames).toFixed(1) : '0') + ' ms · '
    + (rain ? rain.count + sheets.count : 0) + ' glyphs';
  cost.frames = 0; cost.ms = 0;
  ui.statFall.textContent = String(Math.round(fell / 5));
  ui.statCalls.textContent = String(calls);
  const total = read + wrote;
  if (!total) { ui.flowText.textContent = 'no text has moved yet'; ui.flowIn.style.width = '0%'; ui.flowOut.style.width = '0%'; }
  else {
    const share = Math.round(read / total * 100);
    ui.flowIn.style.width = share + '%'; ui.flowOut.style.width = (100 - share) + '%';
    ui.flowText.textContent = 'read ' + share + '% ↑  ·  written ' + (100 - share) + '% ↓  ·  last 5 min';
  }
  for (const mind of minds.values()) {
    mind.rowBar.style.width = clamp(mind.activity * 9, 0, 100).toFixed(0) + '%';
    // a mind that has written nothing for a while is thinking, or waiting on a tool: say for how long
    const silent = now - mind.lastLineAt;
    const quiet = mind.info.finished || silent < 8 || silent > 86400 ? '' : (silent < 90 ? Math.round(silent) + ' s' : Math.round(silent / 60) + ' min');
    if (quiet !== mind.quiet) { mind.quiet = quiet; paintMind(mind); }
  }
  if (ownerCall || hooks.waitingOnOwner != null) paintBanner();
}

// ── the feed's clock ─────────────────────────────────────────────────────────
// Where the feed comes from. With no ?live= in the address the page reads the made-up fleet in
// mock/mock_fleet.js and needs no server at all. ?live=https://your.host:port (or ?live=/ for the
// same origin as the page) reads your own backend instead: see API.md for what each path must answer.
const LIVE = new URLSearchParams(location.search).get('live');
const LIVE_BASE = LIVE == null ? null : LIVE.replace(/\/+$/, '');
const mock = LIVE_BASE == null ? createMockServer() : null;

async function getJson(path) {
  if (mock) return mock.getJson(path);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 15000);
  try {
    const answer = await fetch(LIVE_BASE + path, { cache: 'no-store', credentials: 'same-origin', signal: stop.signal,
      headers: { Accept: 'application/json' } });
    if (answer.status === 403) throw new Error('the server refused this page (403)');
    if (!answer.ok) throw new Error('the server answered ' + answer.status);
    return await answer.json();
  } finally { clearTimeout(timer); }
}

/** Poll now, then again every ms. -> a promise for the end of the first turn. */
function every(name, poll, ms) {
  const turn = async () => {
    if (!document.hidden) {
      try { await poll(); note(name, ''); }
      catch (error) { note(name, error && error.name === 'AbortError' ? 'no answer in 15 s' : String((error && error.message) || error)); }
    }
    setTimeout(turn, ms);
  };
  return turn();
}

async function start() {
  wireControls();
  setMode('auto'); setFrozen(false);
  let webgl = true;
  try { setupScene(); } catch (error) {
    renderer = null;                      // a half-built scene is no scene: the palette must not touch it
    webgl = false;
    note('3D', 'this browser could not start WebGL (' + String((error && error.message) || error) + '). The reader still works: pick a mind on the left.');
    document.body.dataset.flat = 'true';
  }
  await loadViews();
  // a remembered view that did not load this time is not a blank page: it is the boards
  if (!M.BUILT_IN_VIEWS.includes(setting.view) && !plugins.has(setting.view)) setting = { ...setting, view: 'boards' };
  wireSettings();
  viewNow('enter');
  applyPalette();
  const feed = createFeed({ getJson, hooks });
  // output is read as soon as the first family tree says whom to read: no dead second at the start
  every('family tree', feed.pollTree, POLL.tree).then(() => every('output', feed.pollStreams, POLL.streams));
  every('codex children', feed.pollChildren, POLL.children);
  every('landings', feed.pollLandings, POLL.landings);
  every('room', feed.pollRoom, POLL.room);
  every('questions', feed.pollQuestions, POLL.questions);
  every('owner decisions', feed.pollWaiting, POLL.waiting);
  if (webgl) requestAnimationFrame(frame);
  else setInterval(() => {
    const now = performance.now() / 1000;
    for (const mind of [...minds.values()]) if (mind.goneAt != null && now > mind.goneAt) { forget(mind); dropMind(mind); }
    stats(now);
  }, 1000);
}

if (document.fonts && document.fonts.load) {
  // the atlas is painted from the vendored font, so wait for it (briefly) before the first glyph
  Promise.race([document.fonts.load('500 38px "Chivo Mono"'), new Promise(done => setTimeout(done, 1500))]).then(start, start);
} else start();
