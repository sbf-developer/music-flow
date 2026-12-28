// Sound output, plus the background worker that renders and listens.
import { Engine, levelsFor } from './engine/engine.js';
import { attach } from './engine/remote.js';

export class Audio {
  constructor() { this.state = { beat: 0, playing: false, peaks: {}, l: 0, r: 0, cut: 0 }; this.at = 0; this.queue = []; this.samples = {}; this.mode = 'off'; }
  /** Browsers only allow sound after a click, so this runs on the first one. */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ready; }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }));
    ctx.resume();
    this.ready = this.connect(ctx);
    return this.ready;
  }
  async connect(ctx) {
    try {
      if (!ctx.audioWorklet) throw new Error('no worklet');
      await Promise.race([ctx.audioWorklet.addModule(new URL('./engine/worklet.js', import.meta.url).href), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 6000))]);
      const n = new AudioWorkletNode(ctx, 'flow', { numberOfInputs: 0, outputChannelCount: [2] });
      n.connect(ctx.destination); this.port = n.port; this.node = n; this.mode = 'worklet';
    } catch (err) { // older browsers and strict frames: run on the page itself, with a larger buffer
      console.info('Music Flow: audio runs on the page (' + err.message + ')');
      const e = new Engine(ctx.sampleRate), ch = new MessageChannel(), tick = attach(e, ch.port2), n = ctx.createScriptProcessor(4096, 0, 2);
      n.onaudioprocess = (ev) => { e.process(ev.outputBuffer.getChannelData(0), ev.outputBuffer.getChannelData(1)); tick(4096); };
      n.connect(ctx.destination); this.port = ch.port1; this.node = n; this.mode = 'page';
    }
    this.port.onmessage = ({ data }) => { this.state = data; this.at = performance.now(); this.onState?.(data); };
    if (Object.keys(this.samples).length) this.port.postMessage({ samples: this.samples });
    if (this.song) this.port.postMessage({ song: this.song, levels: this.levels });
    for (const m of this.queue) this.port.postMessage(m);
    this.queue = [];
  }
  send(m) { if (this.port) this.port.postMessage(m); else this.queue.push(m); }
  setSong(song) { this.song = song; this.levels = levelsFor(song, this.samples); if (this.port) this.port.postMessage({ song, levels: this.levels }); }
  addSamples(s) { Object.assign(this.samples, s); if (this.port) this.port.postMessage({ samples: s }); }
  play(beat) { this.start(); this.send({ do: 'play', beat }); this.state.playing = true; }
  stop() { this.send({ do: 'stop' }); this.state.playing = false; }
  seek(beat) { this.send({ do: 'seek', beat }); this.state.beat = beat; this.at = performance.now(); }
  loop(range) { this.send({ loop: range }); }
  tap(track, note, pad, vel = 0.8, ms = 220) { this.start(); this.send({ do: 'on', track, note, vel, pad }); setTimeout(() => this.send({ do: 'off', track, note, pad }), ms); }
  on(track, note, vel = 0.8) { this.start(); this.send({ do: 'on', track, note, vel }); }
  off(track, note) { this.send({ do: 'off', track, note }); }
  /** where the music is right now, smoothed between reports */
  now(bpm) { const s = this.state; return s.playing ? s.beat + Math.min(0.15, (performance.now() - this.at) / 1000) * (bpm / 60) : s.beat; }

  // ── worker ──
  work(msg, onProgress) {
    if (!this.worker) {
      this.jobs = new Map(); this.nextJob = 1;
      try {
        this.worker = new Worker(new URL('./engine/listen.worker.js', import.meta.url), { type: 'module' });
        this.worker.onmessage = ({ data: d }) => { const j = this.jobs.get(d.id); if (!j) return; if ('progress' in d) { j.onProgress?.(d.progress); return; } this.jobs.delete(d.id); d.error ? j.no(new Error(d.error)) : j.yes(d.ok); };
        this.worker.onerror = (e) => { e.preventDefault?.(); this.worker = 'page'; const js = [...this.jobs.values()]; this.jobs.clear(); for (const j of js) this.onPage(j.msg).then(j.yes, j.no); };
      } catch { this.worker = 'page'; }
    }
    if (this.worker === 'page') return this.onPage(msg);
    return new Promise((yes, no) => { const id = this.nextJob++; this.jobs.set(id, { yes, no, onProgress, msg }); this.worker.postMessage({ ...msg, id, samples: this.samples }); });
  }
  async onPage(m) { // last resort, blocks for a moment
    await new Promise((r) => setTimeout(r, 30));
    const { listen, reportText } = await import('./engine/ears.js'), { render, toWav } = await import('./engine/engine.js');
    if (m.type === 'listen') { const r = listen(m.song, { from: m.from, to: m.to, samples: this.samples }); r.text = reportText(r); return r; }
    return toWav(render(m.song, { ...m, samples: this.samples }), m.bits || 24);
  }
  listen(song, range = {}, onProgress) { return this.work({ type: 'listen', song, ...range }, onProgress); }
  wav(song, range = {}, onProgress) { return this.work({ type: 'wav', song, ...range }, onProgress); }
}
