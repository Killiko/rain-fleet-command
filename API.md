# Rain API: what the page reads

Rain is a static page. Everything it shows comes from **seven GET endpoints**, polled on a timer.
This file gives the exact JSON each one must answer, measured from the page's own reader
(`rain/rain_feed.js` and `rain/rain_model.js`). Fields not listed here are ignored, so you may send more.

The built-in mock (`mock/mock_fleet.js`) answers all seven paths in-page; it is a working
reference for every shape below.

| Path | Polled every | Carries agent text? |
|---|---|---|
| `GET /api/deck/tree` | 5 s | names, tasks, last act (masked by the page) |
| `GET /api/deck/owner-children` | 6 s | sub-agent names; **also sets the privacy epoch** |
| `GET /api/deck/owner-streams?want=…` | 1 s | **yes: all the falling text** |
| `GET /api/landings` | 6 s | no (only short sha and file count are used) |
| `GET /api/room?limit=1` then `?after=N&limit=100` | 5 s | no (only "does it call the owner") |
| `GET /api/questions` | 7 s | no (only ids and the count) |
| `GET /api/roadmap-upcoming` | 15 s | no (only counts) |

General rules:

* Every answer is JSON with status 200. Any other status shows a small note in the corner and the
  page keeps going; a request that takes longer than 15 s is abandoned.
* The page sends `Accept: application/json` and `credentials: 'same-origin'`. If you serve the page
  from a different origin than the API (`?live=https://api.example:9000`), the API must send
  `Access-Control-Allow-Origin` for the page's origin.
* The page polls only while its tab is visible.
* The stream endpoint is the ONLY place agent words come from. Screen it on the server (remove
  secrets, tokens, private names) before you send it. As a second layer the page itself masks IPv4/IPv6
  addresses as `[address]` and `user@host` targets as `[user-at-host]`.

---

## 1. GET /api/deck/tree: who is in the fleet

```json
{
  "roots": [
    {
      "id": "claude:1001",
      "name": "lead-alpha",
      "engine": "claude",
      "model": "claude-opus",
      "state": "working",
      "role": "orchestrator",
      "task": "Coordinate the pathfinding and upload work",
      "last": null,
      "run_id": 6001,
      "children": [
        { "id": "codex:1003", "name": "worker-07", "engine": "codex", "model": "gpt-codex",
          "state": "working", "role": "worker", "task": "Add retry with backoff to the upload client",
          "run_id": 6003, "children": [] }
      ]
    },
    { "id": "seat/lead-gamma", "name": "lead-gamma", "engine": "claude", "model": "claude-sonnet",
      "state": "idle", "role": "orchestrator", "task": null, "last": "Read ROADMAP.md", "children": [] }
  ],
  "busy": false,
  "note": ""
}
```

| Field | Meaning |
|---|---|
| `id` (required) | **Decides the stream key.** `"<anything>:<number>"` is a job with an output stream; the page asks for it as `job:<number>` (so `claude:1001` → `job:1001`). `"seat/<label>"` (label `[a-z0-9_-]{1,40}`) is a live terminal with no stream: it is listed but never polled. Any other id is skipped (its children are still walked). Ids must be unique. |
| `name` | shown in the Minds list and on its board (falls back to the key) |
| `engine` | free string. `claude`, `codex`, `qwen`, `agy`, `hermes`, `minimax` get a slight colour lean of their own. `agy` turns are treated as fragments (see "pieces" below). |
| `model` | free string; shown in the list. A model matching `HIGHLIGHT_MODEL` in `rain_model.js` rains gold. |
| `state` | `starting`, `working`, `waiting_approval`, `blocked_dialog`, `stalled` = at work (board always shown). `done`, `failed` = finished (no longer polled). Anything else (`idle`, empty) = resting: its board fades out 30 s after its last activity and returns on new output. |
| `role` | `"orchestrator"` shows the name in bold |
| `task`, `last` | one-line strings shown in the reader header / list (optional) |
| `run_id` | optional integer |
| `children` | array of nodes spawned by this one; nesting draws the hierarchy (max depth 12) |

`busy: true` means "could not read right now": the page keeps the last tree.

## 2. GET /api/deck/owner-children: sub-agent threads, and the privacy epoch

```json
{
  "nodes": [
    { "id": "native:1003:3f2a9c10-7b4e-4d21-9a6f-0c5e8b1d2a77",
      "stream_key": "native:1003:3f2a9c10-7b4e-4d21-9a6f-0c5e8b1d2a77",
      "parent_id": "codex:1003", "engine": "codex", "name": "helper-a" }
  ],
  "screen_generation": "v1",
  "busy": false,
  "note": ""
}
```

**If you have no sub-threads, answer `{"nodes": [], "screen_generation": "v1"}`.** Do not leave this
endpoint out: `screen_generation` is the epoch of your server's privacy screen. When the answer has no
non-empty `screen_generation`, or a different one from last time, the page **purges everything it has
drawn** (glyphs, reader, buffers) and starts again. Change it when your redaction rules change, so text
read under the old rules disappears at once.

A node is accepted only if: `stream_key` matches `native:<n>:<uuid>` (lower-case hex uuid), `id` equals
`stream_key`, `parent_id` is `codex:<n>` naming a node in the tree, `engine` is `"codex"` and `name` is a string.
At most 128 are read.

## 3. GET /api/deck/owner-streams?want=…: the text that falls

Request: `want` is a URL-encoded, comma-separated list of at most 24 selectors, one per mind that is not
finished:

```
job:1001:                       first read of job 1001 (no cursor yet)
job:1001:42:gen-job:1001        lines after cursor 42, source generation "gen-job:1001"
native:1003:3f2a…2a77:17:gen-x  the same for a sub-thread
```

That is `<key>:<cursor>[:<source_generation>]`, the cursor empty on the first read. When there are more
than 24 minds the page rotates which ones it asks for.

Answer: one page per selector, **in the same order**:

```json
{
  "screen_generation": "v1",
  "streams": [
    {
      "key": "job:1001",
      "job_id": 1001,
      "run_id": 6001,
      "engine": "claude",
      "source": "recording",
      "source_generation": "gen-job:1001",
      "reset": false,
      "next_after": 57,
      "note": "",
      "lines": [
        { "kind": "turn", "text": "Let me look at how the cache key is built.", "at": "2026-01-01T12:00:00.000Z" },
        { "kind": "tool_call", "tool": "Edit", "file": "src/path/cache.py", "call_id": "call_1",
          "text": "{\"file_path\":\"src/path/cache.py\",\"old_string\":\"key = (start, goal)\",\"new_string\":\"key = (start, goal, grid.version)\"}" },
        { "kind": "tool_result", "call_id": "call_1", "status": "ok", "text": "The file src/path/cache.py has been updated." },
        { "kind": "tool_call", "tool": "Bash", "call_id": "call_2",
          "text": "{\"command\":\"pytest tests/test_path_cache.py -q\",\"description\":\"Run the focused tests\"}" },
        { "kind": "tool_result", "call_id": "call_2", "status": "ok", "text": "............\n12 passed in 0.41s" },
        { "kind": "notice", "text": "Recording record withheld" }
      ]
    }
  ]
}
```

Page fields:

| Field | Rule |
|---|---|
| `screen_generation` (top level) | required whenever `streams` is non-empty; same rules as endpoint 2 (missing or changed → purge) |
| `job_id`, `run_id` | for a `job:<n>` key: `job_id` **must equal n** and `run_id` must be a positive integer, or the page refuses the page ("Output identity could not be verified") |
| `native`, `root_run_id`, `thread_id` | for a `native:<n>:<uuid>` key: `native: true`, `root_run_id: n`, `thread_id: uuid` |
| `source` | any non-empty string means "this is real output". `null` means none: the mind's board is cleared and `note` is shown |
| `source_generation` | identity of the underlying log (e.g. a file id). If it changes, the page clears that mind and re-reads |
| `reset` | `true` forces that clear |
| `lines` | on the first read (no cursor) send the tail of the log, the page shows the last 6; afterwards only lines after the cursor |
| `next_after` | integer cursor to send back next time. Must only grow |
| `pending` | `true` = "not read yet, ask again" (no other field needed) |
| `note` | only these fixed strings are shown; anything else is replaced by plain words: |

```js
const FIXED_NOTES = new Set([
  'Invalid stream request', 'Output screen unavailable', 'No recorded run',
  'Output read pending', 'Recording is quiet',
  'Some records exceeded the display limits or were malformed',
]);
```

Line fields:

| Field | Rule |
|---|---|
| `kind` | `turn` or `result` = the agent speaking; `tool_call`; `tool_result`; `notice` = a grey note; `stream` = a fragment of a longer message (gathered into whole lines by the page) |
| `text` | the words. For `tool_call` it is the tool input **as a JSON string**. At most 4096 characters; if you cut it, set `clipped: true` |
| `tool` | tool name for `tool_call`. Known names get rich drawing: `Edit/MultiEdit/str_replace_editor/replace` (`old_string`/`new_string` drawn as -/+ diff), `Write/write_file/create_file` (`content`), `apply_patch` (`input` patch), `Bash/shell/exec_command/run/repl` (`command`/`code`/`cmd` + `description`), `Grep/Glob/search/WebSearch` (`pattern`/`query`), `Agent/Task` (`description`, `prompt`). Read-type tools (`Read, read_file, Grep, ls, …`) draw a rising thread from the file; write-type tools drop a bolt onto it |
| `file` | path the call touches (else taken from `file_path`/`path` in the input). Groups files into folders for the map views |
| `status` | `"error"` on a `tool_result` draws it red |
| `call_id` | links a result to its call. If the call was a test run (its command mentions `pytest`, `npm test`, `node --test`, `cargo test`, `go test` …) and the result's last 6 lines hold a summary (`12 passed in 0.41s`, `1 failed, 11 passed in 0.9s`, `# pass 5` / `# fail 0`, `tests=5 failures=0 errors=0 skipped=0`), the page flashes **tests passed / failed**. Without `call_id` a result answers the call just before it |
| `at` | ISO time, shown in the reader |

The exact text `Recording record withheld` on a `notice` line is drawn as random scrambled glyphs: use it
when your screen blocks a record, so the viewer sees that *something* happened without its content.

## 4. GET /api/landings: commits

```json
{ "ok": true, "commits": [
  { "sha": "b7dfd48823a1c0e5f2d9a4b6c8e0f1a2b3c4d5e6", "files": [{ "path": "src/net/retry.py", "lines": 24 }],
    "subject": "not shown", "time": 1767268800 }
] }
```

Newest first. The first answer is remembered silently; every **new** `sha` (7 to 64 hex) after that flashes
"landed on main" with its first 10 characters and `files.length`. Nothing else is read.

## 5. GET /api/room: the team chat

`?limit=1` first (to learn the newest id), then `?after=<id>&limit=100`:

```json
{ "items": [ { "id": 304, "text": "[lead-alpha -> owner] The cache fix is ready for review." } ] }
```

Oldest first; `id` is an increasing integer. A post whose text **starts with** `[<someone> -> owner]`
raises an "owner needed" flash. The text itself is never shown.

## 6. GET /api/questions: open questions

```json
{ "desks": [ { "desk": "lead-alpha", "questions": [ { "qid": 41, "text": "not shown" } ] } ] }
```

Every new integer `qid` (after the first answer) flashes "question open".

## 7. GET /api/roadmap-upcoming: decisions waiting on the owner

```json
{ "owner_waiting": { "groups": { "package": { "count": 1 }, "unit": { "count": 2 } } } }
```

`package.count + unit.count` is shown as "N decisions are waiting on the owner"; a rise also flashes. Leave
out `owner_waiting` to hide the banner.
