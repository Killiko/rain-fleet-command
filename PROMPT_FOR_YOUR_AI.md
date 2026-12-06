# Prompt: add Rain to my agent fleet

Copy everything below the line into your coding assistant, in the project where your agent fleet runs.
Fill in the three bracketed answers first.

---

You are adding **Rain**, a static 3D web page that shows my AI agent fleet working as falling text, to
my project. The page is already written; your job is to build the small read-only JSON API it polls,
from my own records, and to serve the page.

**About my fleet** (fill these in):

* How my agents and their tasks are recorded: [e.g. "a SQLite table `jobs(id, parent_id, name, model, status)`" or "one folder per agent under ./runs"]
* Where each agent's output/transcript is: [e.g. "a JSONL transcript per run, one event per line, under ./runs/<id>/log.jsonl"]
* My web stack: [e.g. "Python FastAPI app in server/app.py" or "none, make a small standalone server"]

## 0. Get the page

1. Clone or copy the Rain repository into my project (for example `./rain/`). Do not change its
   files unless a step below says so.
2. Read `API.md` in that repository completely. It is the contract: the exact JSON every endpoint
   must answer, with examples. `mock/mock_fleet.js` is a working implementation of the same contract in
   JavaScript; when in doubt, copy its behaviour.
3. Serve the folder statically and open it with no query string. Confirm the sample fleet animates. This
   proves the page works on this machine before you change anything.

## 1. Plan the mapping (write it down before coding)

Make a short table that maps my records to Rain's concepts and show it to me:

| Rain concept | Where it comes from in my project |
|---|---|
| a mind (one board) | one agent run / job that produces output |
| its stable integer number `n` | e.g. the job id. The tree id becomes `"<engine>:<n>"`, the stream key `job:<n>` |
| its parent | the agent that spawned it (or none = a root) |
| `state` | map my statuses onto `working` / `waiting_approval` / `stalled` / `idle` / `done` / `failed` |
| its output lines | each message / tool call / tool result in its transcript |
| a cursor | a monotonically increasing integer per output line (line number, byte offset, row id) |
| landings | git commits on my main branch (`git log`) |
| the room | a team chat / message log, if I have one (otherwise an empty list) |
| questions | open questions to a human, if I have them (otherwise empty) |
| decisions waiting | counts of items waiting on a human (otherwise omit) |

If something does not exist in my project, use the empty answer given below. Do not invent data.

## 2. Build the seven endpoints

All are `GET`, answer `application/json` with status 200, and must be **read-only** (never change my
records). Each must answer within a few seconds; the page gives up after 15 s. Cache expensive reads for
a second or two if needed. Field names and nesting must match `API.md` exactly.

1. **`/api/deck/tree`**: `{ "roots": [node, ...], "busy": false }`. Each node: `id` (`"<engine>:<n>"`),
   `name`, `engine`, `model`, `state`, `role` (`"orchestrator"` for leads), `task` (one line), `children`.
   Nest children under the agent that spawned them. A finished agent stays in the tree with state
   `done` or `failed` for a while (say 10 minutes), then drop it. A human-driven terminal with no output
   stream can be listed with id `"seat/<label>"`.
2. **`/api/deck/owner-children`**: if my agents have no separate sub-threads, return exactly
   `{ "nodes": [], "screen_generation": "<epoch>" }`. `<epoch>` is a short string naming the current
   version of my redaction rules (step 3); a constant such as `"v1"` is fine until those rules change.
   **This field is required**: without it the page wipes itself every few seconds.
3. **`/api/deck/owner-streams?want=...`**: the important one. Parse `want` as up to 24 comma-separated
   selectors `job:<n>:<cursor>[:<generation>]` (the cursor is empty on the first read). Answer
   `{ "screen_generation": "<epoch>", "streams": [page, ...] }` with one page per selector **in the same
   order**.
   * page: `job_id` (= n, an integer), `run_id` (a positive integer), `source: "recording"`,
     `source_generation` (identity of the transcript file or run: change it if the log is replaced),
     `next_after` (the cursor of the last line sent, or the current end if none), `lines`, `note: ""`.
   * first read (no cursor): send the last ~12 lines. Later reads: lines with cursor > the given one,
     at most ~40 per page.
   * unknown n: `{ "source": null, "note": "No recorded run", "lines": [] }`.
   * each line: `kind` (`turn` for agent prose, `tool_call`, `tool_result`, `notice`), `text`; for tool
     calls also `tool` (the tool name), `text` = the tool input **serialised as a JSON string**, `file` if
     it touches one, and `call_id`; for results `call_id` and `status` (`"error"` if it failed); `at` as
     an ISO time. Cut `text` at 4096 characters and set `clipped: true` when you do.
   * Use the tool-input keys the page understands where you can (`file_path`, `old_string`, `new_string`,
     `content`, `command`, `description`, `pattern`, `prompt`): see the tool table in `API.md`. Test runs
     light up when the call's command contains `pytest`, `npm test`, `node --test`, `cargo test` or
     `go test` and the result ends with a summary such as `12 passed in 0.41s`.
4. **`/api/landings`**: `{ "ok": true, "commits": [{ "sha": "...", "files": [{ "path": "...", "lines": 3 }] }] }`,
   newest first, about 30 commits from `git log --first-parent main`. Return `{ "ok": false, "commits": [] }`
   if there is no repository.
5. **`/api/room`**: support `?limit=N` (the newest N, oldest first) and `?after=<id>&limit=N` (items with
   id > after, oldest first): `{ "items": [{ "id": 12, "text": "..." }] }`. A message starting
   `[someone -> owner]` alerts the viewer. No chat? Return `{ "items": [] }`.
6. **`/api/questions`**: `{ "desks": [{ "questions": [{ "qid": 41 }] }] }` for questions waiting on a
   human. None? `{ "desks": [] }`.
7. **`/api/roadmap-upcoming`**: `{ "owner_waiting": { "groups": { "package": { "count": 0 }, "unit": { "count": 0 } } } }`
   for items waiting on a human decision. None? Return `{}` and the banner stays hidden.

## 3. Screen the text before it leaves the server (do not skip)

Everything the stream endpoint sends is drawn on screen, large, and may end up in a screenshot. Before
sending a line, on the server:

* remove or mask API keys, bearer tokens, passwords, cookies, private keys, `.env` values and connection
  strings, plus anything matching the secret patterns my project already knows;
* mask private hostnames, internal IP addresses, home-directory paths and user names that I would not
  show in a screen share;
* when a whole record cannot be shown safely, replace it with a `notice` line whose text is exactly
  `Recording record withheld` (the page draws random glyphs for it);
* change `screen_generation` whenever these rules change, so pages already open forget what they drew.

Write unit tests for the screen with realistic fake secrets and check that none of them reach the JSON.

## 4. Serve it

* Simplest: serve the Rain folder as static files from the **same** server and origin as the API, and
  open `/rain/index.html?live=/` (adjust the path to where you mounted it).
* If the API is on another origin, open `index.html?live=https://api-host:port` and add CORS
  (`Access-Control-Allow-Origin` for the page's origin) to the seven endpoints.
* Bind to localhost unless I explicitly ask otherwise: this view shows what my agents are doing.

## 5. Verify, item by item

Open the page with `?live=...` while at least two agents are running, check each item, and report the
result of each to me.

1. The Minds list on the left shows every agent, nested under its parent, with engine, model and state.
2. Within ~2 s each working agent's board shows its recent lines; new output types onto the board.
3. A tool call appears in the Calls rail (top right) with its tool name and file.
4. An edit draws `-`/`+` lines; a read draws a rising thread; a write drops a bolt onto the ground.
5. A test run flashes "tests passed" or "tests FAILED" in the ticker (bottom left).
6. A new commit on main flashes "landed on main" with its short sha.
7. **R** opens the reader for the selected agent and lists its recent records with times.
8. **G** lists all 19 views; switch through each (keys 1 to 9, then click) and confirm none shows an
   error note in the corner.
9. Change `screen_generation` on the server: the page must clear everything and refill.
10. Stop an agent (state `idle` or `done`): its board fades out but it stays in the list.
11. Inspect the stream JSON in the browser's network tab and confirm that no secret, token or private
    path appears in it.

If a check fails, compare your JSON with `API.md` and with what `mock/mock_fleet.js` returns for the same
path. The mismatch is almost always a field name, a missing `screen_generation`, a `job_id` sent as a
string instead of an integer, or pages answered in a different order from the selectors.

Do not modify the Rain page files to make the data fit; make the endpoints match the contract.
