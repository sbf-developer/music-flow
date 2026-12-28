// Messages between the page and an engine, wherever that engine runs.
export function attach(e, port) {
  let since = 0;
  port.onmessage = ({ data: m }) => {
    if (m.song) e.setSong(m.song, m.levels);
    if (m.samples) { Object.assign(e.samples, m.samples); }
    if ('loop' in m) e.loop = m.loop;
    if (m.do === 'play') e.play(m.beat);
    if (m.do === 'stop') { e.stop(); }
    if (m.do === 'seek') e.seek(m.beat);
    if (m.do === 'on') e.noteOn(m.track, m.note, m.vel, m.pad);
    if (m.do === 'off') e.noteOff(m.track, m.note, m.pad);
  };
  return (n) => {
    since += n;
    if (since < 1024) return;
    since = 0;
    const peaks = {};
    for (const s of e.order) peaks[s.id] = s.peak;
    port.postMessage({ beat: e.beat, playing: e.playing, peaks, l: e.pl, r: e.pr, cut: e.limiter.reduction });
  };
}
