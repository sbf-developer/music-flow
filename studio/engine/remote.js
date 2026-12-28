// Messages between the page and an engine, wherever that engine runs.
import { Engine } from './engine.js';

/** Returns run(L, R), which fills the buffers and reports back now and then. */
export function attach(rate, port) {
  let e = new Engine(rate), speed = 1, since = 0;
  port.onmessage = ({ data: m }) => {
    if (m.samples) Object.assign(e.samples, m.samples);
    if (m.song) {
      const s = m.song.speed || 1;
      if (s !== speed) { const n = new Engine(rate / s); speed = s; Object.assign(n, { samples: e.samples, levels: e.levels, loop: e.loop, beat: e.beat, playing: e.playing }); e = n; } // tape speed: the engine runs faster or slower than the speakers
      e.setSong(m.song, m.levels);
    }
    if ('loop' in m) e.loop = m.loop;
    if (m.do === 'play') e.play(m.beat);
    if (m.do === 'stop') e.stop();
    if (m.do === 'seek') e.seek(m.beat);
    if (m.do === 'on') e.noteOn(m.track, m.note, m.vel, m.pad);
    if (m.do === 'off') e.noteOff(m.track, m.note, m.pad);
  };
  return (L, R) => {
    e.process(L, R);
    since += L.length;
    if (since < 1024) return;
    since = 0;
    const peaks = {};
    for (const s of e.order) peaks[s.id] = s.peak;
    port.postMessage({ beat: e.beat, playing: e.playing, peaks, l: e.pl, r: e.pr, cut: e.limiter.reduction });
  };
}
