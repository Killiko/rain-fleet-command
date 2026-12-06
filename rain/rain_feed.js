// rain_feed.js -- what the Rain page reads, and when it must forget.
//
// EVERY BYTE OF AGENT TEXT COMES THROUGH ONE DOOR: GET /api/deck/owner-streams,
// which the server is expected to have screened (secrets and private names masked).
// This module adds no projection of its own. The four other feeds it reads
// (landings, the room, questions, owner decisions) are NOT screened, so NOTHING
// they say is passed on: only that something happened, a number, and a short sha.
// Their words never reach the page. It also keeps the server's
// forgetting rule: the answer carries screen_generation (the privacy screen's
// epoch); when that changes, or an answer arrives without one, everything
// already drawn is PURGED before anything else happens, so a name that was
// just added to the screen cannot stay on the page.
//
// No DOM and no three.js here: getJson and the hooks are handed in, so a node
// rig drives this file with recorded answers.

import { flattenTree, asksOwner } from './rain_model.js';

export const STREAM_CAP = 24;           // selectors one request may carry (the server's cap)
export const ROOM_PAGE = 100;

/** The paths this page may read. A rig holds this list against the source. */
export const PATHS = Object.freeze({
  tree: '/api/deck/tree',
  children: '/api/deck/owner-children',
  streams: '/api/deck/owner-streams',
  landings: '/api/landings',
  questions: '/api/questions',
  room: '/api/room',
  waiting: '/api/roadmap-upcoming',
});

/** The server's fixed notes. Any other note is replaced by plain words: a note is never a channel for text. */
const FIXED_NOTES = new Set([
  'Invalid stream request', 'Output screen unavailable', 'No recorded run',
  'Output read pending', 'Recording is quiet',
  'Some records exceeded the display limits or were malformed',
]);
export function fixedNote(note, fallback = '') {
  return FIXED_NOTES.has(note) ? note : fallback;
}

const identityOf = agent => [agent.id, agent.name, agent.engine, agent.model, agent.run, agent.task, agent.finished].join('\u{1f}');

export function createFeed({ getJson, hooks = {} }) {
  const call = (name, ...args) => { if (typeof hooks[name] === 'function') hooks[name](...args); };
  const streams = new Map();            // key -> { agent, cursor, generation, run, pending, note, epoch, identity }
  let treeBody = null;
  let nativeNodes = [];
  let screen = null;                    // the privacy screen's epoch everything on the page was read under
  let shown = false;                    // has anything been handed to the page since the last purge
  let batch = 0;
  let purges = 0;                       // every purge: an answer that was asked for before one is never drawn
  let knownCommits = null;              // Set of shas, null before the first read
  let roomAfter = null;
  let knownQuestions = null;
  let waitingLive = null;

  function forgetCursors() {
    for (const stream of streams.values()) {
      stream.cursor = null; stream.generation = null; stream.run = null; stream.pending = false;
    }
  }

  /** Forget everything drawn. The page clears its glyphs, its buffers and its reader. */
  function purge(reason) {
    purges += 1;
    forgetCursors();
    if (nativeNodes.length) { nativeNodes = []; applyTree(); }
    if (shown || reason) call('purge', reason);
    shown = false;
  }

  function applyTree() {
    if (!treeBody) return;
    const agents = flattenTree(treeBody.roots, nativeNodes);
    const present = new Set();
    for (const agent of agents) {
      present.add(agent.key);
      const identity = identityOf(agent);
      const stream = streams.get(agent.key);
      if (!stream) {
        streams.set(agent.key, { agent, cursor: null, generation: null, run: null, pending: false,
          note: '', epoch: 0, identity });
      } else {
        if (stream.identity !== identity) {
          // the same key now names something else: what is drawn for it is no longer its text
          stream.cursor = null; stream.generation = null; stream.run = null; stream.pending = false;
          stream.epoch += 1; stream.identity = identity;
          call('reset', agent.key, '');
        }
        stream.agent = agent;
      }
    }
    for (const key of [...streams.keys()]) {
      if (!present.has(key)) { streams.delete(key); call('gone', key); }
    }
    call('agents', agents);
  }

  async function pollTree() {
    const body = await getJson(PATHS.tree);
    if (!body || typeof body !== 'object') return;
    if (body.busy) { call('status', { tree: 'The family tree is busy · showing the last one' }); return; }
    treeBody = body;
    call('status', { tree: '' });
    applyTree();
  }

  async function pollChildren() {
    let body;
    try { body = await getJson(PATHS.children); } catch (error) {
      if (nativeNodes.length) { nativeNodes = []; applyTree(); }
      throw error;
    }
    const epoch = Array.isArray(body && body.nodes) && typeof body.screen_generation === 'string'
      && body.screen_generation ? body.screen_generation : null;
    // The screen is judged FIRST: an answer with no epoch, or with a new one, forgets
    // everything drawn, whatever else it says (a busy answer carries the new epoch and no nodes).
    if (!epoch) { screen = null; purge(fixedNote(body && body.note, 'Output screen unavailable')); return; }
    if (screen && epoch !== screen) { screen = epoch; purge('Output screen changed · verifying…'); return; }
    screen = epoch;
    if (body.busy) return;
    const seen = new Set();
    nativeNodes = body.nodes.slice(0, 128).filter(node => {
      const key = typeof (node && node.stream_key) === 'string' ? node.stream_key : '';
      const ok = /^native:[1-9]\d*:[0-9a-f-]{36}$/.test(key) && /^codex:[1-9]\d*$/.test(String(node.parent_id || ''))
        && node.id === key && node.engine === 'codex' && typeof node.name === 'string' && !seen.has(key);
      if (ok) seen.add(key);
      return ok;
    }).map(node => ({ id: node.id, stream_key: node.stream_key, parent_id: node.parent_id,
      engine: 'codex', name: node.name, state: 'unknown', children: [] }));
    applyTree();
  }

  function selector(stream) {
    const cursor = stream.cursor == null ? '' : stream.cursor;
    return stream.agent.key + ':' + cursor + (stream.generation ? ':' + stream.generation : '');
  }

  function exactPage(stream, page) {
    const native = stream.agent.native;
    if (native) {
      return page.native === true && page.root_run_id === native.root && page.thread_id === native.thread;
    }
    const job = Number(stream.agent.key.slice(4));
    return Number.isSafeInteger(page.job_id) && page.job_id === job
      && Number.isSafeInteger(page.run_id) && page.run_id > 0;
  }

  async function pollStreams() {
    // a seat's own row (id "seat/<label>") has no stream to ask for
    const wanted = [...streams.values()].filter(stream => !stream.agent.finished && !stream.agent.seat);
    if (!wanted.length) return { asked: 0, lines: 0 };
    if (batch >= wanted.length) batch = 0;
    // Rotate the first source: a bounded partial answer must not always spend its budget on the same agent.
    const chosen = wanted.slice(batch).concat(wanted.slice(0, batch)).slice(0, STREAM_CAP)
      .map(stream => ({ stream, epoch: stream.epoch }));
    batch = (batch + 1) % wanted.length;
    const want = chosen.map(({ stream }) => selector(stream)).join(',');
    const asked = purges;
    let body;
    try {
      body = await getJson(PATHS.streams + '?want=' + encodeURIComponent(want));
    } catch (error) {
      // An answer that did not arrive proves nothing about the screen: drop what is drawn.
      screen = null;
      purge('Output unavailable. Retrying…');
      throw error;
    }
    if (purges !== asked) {
      // Another answer changed the screen while this one was on its way. It was read under the old
      // screen: none of it is drawn, and its cursors were already forgotten.
      return { asked: chosen.length, lines: 0 };
    }
    const pages = Array.isArray(body && body.streams) ? body.streams : [];
    const epoch = pages.length && typeof body.screen_generation === 'string' && body.screen_generation
      ? body.screen_generation : null;
    if (!epoch) {
      screen = null;
      purge(fixedNote(body && body.note, 'Output screen unavailable'));
      return { asked: chosen.length, lines: 0 };
    }
    if (screen && epoch !== screen) {
      // The screen changed under the page. Forget first; read again under the new one next turn.
      screen = epoch;
      purge('Output screen changed · verifying…');
      return { asked: chosen.length, lines: 0 };
    }
    screen = epoch;
    call('status', { screen: '' });
    let total = 0;
    for (let i = 0; i < chosen.length; i += 1) {
      const { stream, epoch: asked } = chosen[i];
      const page = pages[i];
      if (streams.get(stream.agent.key) !== stream || stream.epoch !== asked || stream.agent.finished) continue;
      if (!page || typeof page !== 'object') continue;
      if (page.pending === true) { stream.pending = true; stream.note = 'Output read pending'; continue; }
      stream.pending = false;
      const key = stream.agent.key;
      if (!page.source) {
        call('reset', key, '');          // always: whatever is drawn for it is no longer vouched for
        stream.cursor = null; stream.generation = null; stream.run = null;
        stream.note = fixedNote(page.note, 'Output unavailable');
        call('note', key, stream.note);
        continue;
      }
      if (!exactPage(stream, page)) {
        call('reset', key, 'Output identity could not be verified');
        stream.cursor = null; stream.generation = null; stream.run = null;
        stream.note = 'Output identity could not be verified';
        continue;
      }
      const moved = page.reset || (stream.run && page.run_id !== stream.run)
        || (stream.generation && page.source_generation !== stream.generation);
      if (moved) call('reset', key, '');
      const seed = stream.cursor == null || Boolean(moved);
      stream.run = stream.agent.native ? null : page.run_id;
      stream.generation = page.source_generation || null;
      stream.note = '';
      const lines = (Array.isArray(page.lines) ? page.lines : []).filter(line => line && typeof line === 'object');
      if (lines.length) { shown = true; total += lines.length; call('lines', key, lines, { seed }); }
      call('note', key, fixedNote(page.note, ''));
      if (Number.isSafeInteger(page.next_after)) stream.cursor = page.next_after;
    }
    return { asked: chosen.length, lines: total };
  }

  async function pollLandings() {
    const body = await getJson(PATHS.landings);
    const commits = body && body.ok && Array.isArray(body.commits) ? body.commits : null;
    if (!commits) return;
    const first = knownCommits === null;
    if (first) knownCommits = new Set();
    for (const commit of commits.slice().reverse()) {          // oldest first, so events keep their order
      if (!commit || typeof commit.sha !== 'string' || knownCommits.has(commit.sha)) continue;
      knownCommits.add(commit.sha);
      if (first) continue;                                      // what had landed before the page opened is not news
      // the subject is NOT passed on: this feed is not screened
      call('event', { type: 'landing', sha: /^[0-9a-f]{7,64}$/i.test(commit.sha) ? commit.sha.slice(0, 10) : '',
        files: Array.isArray(commit.files) ? commit.files.length : null });
    }
  }

  async function pollRoom() {
    if (roomAfter === null) {
      const body = await getJson(PATHS.room + '?limit=1');
      const items = Array.isArray(body && body.items) ? body.items : [];
      roomAfter = items.length && Number.isSafeInteger(items[items.length - 1].id) ? items[items.length - 1].id : 0;
      return;
    }
    const body = await getJson(PATHS.room + '?after=' + roomAfter + '&limit=' + ROOM_PAGE);
    for (const item of Array.isArray(body && body.items) ? body.items : []) {
      if (!item || !Number.isSafeInteger(item.id) || item.id <= roomAfter) continue;
      roomAfter = item.id;
      // the post is READ to see whether it calls the owner; neither it nor its author is passed on
      if (typeof item.text === 'string' && asksOwner(item.text)) call('event', { type: 'owner', id: item.id });
    }
  }

  async function pollQuestions() {
    const body = await getJson(PATHS.questions);
    const open = [];
    for (const desk of Array.isArray(body && body.desks) ? body.desks : []) {
      for (const q of Array.isArray(desk && desk.questions) ? desk.questions : []) {
        if (q && Number.isSafeInteger(q.qid)) open.push(q);
      }
    }
    const first = knownQuestions === null;
    if (first) knownQuestions = new Set();
    for (const q of open) {
      if (knownQuestions.has(q.qid)) continue;
      knownQuestions.add(q.qid);
      if (first) continue;
      call('event', { type: 'question', id: q.qid });
    }
    call('status', { questions: open.length });
  }

  async function pollWaiting() {
    const body = await getJson(PATHS.waiting);
    const groups = body && body.owner_waiting && body.owner_waiting.groups;
    if (!groups || typeof groups !== 'object') { call('status', { waiting: null }); return; }
    // Only the LIVE groups wait on the owner now; "closed" is history.
    let live = 0;
    for (const name of ['package', 'unit']) {
      const group = groups[name];
      if (group && Number.isSafeInteger(group.count)) live += group.count;
    }
    if (waitingLive !== null && live > waitingLive) call('event', { type: 'owner', id: 'waiting', waiting: live });
    waitingLive = live;
    call('status', { waiting: live });
  }

  return {
    pollTree, pollChildren, pollStreams, pollLandings, pollRoom, pollQuestions, pollWaiting,
    /** For the reader and the rig: what the feed holds about one agent. */
    stream: key => streams.get(key) || null,
    screen: () => screen,
  };
}
