// rain_model.js -- the Rain page's pure logic.
//
// No DOM, no three.js, no fetch: everything here is a function of its
// arguments, so a node rig can hold it. What the page SHOWS is decided here:
// which recorded line becomes which rows of falling text, what counts as an
// event worth a flash, and where each agent stands in the volume.
//
// THE RULE THIS FILE KEEPS: the page draws only text the server already
// screened (/api/deck/owner-streams). Nothing here invents agent text. The one
// thing it makes up is CIPHER: random glyphs for a record the screen withheld,
// drawn from Math.random and never from the record (the server sends only the
// fixed words "Recording record withheld").

export const COLS = 72;                 // characters across one sheet
export const ROWS = 26;                 // lines a sheet holds before a line crumbles
export const WITHHELD = 'Recording record withheld';

/** Rows one record may add, by how deep that agent's queue already is. */
export const ROW_CAPS = Object.freeze({
  calm: Object.freeze({ say: 12, call: 22, res: 6, note: 2 }),
  busy: Object.freeze({ say: 5, call: 8, res: 2, note: 1 }),
  none: Object.freeze({ say: 4000, call: 4000, res: 4000, note: 4000 }),      // real rain: the whole record falls
});
export const BUSY_QUEUE = 18;           // queued rows at which the busy caps apply
export const QUEUE_CAP = 64;            // rows one agent may hold waiting to fall
export const STREAM_CAP = 900;          // rows one agent may hold waiting to fall as rain

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2066}-\u{2069}\u{feff}]/gu;

/** Recorded text made safe to lay out: no ANSI, no control or bidi characters, tabs as two spaces. */
export function clean(text) {
  return String(text == null ? '' : text)
    .replace(ANSI, '').replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(CONTROL, '');
}

function readJsonString(text, i) {
  let out = '';
  for (; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') return out;
    if (c !== '\\') { out += c; continue; }
    i += 1;
    const n = text[i];
    if (n === undefined) break;
    if (n === 'n') out += '\n';
    else if (n === 't') out += '\t';
    else if (n === 'r') out += '\r';
    else if (n === 'b' || n === 'f') out += ' ';
    else if (n === 'u') {
      const hex = text.slice(i + 1, i + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) { out += String.fromCharCode(parseInt(hex, 16)); i += 4; }
    } else out += n;
  }
  return out;                           // the server clipped the record: what arrived is what is shown
}

/**
 * One string field of a JSON object, read even when the JSON was clipped
 * mid-string (the server clips a line at its display limit, so a long
 * tool-call input is not valid JSON any more). -> string or null.
 */
export function jsonField(text, key) {
  const src = String(text == null ? '' : text);
  const needle = '"' + key + '"';
  let at = src.indexOf(needle);
  while (at !== -1) {
    let i = at + needle.length;
    while (src[i] === ' ') i += 1;
    if (src[i] === ':') {
      i += 1;
      while (src[i] === ' ') i += 1;
      if (src[i] === '"') return readJsonString(src, i + 1);
    }
    at = src.indexOf(needle, at + 1);
  }
  return null;
}

const WRITE_TOOLS = new Set(['edit', 'multiedit', 'write', 'notebookedit', 'apply_patch', 'write_file',
  'edit_file', 'str_replace_editor', 'create_file', 'replace']);
const READ_TOOLS = new Set(['read', 'grep', 'glob', 'read_file', 'list_dir', 'ls', 'view', 'webfetch',
  'websearch', 'search', 'find', 'open']);
const RUN_TOOLS = new Set(['bash', 'shell', 'exec_command', 'run', 'repl', 'local_shell', 'terminal']);

/** Which way a tool call moves text: 'write' falls into the engine, 'read' rises out of it. */
export function flowOf(tool, body) {
  const name = String(tool || '').toLowerCase();
  if (WRITE_TOOLS.has(name)) return 'write';
  if (READ_TOOLS.has(name)) return 'read';
  if (RUN_TOOLS.has(name)) {
    const code = String(body || '');
    if (/\b(?:edit|write)\s*\(|\bapply_patch\b|\bgit (?:commit|apply|add)\b/.test(code)) return 'write';
    if (/\bfile\s*\(|\b(?:cat|rg|grep|sed -n|head|tail|ls|git (?:log|show|diff|grep|status))\b/.test(code)) return 'read';
    return 'run';
  }
  return 'other';
}

/** A repository path short enough to draw: the part after the checkout root. */
export function shortPath(path) {
  const p = clean(path).trim();
  if (!p) return '';
  const cut = p.match(/\/(?:Work|work|src|repos?)\/[^/]+\/(.+)$/);
  if (cut) return cut[1];
  const parts = p.split('/').filter(Boolean);
  return p.startsWith('/') && parts.length > 3 ? parts.slice(-3).join('/') : parts.join('/');
}

function prefixed(text, mark, tone) {
  return clean(text).split('\n').map(row => ({ text: mark + row, tone }));
}

/**
 * A tool call as a headline and a body. -> { head, body: [{text, tone}], flow, file, chars }
 * The input arrives as the server sent it: a JSON string, perhaps clipped.
 */
export function describeCall(line) {
  const tool = clean(line && line.tool) || 'tool';
  const raw = String(line && line.text != null ? line.text : '');
  const field = key => jsonField(raw, key);
  const file = clean(line && line.file) || field('file_path') || field('path') || field('notebook_path') || '';
  const name = tool.toLowerCase();
  let body = [];
  let headTail = file ? shortPath(file) : '';
  if (name === 'edit' || name === 'multiedit' || name === 'str_replace_editor' || name === 'replace') {
    const before = field('old_string') ?? field('old_str');
    const after = field('new_string') ?? field('new_str');
    if (before != null) body = body.concat(prefixed(before, '- ', 'del'));
    if (after != null) body = body.concat(prefixed(after, '+ ', 'add'));
  } else if (name === 'write' || name === 'write_file' || name === 'create_file') {
    const content = field('content') ?? field('file_text');
    if (content != null) body = prefixed(content, '+ ', 'add');
  } else if (name === 'apply_patch') {
    const patch = field('input') ?? field('patch') ?? raw;
    body = clean(patch).split('\n').map(row => ({
      text: row, tone: row.startsWith('+') ? 'add' : row.startsWith('-') ? 'del' : 'code' }));
    const target = /^\*\*\* (?:Update|Add|Delete) File: (.+)$/m.exec(clean(patch));
    if (target && !headTail) headTail = shortPath(target[1]);
  } else if (RUN_TOOLS.has(name)) {
    const code = field('code') ?? field('command') ?? field('cmd') ?? field('script');
    const why = field('description');
    if (why && !headTail) headTail = clean(why).split('\n')[0];
    if (code != null) body = prefixed(code, '', 'code');
  } else if (name === 'grep' || name === 'glob' || name === 'search' || name === 'websearch') {
    const what = field('pattern') ?? field('query');
    if (what != null) headTail = (headTail ? headTail + '  ' : '') + '/' + clean(what).split('\n')[0] + '/';
  } else if (name === 'agent' || name === 'task') {
    const why = field('description');
    if (why) headTail = clean(why).split('\n')[0];
    const prompt = field('prompt');
    if (prompt != null) body = prefixed(prompt, '', 'say');
  }
  if (!body.length && !headTail) {
    const text = clean(raw).trim();
    if (text && text !== '{}') body = prefixed(text, '', 'code');
  }
  const bodyText = body.map(row => row.text).join('\n');
  return {
    head: headTail ? tool + '  ' + headTail : tool,
    body, file: file ? shortPath(file) : '',
    flow: flowOf(tool, bodyText), chars: bodyText.length + tool.length,
  };
}

/**
 * What a tool result SAYS. The server writes a result whose content is a list of blocks as that
 * list's JSON (one long row full of \n escapes); this gives back the blocks' own text. Anything
 * that is not such a list (plain text, or JSON that is simply data) is returned as it came.
 */
export function resultText(text) {
  const raw = String(text == null ? '' : text);
  const head = raw.trimStart();
  if (!head.startsWith('[') && !head.startsWith('{')) return raw;
  try {
    const parsed = JSON.parse(raw);
    const parts = [];
    for (const block of Array.isArray(parsed) ? parsed : [parsed]) {
      if (typeof block === 'string') parts.push(block);
      else if (block && typeof block === 'object' && typeof block.text === 'string') parts.push(block.text);
      else if (block && typeof block === 'object' && typeof block.content === 'string') parts.push(block.content);
    }
    return parts.length ? parts.join('\n') : raw;
  } catch (_) {
    // clipped by the server in mid-list: the first block's text, as far as it arrived
    const first = /^\[\s*\{\s*"type":\s*"text"/.test(head) ? jsonField(raw, 'text') : null;
    return first == null ? raw : first;
  }
}

/**
 * A tool result as the sheets draw it. Hook point: if your backend wraps tool output in transport
 * lines of its own, strip them here. The reader always shows the record whole.
 */
export function stripPlumbing(text) {
  return String(text == null ? '' : text);
}

/** Prose wrapped at word breaks; a word longer than the sheet is cut. */
export function wrap(text, cols = COLS) {
  const out = [];
  for (const paragraph of clean(text).split('\n')) {
    let row = '';
    for (const word of paragraph.split(' ')) {
      let rest = word;
      while (rest.length > cols) {
        if (row) { out.push(row); row = ''; }
        out.push(rest.slice(0, cols)); rest = rest.slice(cols);
      }
      if (!row) row = rest;
      else if (row.length + 1 + rest.length <= cols) row += ' ' + rest;
      else { out.push(row); row = rest; }
    }
    out.push(row);
  }
  return out;
}

/**
 * A code row wrapped to the sheet at word boundaries: nothing is cut.
 * The first line keeps the row's own indent; each continuation line hangs under it,
 * two columns deeper, behind a ↪ so a wrapped line never reads as a new one. A token
 * longer than the room left breaks after punctuation if it can, else where it must.
 */
export function wrapCode(text, cols = COLS) {
  let row = String(text);
  if (row.length <= cols) return [row];
  // an indent deeper than half the sheet would leave no room for the words: it is drawn as half the sheet
  const deep = /^\s*/.exec(row)[0].length;
  if (deep > Math.floor(cols / 2)) row = ' '.repeat(Math.floor(cols / 2)) + row.slice(deep);
  if (row.length <= cols) return [row];
  const indent = Math.min((/^[+\-◀▶ ]*\s*/.exec(row) || [''])[0].length, Math.floor(cols / 2));
  const hang = ' '.repeat(Math.min(indent + 2, Math.floor(cols / 2))) + '↪ ';
  const out = [];
  let rest = row;
  let lead = '';
  while (lead.length + rest.length > cols) {
    const room = cols - lead.length;
    let cut = rest.lastIndexOf(' ', room);
    if (cut <= Math.floor(room / 3)) {
      // no space worth breaking at: break after the last punctuation mark that fits
      cut = -1;
      for (let i = Math.min(room, rest.length) - 1; i > Math.floor(room / 3); i -= 1) {
        if (',;:)]}>/\\.=&|'.includes(rest[i])) { cut = i + 1; break; }
      }
      if (cut < 0) cut = room;
    }
    // never between the two halves of one character (an emoji is two UTF-16 units)
    const before = rest.charCodeAt(cut - 1);
    if (cut > 1 && before >= 0xd800 && before <= 0xdbff) cut -= 1;
    out.push(lead + rest.slice(0, cut).replace(/\s+$/, ''));
    rest = rest.slice(cut).replace(/^\s+/, '');
    lead = hang;
  }
  if (rest) out.push(lead + rest);
  return out;
}

/** Rows of one tone, each wrapped to the sheet. */
function wrapped(rows, cols) {
  const out = [];
  for (const row of rows) for (const text of wrapCode(row.text, cols)) out.push({ text, tone: row.tone });
  return out;
}

/**
 * A record's rows cut to what a board shows. -> the rows kept, ending in a note that says how many
 * more there are. The rows that were cut are pushed onto `hidden` (when given): the page does not
 * throw them away, it lets them fall as rain.
 */
function capped(rows, cap, tone, hidden) {
  const kept = rows.filter((row, index) => row.text.trim() || (index > 0 && index < rows.length - 1));
  if (kept.length <= cap) return kept;
  const head = kept.slice(0, Math.max(1, cap - 1));
  if (hidden) for (const row of kept.slice(head.length)) hidden.push(row);
  head.push({ text: '⋯ ' + (kept.length - head.length) + ' more lines · falling as rain', tone: tone || 'note' });
  return head;
}

const CIPHER_KANA = 'ｦｧｨｩｪｫｬｭｮｯｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ';
const CIPHER_PLAIN = 'ΞΣΨΩλφπЖЯДФЩ§¶±×÷¤01';

/**
 * Glyphs for a record the privacy screen withheld. They come from the random
 * source alone: no argument carries record text, so none can leak.
 */
export function cipherRow(random = Math.random, kana = true) {
  const set = kana ? CIPHER_KANA : CIPHER_PLAIN;
  const n = 18 + Math.floor(random() * 30);
  let out = '';
  for (let i = 0; i < n; i += 1) out += set[Math.floor(random() * set.length) % set.length];
  return out;
}

/**
 * One recorded line as the rows that fall. -> [{ text, tone }]
 * tone: say | call | code | add | del | res | err | note | cipher
 * options.hidden: an array that receives the rows a board has no room for (they become rain).
 */
export function toRows(line, options = {}) {
  const cols = options.cols || COLS;
  const hidden = options.hidden || null;
  const caps = options.caps === 'none' ? ROW_CAPS.none : options.busy ? ROW_CAPS.busy : ROW_CAPS.calm;
  const kind = line && line.kind;
  const text = line && typeof line.text === 'string' ? line.text : '';
  const clippedNote = line && line.clipped ? wrap(CLIPPED_NOTE, cols).map(row => ({ text: row, tone: 'note' })) : [];
  if (kind === 'notice') {
    if (text === WITHHELD) {
      return [{ text: cipherRow(options.random, options.kana !== false), tone: 'cipher' }];
    }
    return capped(wrap(text, cols).map(row => ({ text: row, tone: 'note' })), caps.note, 'note', hidden);
  }
  if (kind === 'tool_call') {
    const call = describeCall(line);
    const rows = wrapped([{ text: '▶ ' + call.head, tone: 'call' }], cols).slice(0, 3);
    const body = capped(wrapped(call.body, cols), Math.max(1, caps.call - rows.length), 'note', hidden);
    return rows.concat(body, call.body.length ? clippedNote : []);
  }
  if (kind === 'tool_result') {
    const tone = line.status === 'error' ? 'err' : 'res';
    const lines = clean(stripPlumbing(resultText(text))).split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    while (lines.length && !lines[0].trim()) lines.shift();
    const body = wrapped(lines.map(row => ({ text: '◀ ' + row, tone })), cols);
    return capped(body, caps.res, 'note', hidden);
  }
  // turn, result and anything a later transport adds: the agent speaking
  const rows = capped(wrap(text, cols).map(row => ({ text: row, tone: 'say' })), caps.say, 'note', hidden);
  return rows.concat(rows.length ? clippedNote : []);
}

/** Characters a line moved, and which way: 'in' is the world answering, 'out' is the agent writing. */
export function flowChars(line) {
  const n = line && typeof line.text === 'string' ? line.text.length : 0;
  if (!line || line.kind === 'notice') return { dir: null, chars: 0 };
  return { dir: line.kind === 'tool_result' ? 'in' : 'out', chars: n };
}

// Only a runner's own outcome words and numbers may be captured: the label is drawn outside the purge,
// so it must never be free text.
const PYTEST = /^[= ]*((?:\d+ (?:passed|failed|errors?|skipped|warnings?|xfailed|xpassed|deselected|rerun)(?:, )?)+) in \d+(?:\.\d+)?s(?: \([^)]*\))?[ =]*$/;
const LANE = /\btests=(\d+),failed=(\d+),skipped=\d+,passed=(\d+)\b/;          // a compact one-line verdict
const JUNIT = /^tests=(\d+) failures=(\d+) errors=(\d+) skipped=\d+$/;          // a JUnit XML summary line
const RUNNER = /\b(?:pytest|py\.test|node --test|npm (?:run )?test|run_tests|cargo test|go test)\b/;

/** Is this tool call a test run, or the reading of one's result? (The call's own words: a command, a script.) */
export function isTestRun(callText) {
  return RUNNER.test(String(callText || ''));
}

/** How many of a result's last lines may hold the summary: a run ends with it. */
export const SUMMARY_TAIL = 6;

/**
 * A test run's own summary. -> null or { type: 'test_pass' | 'test_fail', label }.
 *
 * Three things must hold, or it is nobody's news: the line is a tool RESULT; the caller says the
 * call it answers was a test run (isTestRun of that call: a result that merely QUOTES a summary,
 * a log somebody read, is not a run ending); and the summary stands in the result's last lines.
 * A result the server clipped is not read at all: its end, where the summary would be, is gone.
 */
export function classify(line, fromTestRun) {
  // only a tool's own result: an agent's closing words (kind "result") may quote a summary, and quoting is not running
  if (!fromTestRun || !line || line.kind !== 'tool_result') return null;
  if (typeof line.text !== 'string' || line.clipped) return null;
  const tail = clean(resultText(line.text)).split('\n').map(row => row.trim()).filter(Boolean).slice(-SUMMARY_TAIL);
  let passed = null, failed = null, label = '';
  const tap = {};
  for (const row of tail) {
    const py = PYTEST.exec(row);
    if (py) {
      const counts = {};
      for (const part of py[1].split(', ')) {
        const m = /^(\d+) ([a-z]+)$/.exec(part.trim());
        if (m) counts[m[2]] = Number(m[1]);
      }
      passed = counts.passed || 0;
      failed = (counts.failed || 0) + (counts.error || 0) + (counts.errors || 0);
      label = py[1].trim();
      continue;
    }
    const lane = LANE.exec(row);
    if (lane) { failed = Number(lane[2]); passed = Number(lane[3]); label = failed + ' failed, ' + passed + ' passed'; continue; }
    const junit = JUNIT.exec(row);
    if (junit) {
      failed = Number(junit[2]) + Number(junit[3]);
      passed = Number(junit[1]) - failed;
      label = failed + ' failed, ' + passed + ' passed';
      continue;
    }
    const mark = /^(?:#|ℹ) (pass|fail) (\d+)$/.exec(row);         // node's TAP and spec reporters
    if (mark) tap[mark[1]] = Number(mark[2]);
  }
  if (passed === null && 'pass' in tap && 'fail' in tap) {
    passed = tap.pass; failed = tap.fail; label = failed + ' failed, ' + passed + ' passed';
  }
  if (passed === null) return null;
  if (failed > 0) return { type: 'test_fail', label };
  if (passed > 0) return { type: 'test_pass', label: label.replace(/^0 failed, /, '') };
  return null;
}

/**
 * A room post addressed to the owner: it opens with "[someone -> owner]". Prose that merely mentions
 * the owner somewhere later in the line is not a call.
 */
export function asksOwner(text) {
  return /^\s*\[[^\]\n]{1,60}->\s*owner\]/i.test(clean(text));
}

const NATIVE_KEY = /^native:([1-9]\d*):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
// a live terminal seat with no job in the record: a row made from the seat alone
// (GET /api/deck/tree id "seat/<label>": no colon, so no job-id reader ever takes it for a job).
// It is a mind on the list, and it has no output stream.
const SEAT_KEY = /^seat\/[a-z0-9_-]{1,40}$/;
export const TREE_MAX_DEPTH = 12;

/** The stream selector key the server reads for a tree node. -> string or null */
export function streamKey(node) {
  const native = NATIVE_KEY.exec(String((node && node.stream_key) || ''));
  if (native) return node.stream_key;
  if (SEAT_KEY.test(String((node && node.id) || ''))) return String(node.id);
  const job = /:(\d+)$/.exec(String((node && node.id) || ''));
  return job ? 'job:' + job[1] : null;
}

export function isFinished(node) {
  return Boolean(node) && (node.state === 'done' || node.state === 'failed');
}

/**
 * The family tree flattened in reading order, each agent once. -> [{ key, id,
 * name, engine, model, state, task, depth, parent, finished, native }]
 */
export function flattenTree(roots, nativeNodes = []) {
  const byParent = new Map();
  for (const node of Array.isArray(nativeNodes) ? nativeNodes : []) {
    if (!node || !NATIVE_KEY.test(String(node.stream_key || ''))) continue;
    const list = byParent.get(node.parent_id) || [];
    list.push(node); byParent.set(node.parent_id, list);
  }
  const out = [];
  const seen = new Set();
  const visit = (node, depth, parent) => {
    if (!node || typeof node !== 'object' || !node.id || seen.has(node.id) || depth > TREE_MAX_DEPTH) return;
    seen.add(node.id);
    const key = streamKey(node);
    if (key) {
      const native = NATIVE_KEY.exec(key);
      out.push({
        key, id: String(node.id), name: maskText(clean(node.name)) || key, engine: clean(node.engine) || 'agent',
        model: typeof node.model === 'string' ? clean(node.model) : '',
        state: typeof node.state === 'string' ? clean(node.state) : '',
        task: typeof node.task === 'string' ? maskText(clean(node.task)) : '',
        role: typeof node.role === 'string' ? clean(node.role) : '',
        last: typeof node.last === 'string' ? maskText(clean(node.last)) : '',
        run: Number.isSafeInteger(node.run_id) ? node.run_id : null,
        depth, parent, finished: isFinished(node), seat: SEAT_KEY.test(key),
        native: native ? { root: Number(native[1]), thread: native[2] } : null,
      });
    }
    const children = (Array.isArray(node.children) ? node.children : []).concat(byParent.get(node.id) || []);
    for (const child of children) visit(child, depth + 1, key);
  };
  for (const root of Array.isArray(roots) ? roots : []) visit(root, 0, null);
  return out;
}

// ── where an agent stands ────────────────────────────────────────────────────
export const SLOT_DX = 104;             // between sheets in a row
export const SLOT_DZ = 150;             // between rows, into the depth
export const SLOT_DY = 26;              // each deeper row stands a little higher
const SLOT_COLUMNS = [0, -1, 1, -2, 2];

/** The fixed place of slot n: rows of five receding into the depth, staggered. */
export function slotPlace(n) {
  const row = Math.floor(n / SLOT_COLUMNS.length);
  const column = SLOT_COLUMNS[n % SLOT_COLUMNS.length];
  return {
    x: column * SLOT_DX + (row % 2 ? SLOT_DX / 2 : 0),
    y: row * SLOT_DY,
    z: -row * SLOT_DZ,
  };
}

/**
 * Slots that never move under an agent: a new agent takes the lowest free
 * slot, a departed one frees its own. Sheets must not jump when the tree
 * changes, or nobody can keep reading. -> Map key -> slot number
 */
export function assignSlots(previous, keys) {
  const next = new Map();
  const used = new Set();
  for (const key of keys) {
    if (previous && previous.has(key)) { next.set(key, previous.get(key)); used.add(previous.get(key)); }
  }
  let free = 0;
  for (const key of keys) {
    if (next.has(key)) continue;
    while (used.has(free)) free += 1;
    next.set(key, free); used.add(free);
  }
  return next;
}

// ── the engine below: where a touched file lives on the ground ───────────────
function hash32(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** The district of a path: its first two folders. */
export function districtOf(path) {
  const parts = shortPath(path).split('/').filter(Boolean);
  if (parts.length <= 1) return '.';
  return parts.slice(0, Math.min(2, parts.length - 1)).join('/');
}

/**
 * Where a file stands on the ground. Districts line up along x in the order
 * they were first touched (the caller keeps that order); inside one, a file's
 * place is a hash of its path, so the same file is always the same spot.
 */
export function filePlace(path, districtIndex) {
  const short = shortPath(path);
  const h = hash32(short);
  const side = districtIndex % 2 ? -1 : 1;
  const lane = Math.ceil(districtIndex / 2) * side;
  return {
    x: lane * 120 + ((h & 0xff) / 255 - 0.5) * 90,
    z: -40 - ((h >>> 8) & 0x3ff) / 1023 * 520,
  };
}

// ── colour ───────────────────────────────────────────────────────────────────
// The rain has ONE ink per palette, and almost every glyph is coloured RELATIVE to it (a hue
// offset for its engine, a saturation share, a lightness). The glyph shader resolves that against
// the ink it is handed, so changing the palette recolours everything already falling, at once.
// A few colours are ABSOLUTE in every palette because they mean something: added and removed
// lines, errors, and the five events.

/** The events' colours: the same in every palette, and never a palette's ink. */
export const EVENT_COLOURS = Object.freeze({
  pass: '#2dffb3', fail: '#ff4638', land: '#ffd060', owner: '#ff5fd2', ask: '#a98bff',
});

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || '').trim());
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : null;
}

/** [r, g, b] in 0..1 -> [hue in turns, saturation, lightness] */
export function rgbToHsl(rgb) {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-9) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h < 0 ? h + 1 : h, Math.min(1, s), l];
}

/** The same arithmetic as the glyph shader's hsl2rgb, so a label and its rain agree. */
export function hslToRgb(h, s, l) {
  const k = n => {
    const x = (((h * 6 + n) % 6) + 6) % 6;
    return Math.min(1, Math.max(0, Math.abs(x - 3) - 1));
  };
  const c = 1 - Math.abs(2 * l - 1);
  return [l + s * (k(0) - 0.5) * c, l + s * (k(4) - 0.5) * c, l + s * (k(2) - 0.5) * c];
}

export const toHex = rgb => '#' + rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
const cssHsl = (h, s, l, a) => 'hsla(' + Math.round(h * 360) + ', ' + Math.round(s * 100) + '%, ' + Math.round(l * 100) + '%, ' + a + ')';

/** The sky and the slab behind every sheet are black in EVERY palette. */
export const BLACK = '#000000';

/**
 * The built-in palettes. Fleet is the default: a cool blue ink (#8dc9e4) with pale text and a
 * gold accent. The Matrix ink leans
 * toward yellow-green on purpose: the "tests passed" green must not be the colour of the rain.
 */
export const PRESETS = Object.freeze({
  fleet: Object.freeze({ label: 'Fleet', ink: '#8dc9e4', hot: '#eaf0f7', space: BLACK, plate: BLACK,
    grid: ['#22344a', '#101a28'], text: '#eaf0f7', dim: '#a1b1c6', faint: '#718399', accent: '#e7cf96',
    line: 'rgba(112, 149, 186, 0.34)', panel: 'rgba(7, 14, 27, 0.82)' }),
  matrix: Object.freeze({ label: 'Matrix', ink: '#4cff3d', hot: '#eafff0', space: BLACK, plate: BLACK,
    grid: ['#0d5a2a', '#06301a'], text: '#9dffb9', dim: '#4f9a68', faint: '#2a5a3b', accent: '#eafff0',
    line: 'rgba(60, 255, 130, 0.22)', panel: 'rgba(0, 9, 4, 0.72)' }),
  ivory: Object.freeze({ label: 'Ivory', ink: '#d8d2c4', hot: '#ffffff', space: BLACK, plate: BLACK,
    grid: ['#454545', '#1c1c1c'], text: '#ece8dd', dim: '#a39e92', faint: '#6b675f', accent: '#ffffff',
    line: 'rgba(220, 214, 200, 0.24)', panel: 'rgba(10, 10, 10, 0.78)' }),
});
export const DEFAULT_PRESET = 'fleet';
/**
 * How an agent's text is drawn. boards: horizontal sheets you can read as they sink (the default).
 * helix: each mind's lines wind down a spiral of memory, newest at the front.
 * rain: the same lines falling as vertical streams at many depths.
 */
export const VIEWS = Object.freeze(['boards', 'helix', 'rain', 'eyes', 'people', 'sky', 'wall', 'pulse', 'corridor', 'voice', 'falls', 'loom', 'radar',
  'city', 'sea', 'tree', 'score', 'glass', 'metro']);
/** The three views rain_main.js draws itself; every other view is a module of its own (rain_views.js). */
export const BUILT_IN_VIEWS = Object.freeze(['boards', 'helix', 'rain']);
/** The server's own display limit for one record (see API.md: text is cut at this many characters). */
export const SERVER_TEXT_LIMIT = 4096;
/** What a record cut at that limit says: the page was never sent the rest, and the reader has no more either. */
export const CLIPPED_NOTE = '⋯ the server sends only the first ' + SERVER_TEXT_LIMIT + ' characters of a record: the rest never reached this page';
/** Frames a second the page may draw (the Motion setting): 30 unless the owner asks for more or less. */
export const FRAME_RATES = Object.freeze([15, 30, 60]);
/** The glow settings, in the order the panel shows them, and how much of a glyph's own halo each shows. */
export const GLOW_LEVELS = Object.freeze(['off', 'soft', 'strong']);
export const GLOW_AMOUNT = Object.freeze({ off: 0, soft: 0.5, strong: 1.0 });
/** The darkest an ink may be: text has to stay legible on a near-black sky. */
export const MIN_INK_LIGHTNESS = 0.58;

/**
 * A palette the page can draw with. id is a preset name or 'custom'; customHex is the owner's
 * own pick (used only for 'custom'). An unknown id or an unreadable hex falls back to Fleet:
 * a stored setting must never leave the page without colours.
 */
export function makePalette(id, customHex) {
  let key = Object.prototype.hasOwnProperty.call(PRESETS, id) ? id : (id === 'custom' && hexToRgb(customHex) ? 'custom' : DEFAULT_PRESET);
  let spec = PRESETS[key];
  if (key === 'custom') {
    const [h, s] = rgbToHsl(hexToRgb(customHex));
    const sat = Math.min(1, s);
    spec = { label: 'Custom', ink: customHex, hot: toHex(hslToRgb(h, sat * 0.25, 0.95)),
      space: BLACK, plate: BLACK,
      grid: [toHex(hslToRgb(h, sat * 0.5, 0.26)), toHex(hslToRgb(h, sat * 0.5, 0.11))],
      text: toHex(hslToRgb(h, sat * 0.45, 0.84)), dim: toHex(hslToRgb(h, sat * 0.3, 0.6)),
      faint: toHex(hslToRgb(h, sat * 0.3, 0.38)), accent: toHex(hslToRgb(h, sat * 0.25, 0.95)),
      line: cssHsl(h, sat * 0.8, 0.6, 0.26), panel: cssHsl(h, sat * 0.6, 0.03, 0.8) };
  }
  const ink = rgbToHsl(hexToRgb(spec.ink));
  ink[2] = Math.max(MIN_INK_LIGHTNESS, Math.min(0.78, ink[2]));
  return {
    id: key, label: spec.label, ink, hot: hexToRgb(spec.hot), space: spec.space, plate: spec.plate, grid: spec.grid.slice(),
    css: { '--ink': spec.text, '--ink-dim': spec.dim, '--ink-faint': spec.faint, '--ink-hot': spec.hot,
      '--accent': spec.accent, '--line': spec.line, '--panel': spec.panel, '--space': spec.space,
      '--rain': toHex(hslToRgb(ink[0], ink[1], ink[2])) },
  };
}

/** What the page keeps between visits: a preset name and the owner's own colour. Anything else is the default. */
export function readSetting(text) {
  let stored = null;
  try { stored = JSON.parse(text); } catch (_) { stored = null; }
  const custom = stored && hexToRgb(stored.custom) ? toHex(hexToRgb(stored.custom)) : '#ff9d5c';
  const preset = stored && typeof stored.preset === 'string'
    && (Object.prototype.hasOwnProperty.call(PRESETS, stored.preset) || stored.preset === 'custom') ? stored.preset : DEFAULT_PRESET;
  const density = stored && [0.5, 1, 2].includes(stored.density) ? stored.density : 1;
  const glow = stored && GLOW_LEVELS.includes(stored.glow) ? stored.glow : 'soft';
  const view = stored && VIEWS.includes(stored.view) ? stored.view : 'boards';
  const fps = stored && FRAME_RATES.includes(stored.fps) ? stored.fps : 30;
  return { preset, custom, density, glow, view, fps };
}

/** Each engine leans a little off the ink, so minds can be told apart inside one palette. [hue offset in turns, lightness offset] */
const ENGINE_LEAN = {
  claude: [0, 0], codex: [0.06, 0.02], qwen: [-0.075, 0], agy: [0.03, 0.08], hermes: [-0.035, 0.03], minimax: [0.045, -0.02],
};
const HIGHLIGHT_GOLD = [1.00, 0.90, 0.56]; // a highlighted model rains pale gold, in every palette
const TONE_ABSOLUTE = { add: [0.62, 1.00, 0.66], del: [0.92, 0.44, 0.36], err: [1.00, 0.30, 0.24] };
/** tone -> [saturation share, lightness offset from the ink, gain] */
const TONE_RELATIVE = {
  say: [0.4, 0.2, 1.0], call: [1.0, 0.06, 1.0], code: [0.9, 0, 0.82], res: [0.7, -0.05, 0.46],
  note: [0.25, -0.08, 0.5], cipher: [1.0, -0.2, 0.5],
};
const TONE_GAIN = { add: 0.86, del: 0.6, err: 0.9 };
/** An instance colour whose first number is above this is RELATIVE to the ink (see rain_glyphs.js). */
export const RELATIVE_BASE = 10.5;

/** Agents whose model name matches this rain pale gold, so one model can stand out. Change it to suit your fleet. */
export const HIGHLIGHT_MODEL = /fable/i;
export const isHighlighted = agent => Boolean(agent) && HIGHLIGHT_MODEL.test(agent.model || '');

/**
 * A colour relative to the palette's ink, in the form the glyph shader reads: a hue offset (turns),
 * a share of the ink's saturation, and a lightness OFFSET from the ink (stored as 0.5 + offset).
 * All three are resolved on the GPU, so a palette change reaches every glyph already falling.
 */
export function relativeInk(hueOffset, saturationShare, lightnessOffset, gain) {
  return [RELATIVE_BASE + Math.max(-0.5, Math.min(0.5, hueOffset)), saturationShare,
    0.5 + Math.max(-0.45, Math.min(0.45, lightnessOffset)), gain];
}

/**
 * The colour of one row, as four numbers for the glyph field: either [r, g, b, gain] (absolute)
 * or relativeInk(...) (resolved against the palette's ink on the GPU).
 */
export function rowColour(agent, tone, palette) {
  if (TONE_ABSOLUTE[tone]) return [...TONE_ABSOLUTE[tone], TONE_GAIN[tone]];
  const [share, lift, gain] = TONE_RELATIVE[tone] || TONE_RELATIVE.code;
  if (isHighlighted(agent) && tone !== 'note' && tone !== 'cipher') {
    const white = tone === 'say' ? 0.5 : 0;
    return [HIGHLIGHT_GOLD[0] * (1 - white) + white, HIGHLIGHT_GOLD[1] * (1 - white) + white, HIGHLIGHT_GOLD[2] * (1 - white) + white, gain];
  }
  const lean = ENGINE_LEAN[agent && agent.engine] || ENGINE_LEAN.claude;
  return relativeInk(lean[0], share, lean[1] + lift, gain);
}

/** An agent's own colour as [r, g, b]: its label, its list row. */
export function agentRgb(agent, palette) {
  if (isHighlighted(agent)) return HIGHLIGHT_GOLD.slice();
  const lean = ENGINE_LEAN[agent && agent.engine] || ENGINE_LEAN.claude;
  const h = (((palette.ink[0] + lean[0]) % 1) + 1) % 1;
  return hslToRgb(h, palette.ink[1], Math.min(0.9, palette.ink[2] + lean[1] + 0.04));
}

/** The engine's lean, for rain that belongs to an agent but is no row (strands). */
export function agentInk(agent, palette, lightnessOffset, gain) {
  if (isHighlighted(agent)) return [...HIGHLIGHT_GOLD, gain];
  const lean = ENGINE_LEAN[agent && agent.engine] || ENGINE_LEAN.claude;
  return relativeInk(lean[0], 1, lean[1] + lightnessOffset, gain);
}

/** A bounded ring of an agent's recent real characters: what the background rain is made of. */
export function pushReservoir(reservoir, text, cap = 4096) {
  const add = clean(text).replace(/\s+/g, '');
  if (!add) return reservoir;
  const next = reservoir + add;
  return next.length > cap ? next.slice(next.length - cap) : next;
}

// ── a second layer: addresses and login targets ─────────────────────────────
// The SERVER should mask these before the text leaves it; the page applies the same rules again, so
// that an address is not drawn even from a server that has not been taught yet.
export const MASK_ADDRESS = '[address]';
export const MASK_TARGET = '[user-at-host]';
// Text inside a JSON string (every tool call) writes a line end, a tab, a bell as a backslash and a letter, or as
// \uXXXX. An address or a login may stand right after such an escape; it never starts ON the escape.
const AFTER_ESCAPE = String.raw`(?:(?<=\\[bfnrt])|(?<=\\u[0-9A-Fa-f]{4}))`;
const NOT_ON_ESCAPE = String.raw`(?!(?<=\\)(?:[bfnrt]|u[0-9A-Fa-f]{4}))`;
const SPACE = String.raw` \t\n\r\f\v`;              // white space, spelled out: the same six characters on the server and on the page
const START6 = '(?:(?<![0-9A-Za-z_:.])|(?<=[A-Za-z0-9_]:)|' + AFTER_ESCAPE + ')';
const V6 = new RegExp(START6 + '(?:[0-9A-Fa-f]{1,4})?(?::[0-9A-Fa-f]{0,4}){2,8}(?:\\.[0-9]{1,3}){0,3}(?![0-9A-Za-z_])', 'g');
const V6_TAIL = /(?:\.[0-9]{1,3}){1,3}$/;
// name[1::2], name[::2], name[10::]: a slice. Decimal numbers of three digits at most around ONE "::",
// closed by its bracket, and that bracket not followed by a port.
const SLICE = /^[0-9]{0,3}::[0-9]{0,3}$/;
const V4 = /(?<![0-9])(?<![0-9]\.)(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?![0-9]|\.[0-9])/g;
// A host in brackets is short and holds no second bracket or at-sign (without that bound a value made of
// "a@[" repeated is scanned again from every one of them); it may begin with an address already masked.
const BRACKETS = String.raw`\[(?:\[address\])?[^\]` + SPACE + String.raw`"'<>\[@]{0,64}\]`;
const HOST = '(?:' + BRACKETS + '|[A-Za-z0-9][A-Za-z0-9._-]*)';
// The login of a URL is masked whatever its host is; its user part may hold an apostrophe, its host may begin with a percent escape.
const URL_USERINFO = '[^' + SPACE + '/@"<>]*';
const URL_LOGIN = new RegExp('(?<=://)' + URL_USERINFO + '@(?:' + BRACKETS + '|[A-Za-z0-9%][A-Za-z0-9._%-]*)', 'g');
// A login starts where no word runs into it, or right after a JSON escape (never ON one, so the JSON stays JSON).
const START_LOGIN = '(?:(?<![0-9A-Za-z_.+@-])' + NOT_ON_ESCAPE + '|' + AFTER_ESCAPE + ')';
const LOGIN_USER_START = START_LOGIN + '[A-Za-z0-9_]';
// A bare @ immediately after an escape could be a login whose name is one letter after a backslash
// (domain\r@host): the @ and the host are masked, the escape stays whole.
const TARGET = new RegExp('(?:' + LOGIN_USER_START + '[A-Za-z0-9._+-]*|' + AFTER_ESCAPE + ')@' + HOST, 'g');
// What a clip may leave at the very end of a text: a URL's login cut before, at or after its @; a bare
// login cut in its host. Each is found from the end, once, however long the text is.
const PARTIAL_HOST = String.raw`[0-9A-Za-z.:\[\]_%-]*`;
const CUT_HOST = new RegExp('^' + PARTIAL_HOST + '$');
const CUT_URL = new RegExp('^' + URL_USERINFO + '(?:@' + PARTIAL_HOST + ')?$');
const CUT_USER_CHAR = /[A-Za-z0-9._+:-]/;
const CUT_USER_START = new RegExp(LOGIN_USER_START + '|' + AFTER_ESCAPE + '(?=@)', 'g');
const CUT_ADDRESS_LOOK = 256;             // only the fixed-width address rules read this much of the end
const JSON_CONTEXT_LIMIT = 64 * 1024;     // characters: the most a text may hold for its JSON to be read as context
const CUT_V4 = /(?<![0-9])(?<![0-9]\.)(?:[0-9]{1,3}\.){1,3}[0-9]{0,3}$/;
const CUT_V6 = new RegExp(START6 + '(?:[0-9A-Fa-f]{0,4}:){1,7}[0-9A-Fa-f]{0,4}$');
// colour codes and characters that take no room: gone before the mask looks, or a coloured address passes it
// (a tool call's text is JSON: there the escape character is written out as six characters)
// Colour codes go wherever they stand; of the JSON form only a plain, whole colour code is taken, so that no
// quote or comma of the JSON can be swallowed. A character that takes no room goes only where it stands BETWEEN
// two characters an address or a login is made of: the record is otherwise left as it was.
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-Z\\-_]?|\\u001[bB]\[[0-9;?]*[A-Za-z]/g;
const NO_ROOM = /(?<=[0-9A-Za-z:.@_%+[\]-])[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u{ad}\u{34f}\u{61c}\u{115f}\u{1160}\u{180b}-\u{180e}\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2060}-\u{206f}\u{3164}\u{fe00}-\u{fe0f}\u{feff}\u{ffa0}]+(?=[0-9A-Za-z:.@_%+[\]-])/gu;

const octets = (text, strict) => {
  const parts = text.split('.');
  const one = strict ? /^(?:0|[1-9][0-9]{0,2})$/ : /^[0-9]{1,3}$/;
  return parts.length === 4 && parts.every(p => one.test(p) && Number(p) <= 255) ? parts.map(Number) : null;
};

/** The sixteen-bit groups of an IPv6 address (eight, or fewer around one "::", with or without an IPv4 tail), or null. */
export function ipv6Groups(text) {
  let rest = String(text);
  if (rest.includes('.')) {
    const cut = rest.lastIndexOf(':');
    const tail = cut < 0 ? null : octets(rest.slice(cut + 1), true);
    if (!tail) return null;
    rest = rest.slice(0, cut + 1) + ((tail[0] << 8) | tail[1]).toString(16) + ':' + ((tail[2] << 8) | tail[3]).toString(16);
  }
  const halves = rest.split('::');
  if (halves.length > 2) return null;
  const groups = part => (part === '' ? [] : part.split(':'));
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  if (!head.concat(tail).every(group => /^[0-9A-Fa-f]{1,4}$/.test(group))) return null;
  if (halves.length === 1) return head.length === 8 ? head.map(group => parseInt(group, 16)) : null;
  if (head.length + tail.length > 7) return null;
  const middle = new Array(8 - head.length - tail.length).fill(0);
  return head.map(group => parseInt(group, 16)).concat(middle, tail.map(group => parseInt(group, 16)));
}
export const isIPv6 = text => ipv6Groups(text) !== null;

function maskV6(found, at, whole) {
  // The candidate may hold more than the address: the colon of a label before it, a colon after it, or
  // dotted numbers after it that are no IPv4 tail. Each way of trimming it is tried; the first that is
  // an address is the address.
  const tail = V6_TAIL.exec(found);
  const ways = [[0, found.length]];
  if (found.endsWith(':') && !found.endsWith('::')) ways.push([0, found.length - 1]);
  if (tail) ways.push([0, tail.index]);
  if (found.startsWith(':') && !found.startsWith('::')) for (const [, end] of ways.slice()) ways.push([1, end]);
  for (const [start, end] of ways) {
    const body = found.slice(start, end);
    const groups = ipv6Groups(body);
    if (!groups) continue;
    if (groups.slice(0, 7).every(group => group === 0) && groups[7] <= 1) return found;       // "::" and "::1" name no machine
    const from = at + start;
    const after = at + end;
    if (from >= 2 && whole[from - 1] === '[' && /[0-9A-Za-z_)\]]/.test(whole[from - 2]) && SLICE.test(body)
      && whole[after] === ']' && !/^\]:[0-9]/.test(whole.slice(after, after + 3))) return found;           // name[1::2]: a slice
    return found.slice(0, start) + MASK_ADDRESS + found.slice(end);
  }
  return found;
}

const hostOf = found => {
  const host = found.slice(found.lastIndexOf('@') + 1);
  const kept = host.startsWith('[') ? host : host.replace(/[.-]+$/, '');
  return [host, kept];
};
const isAddress = host => {
  // [fe80::2%eth0], [[address]%eth0]: the zone is no part of it
  const bare = host.replace(/^[[\]]+|[[\]]+$/g, '').split('%')[0].replace(/^[[\]]+|[[\]]+$/g, '');
  return bare === 'address' || octets(bare, true) !== null || isIPv6(bare);
};

/** user@host: masked when the host holds a letter or is an address (even one that names no machine). */
function maskLogin(found) {
  const [host, kept] = hostOf(found);
  if (isAddress(kept) || /[A-Za-z]/.test(kept.replace(/[[\]]/g, ''))) return MASK_TARGET + host.slice(kept.length);
  return found;                                            // pkg@1.2.3: a version, no host
}

const isCompleteJson = (text) => { try { JSON.parse(text); return true; } catch (error) { return false; } };

/**
 * Is this text the START of a JSON document that was cut short? (The door clips a long tool call, so on
 * the page most long JSON is cut, usually inside a string.) The text is scanned once for where the cut
 * falls (inside a string, inside an escape, which brackets are open); it is then closed in the few ways
 * a cut can be closed and handed to the real parser. Anything that does not parse is not JSON.
 */
export function isJsonPrefix(text) {
  const open = [];
  let inString = false;
  let end = text.length;                  // where a cut inside an escape began, if it did
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (c === '\\') {
        const need = text[i + 1] === 'u' ? 6 : 2;
        if (i + need > text.length) { end = i; break; }
        i += need - 1;
      } else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') { if (open.pop() !== c) return false; }
  }
  const body = text.slice(0, end);
  const close = open.reverse().join('');
  const ways = inString ? ['"' + close, '":null' + close] : [close, 'null' + close, '"":null' + close];
  return ways.some(way => isCompleteJson(body + way));
}

/**
 * A bare @ that stands right after the n or t of a JSON line end or tab, in a text that IS complete
 * JSON, is the first character of a line of code (a decorator, a CSS at-rule), not a login: an odd run
 * of backslashes ends in the escape, an even run is literal backslashes (domain\n@host, a login).
 */
function bareAtAfterLayout(text, at) {
  if (text[at] !== '@') return false;
  const two = text.slice(Math.max(0, at - 2), at);
  if (two !== '\\n' && two !== '\\t') return false;
  let start = at - 2;
  while (start > 0 && text[start - 1] === '\\') start -= 1;
  return (at - 1 - start) % 2 === 1;
}

/**
 * Every login in the text, masked. isJson: asks, once, whether the text as it arrived is JSON (see maskText).
 */
function maskLogins(text, isJson) {
  return text.replace(TARGET, (found, at, whole) => (bareAtAfterLayout(whole, at) && isJson() ? found : maskLogin(found)));
}

/** scheme://user:password@host: the login is masked whatever the host is. */
function maskUrlLogin(found) {
  const [host, kept] = hostOf(found);
  return MASK_TARGET + host.slice(kept.length);
}

/** A text that was cut short: the login its end may hold, masked from where that login starts. */
function maskCutLogin(text, isJson) {
  // an authority cannot cross another "://": neither a login nor a host holds a slash
  const scheme = text.lastIndexOf('://');
  if (scheme !== -1) {
    const start = scheme + 3;
    if (start < text.length && CUT_URL.test(text.slice(start))) return text.slice(0, start) + MASK_TARGET;
  }
  // a bare login has one last @: its host so far, then back over its name to where a login may start
  const at = text.lastIndexOf('@');
  if (at === -1 || !CUT_HOST.test(text.slice(at + 1))) return text;
  let start = at;
  while (start && CUT_USER_CHAR.test(text[start - 1])) start -= 1;
  CUT_USER_START.lastIndex = start;
  const user = CUT_USER_START.exec(text);
  if (!user || user.index + user[0].length > at + 1) return text;
  if (user.index === at && bareAtAfterLayout(text, at) && isJson()) return text;      // the cut fell in a line of code that starts with @
  return text.slice(0, user.index) + MASK_TARGET;
}

/** The text with every address and login target replaced. clipped: the server cut the text short. */
export function maskText(text, clipped = false) {
  if (typeof text !== 'string' || !text) return text;
  let out = text.replace(ESCAPES, '').replace(NO_ROOM, '');
  // the JSON around a bare @ is read only from the text as it arrived: once anything was taken out of
  // it, or it is very long, the @ is masked as before
  // A text the door clipped is read as the START of a JSON document, not as a whole one. (The server masks
  // a whole value BEFORE it clips, so there a clipped text is simply masked; the page only ever sees the
  // clipped one, and without this every Edit over 4 KiB would lose its decorators.)
  const jsonSource = text.length <= JSON_CONTEXT_LIMIT && out === text ? text : null;
  let json = null;
  const isJson = () => {
    if (json === null) json = jsonSource !== null && (clipped ? isJsonPrefix(jsonSource) : isCompleteJson(jsonSource));
    return json;
  };
  if (out.includes('@')) out = out.replace(URL_LOGIN, maskUrlLogin);          // first: its host may be one the address rules leave alone
  if (out.includes(':')) out = out.replace(V6, maskV6);
  if (out.includes('.')) {
    out = out.replace(V4, found => {
      const parts = octets(found, false);
      if (!parts || parts[0] === 127 || !parts.some(Boolean)) return found;      // loopback, 0.0.0.0: no machine
      return MASK_ADDRESS;
    });
  }
  if (out.includes('@')) out = maskLogins(out, isJson);
  if (clipped) {
    out = maskCutLogin(out, isJson);
    const head = out.length > CUT_ADDRESS_LOOK ? out.slice(0, out.length - CUT_ADDRESS_LOOK) : '';
    let tail = out.slice(head.length);
    for (const pattern of [CUT_V4, CUT_V6]) {
      const found = pattern.exec(tail);
      if (!found || !found[0]) continue;
      if (pattern === CUT_V6 && !/[0-9]/.test(found[0])) continue;              // "the feed:" ends in a word and a colon
      tail = tail.slice(0, found.index) + MASK_ADDRESS;
    }
    out = head + tail;
  }
  return out;
}

/** A copy of an output line with its words masked (text, file, tool, status: never an identifier). */
export function maskLine(line) {
  if (!line || typeof line !== 'object') return line;
  const out = { ...line };
  for (const key of ['text', 'file', 'tool', 'status']) {
    if (typeof out[key] === 'string') out[key] = maskText(out[key], key === 'text' && line.clipped === true);
  }
  return out;
}

// ── AGY writes in pieces ─────────────────────────────────────────────────────
// AGY records an answer as hundreds of tiny pieces, cut in the middle of words (often 12 to 24
// characters each), and Qwen sends each delta of its model's stream, often
// a single token. A piece is not a line: the page gathers a mind's pieces and hands on whole lines, at
// a line end, or between words once a line grows long, or when the mind goes quiet.
export const PIECE_HOLD = 400;            // characters gathered without a line end before a cut between words
export const PIECE_MOST = 4096;           // and never more than this, whatever it is made of
export const PIECE_QUIET_S = 2.5;         // a mind this long without a new piece: what is gathered is shown

/**
 * Is this line a PIECE of what an agent is writing, not a whole record? Two engines write in pieces:
 * AGY sends its answer as "turn" lines of 7 to 60 characters, and Qwen sends
 * every delta of its model's stream as a line of kind "stream" (the server's own word for a fragment,
 * whatever engine sends it). Claude and Codex send whole messages; Hermes one whole log line a line.
 */
export const isPiece = (agent, line) => Boolean(line) && typeof line.text === 'string'
  && (line.kind === 'stream' || (line.kind === 'turn' && Boolean(agent) && agent.engine === 'agy'));

const gathered = (open, text) => ({ ...open.last, kind: 'turn', text, clipped: false });

/**
 * Take one line of an agent. piece: the line is a piece (isPiece). open: what is gathered so far (or null).
 * Returns { open, out }: what is still gathered, and the whole lines that can be shown now. A line that
 * is no piece ends what was being gathered, and passes as it is.
 */
export function gather(open, line, now, piece) {
  const out = [];
  if (piece !== true || !line || typeof line.text !== 'string') {
    if (open && open.text.trim()) out.push(gathered(open, open.text));
    if (line) out.push(line);
    return { open: null, out };
  }
  const state = open || { text: '', last: line, at: now };
  state.text += line.text; state.last = line; state.at = now;
  if (line.clipped === true) {
    // the server cut this piece short: what is gathered ends here, and is shown as a clipped line
    const whole = state.text;
    state.text = '';
    if (whole.trim()) out.push({ ...gathered(state, whole), clipped: true });
    return { open: state, out };
  }
  let cut = state.text.lastIndexOf('\n') + 1;
  if (!cut && state.text.length > PIECE_HOLD) {
    const space = /\s\S*$/.exec(state.text);
    cut = space ? space.index + 1 : (state.text.length > PIECE_MOST ? state.text.length : 0);
  }
  if (cut) {
    const whole = state.text.slice(0, cut);
    state.text = state.text.slice(cut);
    if (whole.trim()) out.push(gathered(state, whole));
  }
  return { open: state, out };
}

/** The line still gathered, when its mind has gone quiet (or null: nothing is waiting, or not yet). */
export function settle(open, now, force = false) {
  if (!open || !open.text.trim()) return null;
  if (!force && now - open.at < PIECE_QUIET_S) return null;
  return gathered(open, open.text);
}

// ── a label never stands over a nearer board ─────────────────────────────────
// A mind's label is a DOM element standing on the top-left corner of its sheet. The plates hide the
// rain behind a nearer sheet; a label is hidden by hand. It is hidden when its whole BOX, not only its
// corner, touches a nearer sheet or the label that stands on that sheet. (A far mind whose sheet begins
// a few pixels left of a near one used to lay its small label across the near one's text.)
export const LABEL_MAX = 560;             // the label's greatest width in CSS pixels (rain.css)
export const LABEL_HIGH = 26;             // and its height
export const LABEL_GAP = 6;               // between the label and its sheet
export const labelScale = rect => Math.min(1.25, Math.max(0.42, rect[5] / 13));
/** About how wide a label is before it is measured: its name in the large face, the rest in the small one. */
export const labelWide = (name, meta) => Math.min(LABEL_MAX, 26 + String(name || '').length * 9.7 + String(meta || '').length * 7.3);
/** rect: a sheet on screen as [left, top, right, bottom, depth, scale]. -> its label's [left, top, right, bottom]. */
export function labelBox(rect, wide) {
  const scale = labelScale(rect);
  const bottom = rect[1] - LABEL_GAP;
  return [rect[0], bottom - LABEL_HIGH * scale, rect[0] + wide * scale, bottom];
}
/**
 * Does the label of the sheet rect touch a NEARER sheet, or the label that stands on it?
 * others: [[rect, wide], ...] for the other minds' sheets and the widths of their labels.
 */
export function labelCovered(rect, wide, others) {
  const [left, top, right, bottom] = labelBox(rect, wide);
  for (const [near, nearWide] of others) {
    if (!near || near === rect || near[4] >= rect[4] - 1) continue;
    if (right > near[0] - 4 && left < near[2] && bottom > near[1] && top < near[3]) return true;          // the sheet itself
    const label = labelBox(near, nearWide || 0);
    if (right > label[0] - 4 && left < label[2] + 4 && bottom > label[1] && top < label[3]) return true;  // the label on it
  }
  return false;
}

// ── an idle board steps back ────────────────────────────────────
// Idle minds stay listed in the side bar, but their boards fade away until they have activity again. A mind's BOARD (its slab, its corner brackets, its breathing cursor and its label) stands on the stage
// while the mind is at work or has just done something. A board that has sat idle fades out and leaves the stage, and
// fades back in the moment its mind does something again. The Minds list keeps every mind, whatever its board does.
//
// What the feed carries for this: the family tree's STATE (a terminal seat's own state, or "working", "done" or
// "failed" for a job), a seat's LAST act, and the mind's own output lines. The tree says what a state is, never since
// when, so the page keeps "since when" itself, on its own clock: the last moment it saw the mind do
// something (a new line, a turn starting or ending, a new last act).

/**
 * The states in which a mind is AT WORK: a turn is running, or it is held waiting on someone. Any other state
 * ("idle", "done", "failed", empty) counts as resting. A board in
 * one of these never fades.
 */
export const AT_WORK = Object.freeze(['starting', 'working', 'waiting_approval', 'blocked_dialog', 'stalled']);
/**
 * Seconds a resting mind's board stays after the last thing it did. Longer than any line rides a board (a sheet line
 * lets go after ROWS / 4 seconds, a helix line after 2.1 times that, and either is dark 1.4 s later), so a board never
 * fades with words still on it.
 */
export const IDLE_AFTER_S = 30;
/** A board steps back slowly (the 2.4 s the opening words take to go: rain.css #rain-boot) and comes back at once. */
export const FADE_OUT_S = 2.4;
export const FADE_IN_S = 0.6;

/** Is this mind at work, by what the family tree says of it now? */
export const atWork = info => Boolean(info) && !info.finished && AT_WORK.includes(info.state);

/**
 * Is what the family tree now says of a mind NEWS: a turn starting or ending, a new last act? A mind that has just
 * finished is not news (no board comes back to say goodbye), and neither is a new name or model.
 */
export function treeNews(before, after) {
  if (!before || !after || after.finished) return false;
  return before.state !== after.state || before.last !== after.last;
}

/**
 * Does this mind's board belong on the stage now? info: its family-tree row; since and now: seconds on the page's own
 * clock, since being the last moment it was seen to do something (-Infinity: never); busy: rows are still waiting to be
 * typed on its board; picked: the owner chose it (its reader is open, or the camera is held on it).
 */
export function onStage(info, since, now, busy = false, picked = false) {
  return atWork(info) || Boolean(busy) || Boolean(picked) || now - since < IDLE_AFTER_S;
}

/** One frame of a board's fade toward where it belongs (dt in seconds). -> its presence: 0 is gone, 1 is all there */
export function fade(presence, wanted, dt) {
  const at = Number.isFinite(presence) ? Math.min(1, Math.max(0, presence)) : 0;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  return wanted ? Math.min(1, at + step / FADE_IN_S) : Math.max(0, at - step / FADE_OUT_S);
}

/** How much of a board is drawn at a presence: eased at both ends, so it neither pops in nor hangs half there. */
export function presenceAlpha(presence) {
  const at = Number.isFinite(presence) ? Math.min(1, Math.max(0, presence)) : 0;
  return at * at * (3 - 2 * at);
}
