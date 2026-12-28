// The engine inside the browser's audio thread.
import { Engine } from './engine.js';
import { attach } from './remote.js';

registerProcessor('flow', class extends AudioWorkletProcessor {
  constructor() { super(); this.e = new Engine(sampleRate); this.tick = attach(this.e, this.port); }
  process(_, [out]) {
    const L = out[0], R = out[1] || out[0];
    this.e.process(L, R);
    this.tick(L.length);
    return true;
  }
});
