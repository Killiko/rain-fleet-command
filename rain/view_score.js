// view_score.js -- THE SCORE.
//
// The fleet as a piece of music being written while it is played. Each mind is a stave running
// away into the distance; each tool call is a note that comes toward you along it, with the
// call's name under it, and the tool decides the pitch: the same tool is always the same note.
// Silence is a rest: an empty stave is a mind thinking. Sound is OFF until the owner presses
// Sound, and then it is quiet: one soft tone as each note is written.

const LANE = 46;              // distance between two staves
const FAR = -620;
const SPEED = 58;
const STEPS = [0, 2, 4, 7, 9, 12, 14, 16];      // a pentatonic scale, in semitones: any two notes agree
const VOICES = 6;             // tones that may sound at once: a burst of fifty calls is still six soft notes
const TONE_GAP = 0.09;        // seconds between one new tone and the next, at least
const MASTER = 0.25;          // the one gain everything passes: a single note leaves at about 0.035 of full scale

export const view = {
  id: 'score',
  label: 'The score',
  blurb: 'Each mind a stave, each tool call a note coming toward you (the tool decides the pitch); silence is a rest. Sound only if you press Sound.',
  create(ctx) {
    const { M, THREE } = ctx;
    const state = new Map();              // mind key -> { named }
    let lines = null;
    let audio = null;                     // made only when the owner presses Sound
    let master = null;                    // every tone goes through one quiet gain and a compressor
    let sounding = false;
    let voices = 0;                       // tones sounding now: never more than VOICES
    let lastTone = -1;
    function hash(text) {
      let h = 2166136261;
      for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
      return h >>> 0;
    }
    const order = () => [...ctx.minds.values()].sort((a, b) => ctx.slotOf(a.key) - ctx.slotOf(b.key));
    const laneOf = (list, mind) => (list.findIndex(other => other.key === mind.key) - (list.length - 1) / 2) * LANE;
    function build() {
      if (lines || !ctx.scene) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(40 * 5 * 6), 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(40 * 5 * 6), 3));
      lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, fog: false, depthWrite: false }));
      lines.frustumCulled = false;
      ctx.scene.add(lines);
    }
    function tone(step) {
      if (!sounding || !audio) return;
      try {
        const now = audio.currentTime;
        // quiet, by the owner's word, however many calls arrive together: a cap on voices and on how
        // often a new one may start, so notes of the same pitch can never pile up into something loud
        if (voices >= VOICES || now - lastTone < TONE_GAP) return;
        lastTone = now;
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = 220 * Math.pow(2, step / 12);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
        oscillator.connect(gain); gain.connect(master);
        voices += 1;
        oscillator.onended = () => { voices = Math.max(0, voices - 1); };
        oscillator.start(now); oscillator.stop(now + 0.55);
      } catch (_) { /* no sound is not a failure of the view */ }
    }
    return {
      ground: false,
      sound: true,                        // the page shows its Sound button for this view
      setSound(on) {
        sounding = Boolean(on);
        if (sounding && !audio && typeof AudioContext !== 'undefined') {
          try {
            audio = new AudioContext();
            master = audio.createGain();
            master.gain.value = MASTER;
            const limiter = audio.createDynamicsCompressor();
            master.connect(limiter); limiter.connect(audio.destination);
          } catch (_) { audio = null; master = null; }
        }
        if (audio && sounding && audio.state === 'suspended') audio.resume();
        if (audio && !sounding && audio.state === 'running') audio.suspend();       // off is off: the device is put to sleep
        if (!sounding) voices = 0;
        return sounding && Boolean(audio);
      },
      enter() { build(); if (lines) lines.visible = true; ctx.caption('The score · a stave is a mind, a note is a tool call, the tool decides the pitch · press Sound to hear it, quietly'); },
      leave() {
        if (lines) lines.visible = false;
        sounding = false; voices = 0;
        if (audio && audio.state === 'running') audio.suspend();
        state.clear();
      },
      rows(mind, rows, line, call) {
        if (!call) return;
        const list = order();
        const x = laneOf(list, mind);
        const tool = call.head.split(' ')[0];
        const degree = hash(tool) % STEPS.length;
        const palette = ctx.palette();
        const y = -22 + degree * 1.5;     // higher on the stave, higher in pitch
        ctx.line(mind, '♪', x, y, FAR, 6, M.rowColour(mind.info, 'say', palette), 13, { typed: 0, mode: 4, speed: SPEED });
        // the call's headline under the note (wrapped, never cut)
        M.wrapCode(call.head, 22).slice(0, 2).forEach((part, i) => {
          ctx.line(mind, part, x, -30 - i * 2.4, FAR, 2.2, M.rowColour(mind.info, 'call', palette), 13, { typed: 0, mode: 4, speed: SPEED });
        });
        tone(STEPS[degree]);
      },
      frame() {
        const T = ctx.T();
        const palette = ctx.palette();
        const list = order();
        if (lines) {
          const position = lines.geometry.getAttribute('position');
          const colour = lines.geometry.getAttribute('color');
          let n = 0;
          list.slice(0, 40).forEach((mind) => {
            const x = laneOf(list, mind);
            const rgb = M.agentRgb(mind.info, palette);
            for (let line = 0; line < 5; line += 1) {
              const p = n * 6, y = -22 + line * 3;
              position.array[p] = x - 14; position.array[p + 1] = y; position.array[p + 2] = FAR;
              position.array[p + 3] = x - 14; position.array[p + 4] = y; position.array[p + 5] = -20;
              for (let c = 0; c < 6; c += 1) colour.array[p + c] = rgb[c % 3] * 0.6;
              n += 1;
            }
          });
          position.needsUpdate = true; colour.needsUpdate = true;
          lines.geometry.setDrawRange(0, n * 2);
        }
        for (const mind of list) {
          let s = state.get(mind.key);
          if (!s) { s = { named: -1e9 }; state.set(mind.key, s); }
          if (T - s.named > 5) {
            s.named = T;
            ctx.line(mind, mind.info.name, laneOf(list, mind), -36, -90, 2, M.agentInk(mind.info, palette, 0.14, 1), 5.6, { typed: 0 });
          }
        }
        for (const key of [...state.keys()]) if (!ctx.minds.has(key)) state.delete(key);
      },
      camera(now) {
        return { x: Math.sin(now * 0.05) * 4, y: 4, z: 30, yaw: ctx.near(0), pitch: -0.1 };
      },
      attend() {},
      forget(mind) { state.delete(mind.key); },
      purge() { state.clear(); },
      census() { return { kept: 0 }; },         // it keeps no text: a note is drawn when it is heard, and gone
    };
  },
};
