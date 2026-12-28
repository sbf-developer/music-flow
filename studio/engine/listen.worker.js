// Rendering and listening away from the page, so nothing stutters.
import { listen, reportText } from './ears.js';
import { render, toWav, levelsFor } from './engine.js';
onmessage = ({ data: m }) => {
  const onProgress = (p) => postMessage({ id: m.id, progress: p });
  try {
    if (m.type === 'listen') { const r = listen(m.song, { from: m.from, to: m.to, samples: m.samples, onProgress }); r.text = reportText(r); postMessage({ id: m.id, ok: r }); }
    else if (m.type === 'levels') postMessage({ id: m.id, ok: levelsFor(m.song, m.samples) });
    else { const b = toWav(render(m.song, { from: m.from, to: m.to, samples: m.samples, only: m.only, onProgress }), m.bits || 24); postMessage({ id: m.id, ok: b }, [b]); }
  } catch (e) { postMessage({ id: m.id, error: e.message }); }
};
