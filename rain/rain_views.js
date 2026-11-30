// rain_views.js -- the views that are modules of their own.
//
// Boards, Helix and Real rain are drawn by rain_main.js itself. Every other way of showing the
// fleet is one file named here, in the chooser's order. The page loads them ONE BY ONE, each
// behind its own catch: a view that cannot load, or cannot be built, is left out and said so,
// and the page and every other view go on.
//
// Each file obeys the same contract, so a view can be added without touching the others:
//
//   export const view = { id, label, blurb, create(ctx) -> {
//       ground      true if the view stands on the ground grid (default: false, open sky)
//       enter()     the view was chosen            leave()   another view was chosen
//       rows(mind, rows, line, call)   one recorded line of one mind, as its rows (the whole record)
//       frame(dt, now)                 once per drawn frame while time runs (dt in rain-time seconds)
//       camera(now) -> pose or null    where the camera should be when nobody holds it
//       attend(key)                    the owner picked a mind
//       forget(mind)                   that mind's text must go        purge()   everything must go
//       census() -> { name: count }    how much agent-derived text it is keeping (for the tests: all zero after a purge)
//     optional: event({ type, key })   a fleet event, and whose it is (no text)
//               sound: true + setSound(on) -> is it sounding (the page shows its Sound button; off until pressed)
//   } }
//
// A view may also ask for ctx.ripple(x, z, colour, grow, life, delay): a ring on the ground, no text.
//
// THE RULE EVERY VIEW KEEPS: it draws agent text only through ctx.put / ctx.line / ctx.strand,
// which stamp each glyph with its mind, so the page's purge and reset reach it; whatever else a
// view keeps (a queue, a star's name) it drops in forget() and purge(). A view fetches nothing
// and imports nothing. If a view's purge() or forget() ever throws, the page throws that view's
// instance away and builds a fresh one: what it kept can no longer be trusted to be gone.

export const VIEW_FILES = Object.freeze([
  './view_eyes.js',
  './view_people.js',
  './view_sky.js',
  './view_wall.js',
  './view_pulse.js',
  './view_corridor.js',
  './view_voice.js',
  './view_falls.js',
  './view_loom.js',
  './view_radar.js',
  './view_city.js',
  './view_sea.js',
  './view_tree.js',
  './view_score.js',
  './view_glass.js',
  './view_metro.js',
]);
