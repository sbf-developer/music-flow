// The engine inside the browser's audio thread.
import { attach } from './remote.js';

registerProcessor('flow', class extends AudioWorkletProcessor {
  constructor() { super(); this.run = attach(sampleRate, this.port); }
  process(_, [out]) { this.run(out[0], out[1] || out[0]); return true; }
});
