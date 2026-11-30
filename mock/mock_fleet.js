// mock_fleet.js -- a made-up agent fleet, so Rain runs with no server at all.
//
// createMockServer().getJson(path) answers every path rain_feed.js reads (see API.md) with the
// same JSON shapes a real backend would send. Everything here is invented: the agent names, the
// tasks, the files, the code, the commits. A small seeded random source drives it, so two runs
// look alike but the fleet keeps moving: agents think, call tools, edit files, run tests that pass
// or fail, commits land, questions open and close, and now and then a lead calls the owner.
//
// To read your own backend instead, open the page with ?live=https://your.host:port

const SCREEN = 'mock-screen-1';           // the privacy screen's epoch: constant, so nothing is purged

// ── a tiny seeded random source ──────────────────────────────────────────────
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── the cast ────────────────────────────────────────────────────────────────
// id "<engine>:<job number>" is a job with an output stream; "seat/<label>" is a live terminal with none.
const AGENTS = [
  { id: 'claude:1001', name: 'lead-alpha', engine: 'claude', model: 'claude-opus', role: 'orchestrator', parent: null,
    task: 'Coordinate the pathfinding and upload work' },
  { id: 'claude:1002', name: 'worker-03', engine: 'claude', model: 'claude-sonnet', parent: 'claude:1001',
    task: 'Fix the pathfinding cache' },
  { id: 'codex:1003', name: 'worker-07', engine: 'codex', model: 'gpt-codex', parent: 'claude:1001',
    task: 'Add retry with backoff to the upload client' },
  { id: 'qwen:1004', name: 'worker-11', engine: 'qwen', model: 'qwen-coder', parent: 'claude:1001',
    task: 'Write tests for the inventory parser' },
  { id: 'claude:1005', name: 'lead-beta', engine: 'claude', model: 'claude-fable', role: 'orchestrator', parent: null,
    task: 'Speed up the tile renderer' },
  { id: 'claude:1006', name: 'worker-12', engine: 'claude', model: 'claude-sonnet', parent: 'claude:1005',
    task: 'Batch the tile draw calls' },
  { id: 'claude:1007', name: 'worker-15', engine: 'claude', model: 'claude-haiku', parent: 'claude:1005',
    task: 'Tidy the logging setup', done: true },
  { id: 'seat/lead-gamma', name: 'lead-gamma', engine: 'claude', model: 'claude-sonnet', role: 'orchestrator', parent: null,
    seatState: 'idle', last: 'Read ROADMAP.md' },
];
// one native helper thread under the codex job: a Codex sub-agent with a stream of its own
const NATIVE = { parent: 'codex:1003', root: 1003, thread: '3f2a9c10-7b4e-4d21-9a6f-0c5e8b1d2a77', name: 'helper-a',
  task: 'Read the upload client and list the failure paths' };

// ── what they say and do ────────────────────────────────────────────────────
const PROJECTS = {
  'Fix the pathfinding cache': { dir: 'src/path', files: ['cache.py', 'grid.py', 'astar.py'], test: 'tests/test_path_cache.py' },
  'Add retry with backoff to the upload client': { dir: 'src/net', files: ['upload.py', 'retry.py', 'client.py'], test: 'tests/test_upload.py' },
  'Write tests for the inventory parser': { dir: 'src/inventory', files: ['parser.py', 'schema.py'], test: 'tests/test_inventory_parser.py' },
  'Speed up the tile renderer': { dir: 'src/render', files: ['tiles.py', 'atlas.py'], test: 'tests/test_tiles.py' },
  'Batch the tile draw calls': { dir: 'src/render', files: ['batch.py', 'tiles.py', 'shader.py'], test: 'tests/test_batch.py' },
  'Coordinate the pathfinding and upload work': { dir: 'docs', files: ['PLAN.md', 'NOTES.md'], test: 'tests' },
  'Read the upload client and list the failure paths': { dir: 'src/net', files: ['upload.py', 'client.py'], test: 'tests/test_upload.py' },
  'Tidy the logging setup': { dir: 'src/core', files: ['log.py'], test: 'tests/test_log.py' },
};

const THOUGHTS = [
  'Let me look at how the cache key is built before changing anything.',
  'The failing case is a stale entry after the grid changes. I will invalidate on every grid edit.',
  'That read confirms it: the key ignores the blocked cells, so two different grids share one entry.',
  'Next I will add a regression test that edits the grid between two lookups.',
  'The retry loop should cap its delay and add a little jitter so clients do not retry in lockstep.',
  'I am going to run the focused tests first, then the wider suite.',
  'Good: the change is small and the tests cover both the hit and the miss path.',
  'This function does two jobs. I will split the parsing from the validation.',
  'The renderer uploads one buffer per tile. Batching them by atlas page should cut the draw calls a lot.',
  'One test fails on an empty input. The parser should return an empty list there, not raise.',
  'Plan: read, change one thing, test, then commit. Nothing else in this pass.',
  'The numbers look right now. Writing up a short summary for the lead.',
];
const SNIPPETS = [
  ['    key = (start, goal)', '    key = (start, goal, grid.version)'],
  ['    return self._cache[key]', '    hit = self._cache.get(key)\n    if hit is not None:\n        return hit'],
  ['    delay = base', '    delay = min(cap, base * 2 ** attempt)\n    delay += random.uniform(0, delay / 10)'],
  ['def parse(text):\n    rows = text.split("\\n")', 'def parse(text):\n    if not text.strip():\n        return []\n    rows = text.splitlines()'],
  ['    for tile in tiles:\n        draw(tile)', '    for page, group in by_atlas_page(tiles):\n        draw_batch(page, group)'],
  ['log = logging.getLogger()', 'log = logging.getLogger(__name__)'],
];
const READ_BODIES = [
  'class PathCache:\n    def __init__(self, size=512):\n        self._cache = {}\n        self._size = size\n\n    def lookup(self, start, goal, grid):\n        key = (start, goal)\n        return self._cache[key]',
  'def upload(client, blob, attempts=5):\n    for attempt in range(attempts):\n        try:\n            return client.put(blob)\n        except TimeoutError:\n            time.sleep(base)\n    raise UploadFailed(blob.name)',
  'def render(tiles):\n    for tile in tiles:\n        draw(tile)\n    flush()',
  '# Plan\n\n1. Fix the pathfinding cache (worker-03)\n2. Retry for uploads (worker-07)\n3. Parser tests (worker-11)',
];
const ROOM_POSTS = [
  '[lead-alpha -> owner] The cache fix is ready for review: one file, tests green.',
  '[worker-03 -> lead-alpha] Regression test added; the stale-entry case now passes.',
  '[lead-beta -> owner] Should the tile batching land before or after the atlas change?',
  '[worker-07 -> lead-alpha] Retry cap is 30 s with 10% jitter, as planned.',
  '[worker-12 -> lead-beta] Draw calls down from 4,000 to 130 on the sample map.',
];

// ── the server ──────────────────────────────────────────────────────────────
export function createMockServer({ seed = 20261130, now = () => Date.now() } = {}) {
  const random = mulberry32(seed);
  const pick = list => list[Math.floor(random() * list.length) % list.length];
  const hex = n => { let s = ''; for (let i = 0; i < n; i += 1) s += '0123456789abcdef'[Math.floor(random() * 16)]; return s; };
  const iso = t => new Date(t).toISOString();
  const started = now();

  // every streamed mind keeps a log of lines; a line's cursor is its index + 1, and cursors only grow
  const minds = new Map();
  const addMind = (key, info, extra = {}) => minds.set(key, {
    key, info, log: [], seq: 0, next: started + random() * 1500, step: 0, call: 0, pendingTest: null, ...extra });
  for (const a of AGENTS) if (!a.done && !a.id.startsWith('seat/')) addMind('job:' + a.id.split(':')[1], a, { runId: 5000 + Number(a.id.split(':')[1]) });
  addMind('native:' + NATIVE.root + ':' + NATIVE.thread, NATIVE, { native: true });

  // a little history before the page opened, so the first read has something to seed the boards with
  for (const mind of minds.values()) for (let i = 0; i < 10; i += 1) act(mind, started - (10 - i) * 4000);

  const commits = [];
  const room = [];
  const desks = new Map();               // desk -> [{ qid, text }]
  let roomId = 300, qid = 40, waiting = { package: 1, unit: 2 };
  for (let i = 0; i < 6; i += 1) land(started - (6 - i) * 60000);
  post(started - 20000);
  let nextLand = started + 25000, nextPost = started + 12000, nextQuestion = started + 30000, nextWaiting = started + 45000;

  function line(mind, t, fields) {
    const entry = { kind: 'turn', text: '', tool: null, file: null, at: iso(t), clock: null, status: null, call_id: null,
      clipped: false, ...fields };
    mind.log.push(entry);
    entry.cursor = (mind.seq += 1);
    entry.record_index = 0;
  }

  /** One step of a mind's work, written at time t. */
  function act(mind, t) {
    const project = PROJECTS[mind.info.task] || PROJECTS['Fix the pathfinding cache'];
    const file = project.dir + '/' + pick(project.files);
    const id = () => 'call_' + mind.key.replace(/[^0-9a-z]/gi, '').slice(-6) + '_' + (mind.call += 1);
    const claudeLike = mind.info.engine !== 'codex';
    if (mind.pendingTest) {                                  // a test run answers the call before it
      const { callId, fail } = mind.pendingTest;
      mind.pendingTest = null;
      const n = 8 + Math.floor(random() * 30);
      const text = fail
        ? '....F' + '.'.repeat(Math.min(n, 20)) + '\n\nFAILED ' + project.test + '::test_empty_input - AssertionError\n1 failed, ' + (n - 1) + ' passed in ' + (0.3 + random()).toFixed(2) + 's'
        : '.'.repeat(Math.min(n, 30)) + '\n' + n + ' passed in ' + (0.2 + random()).toFixed(2) + 's';
      line(mind, t, { kind: 'tool_result', text, status: fail ? 'error' : 'ok', call_id: callId });
      return;
    }
    const roll = random();
    if (roll < 0.30) {
      line(mind, t, { kind: 'turn', text: pick(THOUGHTS) });
    } else if (roll < 0.50) {
      const callId = id();
      line(mind, t, { kind: 'tool_call', tool: claudeLike ? 'Read' : 'read_file', file,
        text: JSON.stringify({ file_path: file }), call_id: callId });
      line(mind, t + 200, { kind: 'tool_result', text: pick(READ_BODIES), status: 'ok', call_id: callId });
    } else if (roll < 0.70) {
      const [before, after] = pick(SNIPPETS);
      const callId = id();
      if (claudeLike) {
        line(mind, t, { kind: 'tool_call', tool: 'Edit', file,
          text: JSON.stringify({ file_path: file, old_string: before, new_string: after }), call_id: callId });
      } else {
        const patch = '*** Begin Patch\n*** Update File: ' + file + '\n' + before.split('\n').map(r => '-' + r).join('\n')
          + '\n' + after.split('\n').map(r => '+' + r).join('\n') + '\n*** End Patch';
        line(mind, t, { kind: 'tool_call', tool: 'apply_patch', text: JSON.stringify({ input: patch }), call_id: callId });
      }
      line(mind, t + 150, { kind: 'tool_result', text: 'The file ' + file + ' has been updated.', status: 'ok', call_id: callId });
    } else if (roll < 0.82) {
      const callId = id();
      line(mind, t, { kind: 'tool_call', tool: claudeLike ? 'Bash' : 'shell',
        text: JSON.stringify({ command: 'pytest ' + project.test + ' -q', description: 'Run the focused tests' }), call_id: callId });
      mind.pendingTest = { callId, fail: random() < 0.3 };
    } else if (roll < 0.90) {
      const callId = id();
      line(mind, t, { kind: 'tool_call', tool: claudeLike ? 'Grep' : 'shell',
        text: claudeLike ? JSON.stringify({ pattern: 'def ' + pick(['lookup', 'upload', 'parse', 'render']), path: project.dir })
          : JSON.stringify({ command: 'rg -n "def " ' + project.dir }), call_id: callId });
      line(mind, t + 120, { kind: 'tool_result', text: file + ':12:def lookup(self, start, goal, grid):\n' + file + ':40:def clear(self):', status: 'ok', call_id: callId });
    } else if (roll < 0.99) {
      line(mind, t, { kind: 'turn', text: 'Summary so far: ' + mind.info.task.toLowerCase() + '. ' + pick(THOUGHTS) });
    } else {
      // a record the server's privacy screen withheld: the page draws random glyphs for it, never text
      line(mind, t, { kind: 'notice', text: 'Recording record withheld' });
    }
  }

  function land(t) {
    const project = pick(Object.values(PROJECTS));
    const files = project.files.slice(0, 1 + Math.floor(random() * project.files.length))
      .map(f => ({ path: project.dir + '/' + f, lines: 3 + Math.floor(random() * 80) }));
    commits.unshift({ sha: hex(40), time: Math.floor(t / 1000), subject: 'Sample change ' + (commits.length + 1),
      files, dirs: [{ path: project.dir, lines: files.reduce((s, f) => s + f.lines, 0) }], ticks: [] });
    commits.splice(30);
  }
  function post(t) {
    roomId += 1 + Math.floor(random() * 3);
    room.push({ id: roomId, at: iso(t), author: 'sample', text: pick(ROOM_POSTS) });
    room.splice(0, Math.max(0, room.length - 200));
  }

  /** Move the made-up world forward to the present. */
  function advance() {
    const t = now();
    for (const mind of minds.values()) {
      let guard = 0;
      while (mind.next <= t && guard < 20) {
        act(mind, mind.next);
        mind.next += mind.pendingTest ? 1500 + random() * 2500 : 700 + random() * 3800;
        guard += 1;
      }
      if (mind.next < t) mind.next = t + 500;
      if (mind.log.length > 600) mind.log.splice(0, mind.log.length - 400);   // cursors are absolute, so trimming is safe
    }
    while (nextLand <= t) { land(nextLand); nextLand += 25000 + random() * 30000; }
    while (nextPost <= t) { post(nextPost); nextPost += 25000 + random() * 25000; }
    while (nextQuestion <= t) {
      const desk = pick(['lead-alpha', 'lead-beta']);
      const list = desks.get(desk) || [];
      if (list.length && random() < 0.5) list.shift();       // an answered question closes
      else list.push({ qid: (qid += 1), text: 'Sample question ' + qid });
      desks.set(desk, list);
      nextQuestion += 30000 + random() * 40000;
    }
    while (nextWaiting <= t) {
      if (random() < 0.6) waiting.unit += 1; else waiting = { package: waiting.package, unit: Math.max(0, waiting.unit - 1) };
      nextWaiting += 40000 + random() * 40000;
    }
  }

  // ── the paths ──────────────────────────────────────────────────────────────
  function tree() {
    const nodes = new Map();
    for (const a of AGENTS) {
      const seat = a.id.startsWith('seat/');
      nodes.set(a.id, { id: a.id, name: a.name, engine: a.engine, model: a.model,
        state: seat ? a.seatState : a.done ? 'done' : 'working', role: a.role || (seat ? 'orchestrator' : 'worker'),
        task: seat ? null : a.task, last: a.last || null, run_id: seat ? null : 5000 + Number(a.id.split(':')[1]),
        elapsed_s: Math.round((now() - started) / 1000) + 600, file: null, description: null, mode: null, children: [] });
    }
    const roots = [];
    for (const a of AGENTS) {
      const node = nodes.get(a.id);
      if (a.parent && nodes.has(a.parent)) nodes.get(a.parent).children.push(node); else roots.push(node);
    }
    return { roots, collisions: [], busy: false, note: '' };
  }

  function children() {
    return { nodes: [{ id: 'native:' + NATIVE.root + ':' + NATIVE.thread, stream_key: 'native:' + NATIVE.root + ':' + NATIVE.thread,
      parent_id: NATIVE.parent, engine: 'codex', name: NATIVE.name }], screen_generation: SCREEN, busy: false, note: '' };
  }

  function streams(want) {
    const out = { streams: [], cap: 24, window: 200, busy: false, note: '', screen_generation: SCREEN };
    for (const selector of String(want || '').split(',').filter(Boolean).slice(0, 24)) {
      const parts = selector.split(':');
      const native = parts[0] === 'native';
      const key = parts.slice(0, native ? 3 : 2).join(':');
      const cursorText = parts[native ? 3 : 2];
      const after = cursorText ? Number(cursorText) : null;
      const mind = minds.get(key);
      const page = { key, lines: [], source: null, next_after: null, source_generation: null, reset: false,
        more: false, earlier: false, tail: true, note: 'No recorded run' };
      if (!mind) { out.streams.push(page); continue; }
      const fresh = after == null ? mind.log.slice(-12) : mind.log.filter(l => l.cursor > after).slice(0, 40);
      Object.assign(page, { source: 'recording', view: 'owner-output', source_generation: 'gen-' + key,
        lines: fresh.map(l => ({ ...l })), next_after: fresh.length ? fresh[fresh.length - 1].cursor : (after ?? mind.seq),
        earlier: after == null && mind.log.length > 12, note: fresh.length ? '' : 'Recording is quiet' });
      if (mind.native) Object.assign(page, { native: true, root_run_id: NATIVE.root, thread_id: NATIVE.thread, engine: 'codex' });
      else Object.assign(page, { job_id: Number(key.split(':')[1]), run_id: mind.runId, engine: mind.info.engine });
      out.streams.push(page);
    }
    return out;
  }

  function roomPage(query) {
    const limit = Math.min(500, Number(query.get('limit')) || 100);
    const after = query.has('after') ? Number(query.get('after')) : null;
    const items = after == null ? room.slice(-limit) : room.filter(item => item.id > after).slice(0, limit);
    return { items, note: '' };
  }

  async function getJson(path) {
    advance();
    const url = new URL(path, 'http://mock.invalid');
    const query = url.searchParams;
    let body;
    switch (url.pathname) {
      case '/api/deck/tree': body = tree(); break;
      case '/api/deck/owner-children': body = children(); break;
      case '/api/deck/owner-streams': body = streams(query.get('want')); break;
      case '/api/landings': body = { ok: true, error: null, ref: 'main', limit: 30, commits }; break;
      case '/api/room': body = roomPage(query); break;
      case '/api/questions': body = { desks: [...desks].map(([desk, questions]) => ({ desk, questions })) }; break;
      case '/api/roadmap-upcoming': body = { owner_waiting: { groups: { package: { count: waiting.package }, unit: { count: waiting.unit }, closed: { count: 9 } } } }; break;
      default: throw new Error('the mock has no path ' + url.pathname);
    }
    await new Promise(done => setTimeout(done, 20 + random() * 60));   // a little network-like delay
    return JSON.parse(JSON.stringify(body));
  }

  return { getJson };
}
