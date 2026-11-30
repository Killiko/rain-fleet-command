# Rain fleet command

**Rain** shows an AI agent fleet at work as falling text in 3D. Every agent ("mind") is a board of its
own live output, typed by a bright head and sinking; tool calls, file edits, reads and test runs
fall, rise and flash around it. Freeze time and fly the camera through the words, open a reader
for any agent, or switch between 19 different ways of seeing the same fleet: a helix of memory,
real rain, a night sky of files, a city, a subway map, a waterfall and more.

It is a single static page (three.js + plain ES modules, no build step). Out of the box it runs on a
**made-up sample fleet** (`mock/mock_fleet.js`), so you can see it working before wiring it to anything.

![Helix view on the sample fleet](docs/screenshot-helix.png)

| Real rain | Night sky | Reader |
|---|---|---|
| ![Real rain view](docs/screenshot-real-rain.png) | ![Night sky view](docs/screenshot-night-sky.png) | ![Reader panel](docs/screenshot-reader.png) |

*Screenshots are from the sample data, captured in headless Chromium with software WebGL (so the frame
rate shown in them is low; a real GPU runs at 30 to 60 fps).*

## Run it

ES modules do not load from `file://` in most browsers, so serve the folder with any static server:

```sh
git clone <this repo> rain-fleet-command
cd rain-fleet-command
python3 -m http.server 8000 --bind 127.0.0.1
# open http://localhost:8000/
```

(`npx serve`, `caddy file-server` or any other static server works the same.) No network access is
needed: three.js and the fonts are vendored in this repo.

You need a browser with WebGL 2. Without it the page still lists the agents and the reader still works.

## Use it

| Key | Does |
|---|---|
| Space | freeze time (the camera still flies) |
| click a board, ← → | go to a mind; click again or **R** to open its reader |
| drag, wheel, W A S D Q E | look and fly (Shift is faster) |
| F / O | drift to whoever is busiest / overview of everyone |
| V, G, 1 to 9 | next view, the list of views, jump to a view |
| [ ] | slow down / speed up the rain |
| C | colour: Fleet, Matrix, Ivory or your own |
| H / Esc | hide the panels / close the reader |

Settings (palette, view, density, frame rate, glow) are remembered in the browser's localStorage.

URL options:

* `?live=https://your-host:port`: read your own backend instead of the sample fleet (`?live=/` for
  the same origin that serves the page).
* `?blur_fps=0`: do not slow down to 10 fps when the window is visible but not focused.

## Connect your own fleet

The page polls seven small JSON endpoints. [API.md](API.md) gives the exact shape of each, with
examples. [PROMPT_FOR_YOUR_AI.md](PROMPT_FOR_YOUR_AI.md) is a step-by-step prompt you can paste into
your own coding assistant to build those endpoints from your agent, task and test records.

The page never invents agent text: whatever your stream endpoint sends is what falls. **Screen it on
your server first** (strip API keys, tokens, private hostnames and anything else you do not want on a
screen). The page masks IP addresses and `user@host` strings as a second layer only.

## Layout

```
index.html              the page
rain/rain_main.js       scene, camera, HUD, the three built-in views, the feed clock
rain/rain_feed.js       polls the endpoints, keeps cursors, purges on a privacy-epoch change
rain/rain_model.js      pure logic: rows, colours, tool-call parsing, test detection, masking
rain/rain_glyphs.js     the instanced glyph renderer (one quad per character)
rain/view_*.js          the 16 extra views, each a self-contained module (see rain/rain_views.js)
rain/frame_pacing.js    frame-rate cap for hidden / unfocused windows
mock/mock_fleet.js      the made-up fleet used when no ?live= is given
vendor/three/           three.js r160 (MIT, see its LICENSE)
fonts/                  Archivo and Chivo Mono (SIL OFL 1.1, see OFL.txt)
docs/                   screenshots
```

To add a view, copy one of `rain/view_*.js`, give it a new `id`, and add its file name to
`VIEW_FILES` in `rain/rain_views.js` (and its id to `VIEWS` in `rain/rain_model.js`). The contract every
view keeps is written at the top of `rain/rain_views.js`.

## Licence

This project's own code is released under the MIT License: see [LICENSE](LICENSE).
Vendored third-party files keep their own licences (see [NOTICE](NOTICE)): three.js (MIT, `vendor/three/LICENSE`) and the
Archivo and Chivo Mono fonts (SIL Open Font License 1.1, `fonts/OFL.txt`).
