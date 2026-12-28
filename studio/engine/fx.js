// Effects. Each one lists its controls once; the knobs on screen, the checks on
// incoming edits and the docs Claude reads all come from that same list.
import { BLOCK, softclip, compile, instantiate, makeRng, mtof } from './lang.js';

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const db = (x) => Math.pow(10, x / 20);
const tidy = (x) => (Math.abs(x) < 1e-15 ? 0 : x || 0);

// num(default, min, max, unit, curve, doc)
const num = (d, min, max, unit = '', curve = 'lin', doc = '') => ({ d, min, max, unit, curve, doc });
const pick = (d, options, doc = '') => ({ d, options, doc });
const text = (d, doc = '') => ({ d, text: true, doc });
const MIX = (d) => num(d, 0, 1, '%', 'lin', 'dry to wet');

class Line { // delay line with interpolated reads
  constructor(len) { const n = 1 << Math.ceil(Math.log2(len + 4)); this.b = new Float32Array(n); this.m = n - 1; this.w = 0; }
  push(x) { this.w = (this.w + 1) & this.m; this.b[this.w] = x; }
  read(d) { const D = d | 0, f = d - D, b = this.b, m = this.m, w = this.w; const a = b[(w - D) & m]; return a + (b[(w - D - 1) & m] - a) * f; }
}
class Biquad { // RBJ shelves, bells and cuts; stereo
  constructor() { this.z = new Float64Array(4); this.set(1, 0, 0, 0, 0); }
  set(b0, b1, b2, a1, a2) { this.b0 = b0; this.b1 = b1; this.b2 = b2; this.a1 = a1; this.a2 = a2; }
  design(type, f, gain, q, sr) {
    const w = (TAU * clamp(f, 10, sr * 0.48)) / sr, c = Math.cos(w), s = Math.sin(w), A = Math.pow(10, gain / 40), al = s / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = b1; a2 = 1 - al / A; }
    else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else {
      const k = 2 * Math.sqrt(A) * al, hi = type === 'high' ? -1 : 1;
      b0 = A * (A + 1 - hi * (A - 1) * c + k); b1 = hi * 2 * A * (A - 1 - hi * (A + 1) * c); b2 = A * (A + 1 - hi * (A - 1) * c - k);
      a0 = A + 1 + hi * (A - 1) * c + k; a1 = hi * -2 * (A - 1 + hi * (A + 1) * c); a2 = A + 1 + hi * (A - 1) * c - k;
    }
    this.set(b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);
  }
  run(x, n, c) {
    const { b0, b1, b2, a1, a2, z } = this;
    let p = z[c * 2], q = z[c * 2 + 1];
    for (let i = 0; i < n; i++) { const v = x[i], y = b0 * v + p; p = b1 * v - a1 * y + q; q = b2 * v - a2 * y; x[i] = y; }
    z[c * 2] = tidy(p); z[c * 2 + 1] = tidy(q);
  }
}
const NOTE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const noteHz = (t) => { const m = /^([a-g])([#b]?)(-?\d)$/i.exec(t); return m ? mtof(NOTE[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] ? -1 : 0) + (Number(m[3]) + 1) * 12) : 0; };
const lfoSin = (p) => Math.sin(TAU * p);

// Each effect: fn(sr) returns process(L, R, n, p, ctx). p = current values.
export const FX = {
  eq: {
    label: 'EQ', doc: 'tone balance',
    params: { low: num(0, -18, 18, 'dB', 'lin', 'shelf at lowAt'), lowAt: num(120, 40, 500, 'Hz', 'log'), mid: num(0, -18, 18, 'dB', 'lin', 'bell at midAt'), midAt: num(900, 150, 7000, 'Hz', 'log'), q: num(0.9, 0.3, 6), high: num(0, -18, 18, 'dB', 'lin', 'shelf at highAt'), highAt: num(6000, 1500, 14000, 'Hz', 'log'), lowcut: num(10, 10, 1500, 'Hz', 'log', 'removes everything below'), highcut: num(20000, 300, 20000, 'Hz', 'log', 'removes everything above') },
    make(sr) {
      const b = Array.from({ length: 5 }, () => new Biquad()); let key = '';
      return (L, R, n, p) => {
        const k = `${p.low},${p.lowAt},${p.mid},${p.midAt},${p.q},${p.high},${p.highAt},${p.lowcut},${p.highcut}`;
        if (k !== key) { key = k; b[0].design('low', p.lowAt, p.low, 0.7, sr); b[1].design('peak', p.midAt, p.mid, p.q, sr); b[2].design('high', p.highAt, p.high, 0.7, sr); b[3].design('hp', p.lowcut, 0, 0.71, sr); b[4].design('lp', p.highcut, 0, 0.71, sr); }
        const on = [p.low, p.mid, p.high, p.lowcut > 11, p.highcut < 19500];
        for (let i = 0; i < 5; i++) if (on[i]) { b[i].run(L, n, 0); b[i].run(R, n, 1); }
      };
    },
  },
  filter: {
    label: 'Filter', doc: 'sweepable filter, optional LFO. Automate cut for build-ups',
    params: { mode: pick('lp', ['lp', 'hp', 'bp']), cut: num(1200, 30, 18000, 'Hz', 'log'), res: num(0.25, 0, 0.98), lfo: num(0, 0, 1, '', 'lin', 'LFO amount'), rate: num(4, 0.25, 32, 'beats', 'log', 'LFO length'), drive: num(1, 1, 8) },
    make(sr) {
      const s = new Float64Array(8); let ph = 0, cur = 0;
      return (L, R, n, p, ctx) => {
        ph = (ctx.beat / p.rate) % 1;
        const target = Math.log(clamp(p.cut, 20, 19000)) + lfoSin(ph) * p.lfo * 1.8;
        const from = cur || target; cur = target;
        const k = 2 - 1.95 * clamp(p.res, 0, 1), m = p.mode;
        for (let c = 0; c < 2; c++) {
          const x = c ? R : L;
          for (let a = 0; a < n; a += 16) {
            const g = Math.tan((Math.PI * clamp(Math.exp(from + ((target - from) * (a + 16)) / n), 15, sr * 0.46)) / sr), a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
            for (let st = 0; st < 2; st++) {
              const q = c * 4 + st * 2; let c1 = s[q], c2 = s[q + 1];
              for (let i = a, e = Math.min(n, a + 16); i < e; i++) {
                const v0 = st ? x[i] : p.drive > 1 ? softclip(x[i] * p.drive) / Math.sqrt(p.drive) : x[i], v3 = v0 - c2, v1 = a1 * c1 + a2 * v3, v2 = c2 + a2 * c1 + a3 * v3;
                c1 = 2 * v1 - c1; c2 = 2 * v2 - c2;
                x[i] = m === 'hp' ? v0 - k * v1 - v2 : m === 'bp' ? v1 * k : v2;
              }
              s[q] = tidy(c1); s[q + 1] = tidy(c2);
              if (m === 'bp') break;
            }
          }
        }
      };
    },
  },
  drive: {
    label: 'Drive', doc: 'saturation and distortion',
    params: { kind: pick('tube', ['tube', 'tape', 'clip', 'fold', 'fuzz']), amount: num(6, 0, 40, 'dB'), tone: num(9000, 500, 18000, 'Hz', 'log', 'darkens the result'), level: num(0, -18, 6, 'dB'), mix: MIX(1) },
    make(sr) {
      let zl = 0, zr = 0, tl = 0, tr = 0, dl = 0, dr = 0;
      const shape = {
        tube: (x) => { const b = x + 0.18; return softclip(b) - 0.1781; }, tape: (x) => x / Math.sqrt(1 + x * x), clip: (x) => clamp(x, -0.8, 0.8) * 1.1,
        fold: (x) => Math.sin(x * 1.4), fuzz: (x) => Math.sign(x) * (1 - Math.exp(-Math.abs(x) * 2.2)),
      };
      return (L, R, n, p) => {
        const g = db(p.amount), f = shape[p.kind] || shape.tube, k = 1 - Math.exp((-TAU * p.tone) / sr), out = db(p.level) / Math.pow(g, 0.55), m = p.mix;
        for (let i = 0; i < n; i++) {
          const a = L[i] * g, b = R[i] * g;
          const wl = (f(zl * 0.75 + a * 0.25) + f((zl + a) * 0.5) + f(zl * 0.25 + a * 0.75) + f(a)) * 0.25, wr = (f(zr * 0.75 + b * 0.25) + f((zr + b) * 0.5) + f(zr * 0.25 + b * 0.75) + f(b)) * 0.25;
          zl = a; zr = b;
          tl += (wl - tl) * k; tr += (wr - tr) * k;
          dl += (tl - dl) * 0.0006; dr += (tr - dr) * 0.0006; // DC block
          L[i] += ((tl - dl) * out - L[i]) * m; R[i] += ((tr - dr) * out - R[i]) * m;
        }
      };
    },
  },
  crush: {
    label: 'Crush', doc: 'lo-fi digital grit',
    params: { bits: num(8, 2, 16, 'bit'), rate: num(11000, 500, 44100, 'Hz', 'log'), mix: MIX(1) },
    make(sr) {
      let c = 0, a = 0, b = 0;
      return (L, R, n, p) => {
        const q = Math.pow(2, p.bits - 1), st = clamp(p.rate / sr, 0.001, 1);
        for (let i = 0; i < n; i++) { c += st; if (c >= 1) { c -= 1; a = Math.round(L[i] * q) / q; b = Math.round(R[i] * q) / q; } L[i] += (a - L[i]) * p.mix; R[i] += (b - R[i]) * p.mix; }
      };
    },
  },
  comp: {
    label: 'Compressor', doc: 'evens out level, adds punch or glue',
    params: { threshold: num(-18, -50, 0, 'dB'), ratio: num(3, 1, 20, ':1', 'log'), attack: num(10, 0.2, 100, 'ms', 'log'), release: num(120, 20, 1000, 'ms', 'log'), makeup: num(0, 0, 24, 'dB'), mix: MIX(1) },
    make(sr) {
      let e = 0;
      return (L, R, n, p, ctx) => {
        const a = 1 - Math.exp(-1000 / (p.attack * sr)), r = 1 - Math.exp(-1000 / (p.release * sr)), s = 1 - 1 / p.ratio, mk = p.makeup;
        for (let i = 0; i < n; i += 4) {
          let x = 0;
          for (let j = i; j < i + 4 && j < n; j++) x = Math.max(x, Math.abs(L[j]), Math.abs(R[j]));
          const lev = 20 * Math.log10(x + 1e-6), over = lev - p.threshold;
          const gr = over <= -3 ? 0 : over < 3 ? (s * (over + 3) * (over + 3)) / 12 : s * over;
          e += (gr - e) * (gr > e ? 1 - Math.pow(1 - a, 4) : 1 - Math.pow(1 - r, 4));
          const g = db(mk - e) * p.mix + 1 - p.mix;
          for (let j = i; j < i + 4 && j < n; j++) { L[j] *= g; R[j] *= g; }
        }
      };
    },
  },
  duck: {
    label: 'Duck', doc: 'sidechain pump: dips every time another track (or a drum in it) hits',
    params: { by: text('drums.kick', 'track id, or track.drum'), depth: num(0.7, 0, 1, '%'), release: num(0.4, 0.05, 2, 'beats', 'log', 'time to recover'), curve: num(1.6, 0.5, 4, '', 'log', 'higher = stays down longer') },
    make(sr) {
      let g = 1;
      return (L, R, n, p, ctx) => {
        const at = ctx.hits.get(p.by);
        const len = (p.release * 60 * sr) / ctx.bpm;
        for (let i = 0; i < n; i++) {
          const since = at === undefined ? 1e12 : ctx.now + i - at, x = since < 0 ? 1 : Math.min(1, since / len);
          const want = 1 - p.depth * (1 - Math.pow(x, p.curve));
          g += (want - g) * 0.012;
          L[i] *= g; R[i] *= g;
        }
      };
    },
  },
  punch: {
    label: 'Punch', doc: 'shapes the attack and tail of hits',
    params: { attack: num(4, -12, 12, 'dB'), tail: num(0, -12, 12, 'dB') },
    make(sr) {
      let f = 0, s = 0; const k = (t) => 1 - Math.exp(-1 / (t * sr)); const fa = k(0.0008), fr = k(0.06), sa = k(0.03), sr2 = k(0.25);
      return (L, R, n, p) => {
        for (let i = 0; i < n; i++) {
          const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
          f += (x - f) * (x > f ? fa : fr); s += (x - s) * (x > s ? sa : sr2);
          const d = clamp((f - s) / (s + f * 0.3 + 1e-5), -1, 1), g = db(d > 0 ? d * p.attack : -d * p.tail);
          L[i] *= g; R[i] *= g;
        }
      };
    },
  },
  chorus: {
    label: 'Chorus', doc: 'thickens and widens',
    params: { rate: num(0.6, 0.05, 6, 'Hz', 'log'), depth: num(0.4, 0, 1), mix: MIX(0.4) },
    make(sr) {
      const a = new Line(sr * 0.05), b = new Line(sr * 0.05); let ph = 0;
      return (L, R, n, p) => {
        const D = p.depth * 0.005 * sr, B = 0.012 * sr;
        let l1 = lfoSin(ph), l2 = lfoSin(ph + 0.33), l3 = lfoSin(ph + 0.25), l4 = lfoSin(ph + 0.6);
        ph = (ph + (p.rate * n) / sr) % 1;
        const m1 = lfoSin(ph), m2 = lfoSin(ph + 0.33), m3 = lfoSin(ph + 0.25), m4 = lfoSin(ph + 0.6), q = 1 / n;
        for (let i = 0; i < n; i++) {
          const t = i * q; a.push(L[i]); b.push(R[i]);
          const wl = (a.read(B + D * (l1 + (m1 - l1) * t)) + b.read(B * 1.4 + D * (l2 + (m2 - l2) * t))) * 0.72, wr = (b.read(B * 1.1 + D * (l3 + (m3 - l3) * t)) + a.read(B * 1.5 + D * (l4 + (m4 - l4) * t))) * 0.72;
          L[i] += (wl - L[i]) * p.mix; R[i] += (wr - R[i]) * p.mix;
        }
      };
    },
  },
  flanger: {
    label: 'Flanger', doc: 'jet sweep',
    params: { rate: num(8, 0.5, 64, 'beats', 'log'), depth: num(0.7, 0, 1), feedback: num(0.6, -0.95, 0.95), mix: MIX(0.5) },
    make(sr) {
      const a = new Line(sr * 0.03), b = new Line(sr * 0.03); let fl = 0, fr = 0;
      return (L, R, n, p, ctx) => {
        for (let i = 0; i < n; i++) {
          const ph = (ctx.beat + (i * ctx.bpm) / 60 / sr) / p.rate, d1 = (0.0006 + p.depth * 0.005 * (0.5 + 0.5 * lfoSin(ph))) * sr, d2 = (0.0006 + p.depth * 0.005 * (0.5 + 0.5 * lfoSin(ph + 0.2))) * sr;
          a.push(L[i] + fl * p.feedback); b.push(R[i] + fr * p.feedback);
          fl = a.read(d1); fr = b.read(d2);
          L[i] += (fl - L[i]) * p.mix; R[i] += (fr - R[i]) * p.mix;
        }
      };
    },
  },
  phaser: {
    label: 'Phaser', doc: 'swirling notches',
    params: { rate: num(4, 0.25, 64, 'beats', 'log'), depth: num(0.7, 0, 1), feedback: num(0.4, 0, 0.92), mix: MIX(0.5) },
    make(sr) {
      const z = new Float64Array(16); let f0 = 0, f1 = 0;
      return (L, R, n, p, ctx) => {
        for (let c = 0; c < 2; c++) {
          const x = c ? R : L; let fb = c ? f1 : f0;
          const fc = 300 * Math.pow(2, (0.5 + 0.5 * lfoSin(ctx.beat / p.rate + c * 0.12)) * p.depth * 4.2), t = Math.tan((Math.PI * Math.min(fc, sr * 0.4)) / sr), a = (t - 1) / (t + 1);
          for (let i = 0; i < n; i++) {
            let y = x[i] + fb * p.feedback;
            for (let s = c * 8; s < c * 8 + 6; s++) { const o = a * y + z[s]; z[s] = y - a * o; y = o; }
            fb = y; x[i] += ((x[i] + y) * 0.7 - x[i]) * p.mix;
          }
          if (c) f1 = tidy(fb); else f0 = tidy(fb);
        }
      };
    },
  },
  delay: {
    label: 'Delay', doc: 'tempo-synced echo',
    params: { time: num(0.75, 0.0625, 4, 'beats', 'log', '0.75 = dotted eighth'), feedback: num(0.4, 0, 0.98), pingpong: num(1, 0, 1, '%', 'lin', 'bounce side to side'), tone: num(4500, 300, 16000, 'Hz', 'log'), lowcut: num(200, 20, 2000, 'Hz', 'log'), wobble: num(0.1, 0, 1, '', 'lin', 'tape drift'), mix: MIX(0.25) },
    make(sr) {
      const a = new Line(sr * 5), b = new Line(sr * 5); let d = 0, tl = 0, tr = 0, hl = 0, hr = 0, ph = 0;
      return (L, R, n, p, ctx) => {
        const want = clamp((p.time * 60 * sr) / ctx.bpm, 32, sr * 4.9);
        if (!d || Math.abs(want - d) > sr) d = want;
        const k = 1 - Math.exp((-TAU * p.tone) / sr), h = 1 - Math.exp((-TAU * p.lowcut) / sr), pp = p.pingpong;
        for (let i = 0; i < n; i++) {
          d += (want - d) * 0.0002; ph += 0.7 / sr;
          const w = p.wobble * 0.0012 * sr * lfoSin(ph - Math.floor(ph)), el = a.read(d + w + 2), er = b.read(d - w * 0.7 + 2);
          tl += (el - tl) * k; tr += (er - tr) * k; hl += (tl - hl) * h; hr += (tr - hr) * h;
          const fl = softclip((tl - hl) * p.feedback), fr = softclip((tr - hr) * p.feedback), mono = (L[i] + R[i]) * 0.5;
          a.push(L[i] * (1 - pp) + mono * pp + fl * (1 - pp) + fr * pp); b.push(R[i] * (1 - pp) + fr * (1 - pp) + fl * pp);
          L[i] += (tl - hl - L[i]) * p.mix; R[i] += (tr - hr - R[i]) * p.mix;
        }
        ph -= Math.floor(ph);
      };
    },
  },
  reverb: {
    label: 'Reverb', doc: 'room to cathedral. shimmer adds an octave-up halo',
    params: { size: num(0.6, 0.05, 1), decay: num(2.2, 0.2, 30, 's', 'log'), damp: num(6000, 800, 16000, 'Hz', 'log', 'highs fade above this'), pre: num(15, 0, 200, 'ms'), lowcut: num(180, 20, 1000, 'Hz', 'log'), shimmer: num(0, 0, 1), mix: MIX(0.25) },
    make(sr) {
      const base = [1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797], N = 8, k = sr / 44100;
      const ln = base.map((b) => new Line(b * k * 2.2)), dA = [142, 107, 379, 277].map((b) => Math.floor(b * k)), dB = [151, 113, 367, 283].map((b) => Math.floor(b * k)), ap = dA.map((d) => new Line(d + 8)), apR = dB.map((d) => new Line(d + 8));
      const pre = new Line(sr * 0.25), preR = new Line(sr * 0.25), lp = new Float64Array(N), g = new Float64Array(N), len = new Float64Array(N), o = new Float64Array(N);
      const sh = new Line(sr * 0.2); let sp = 0, ph = 0, hl = 0, hr = 0, sf = 0;
      return (L, R, n, p) => {
        const size = 0.35 + p.size * 1.75;
        for (let i = 0; i < N; i++) { len[i] = Math.min(base[i] * k * size, ln[i].m - 40); g[i] = Math.pow(10, (-3 * len[i]) / (p.decay * sr)); }
        const dk = 1 - Math.exp((-TAU * p.damp) / sr), hk = 1 - Math.exp((-TAU * p.lowcut) / sr), pd = p.pre * 0.001 * sr + 1, win = sr * 0.07;
        ph = (ph + (0.5 * n) / sr) % 1;
        const m0 = lfoSin(ph) * 6 * k, m1 = lfoSin(ph + 0.3) * 6 * k;
        for (let i = 0; i < n; i++) {
          pre.push(L[i]); preR.push(R[i]);
          let x = pre.read(pd), y = preR.read(pd);
          hl += (x - hl) * hk; hr += (y - hr) * hk; x -= hl; y -= hr;
          for (let a = 0; a < 4; a++) {
            const q = a < 2 ? 0.72 : 0.6;
            const l = ap[a], m = apR[a];
            let v = l.b[(l.w - dA[a] + 1) & l.m], u = x - v * q; l.push(u); x = v + u * q;
            v = m.b[(m.w - dB[a] + 1) & m.m]; u = y - v * q; m.push(u); y = v + u * q;
          }
          if (p.shimmer > 0) { x += sf * p.shimmer * 0.55; y += sf * p.shimmer * 0.55; }
          let sum = 0;
          for (let j = 0; j < N; j++) { const r = ln[j].read(len[j] + (j === 0 ? m0 + 7 * k : j === 5 ? m1 + 7 * k : 0)); lp[j] += (r * g[j] - lp[j]) * dk; o[j] = lp[j]; sum += lp[j]; }
          sum *= 2 / N;
          for (let j = 0; j < N; j++) ln[j].push((j & 1 ? y : x) + o[j] - sum);
          const wl = (o[0] - o[2] + o[4] - o[6] + o[1] * 0.4) * 0.42, wr = (o[1] - o[3] + o[5] - o[7] + o[0] * 0.4) * 0.42;
          if (p.shimmer > 0) { // granular octave up
            sh.push((wl + wr) * 0.5); sp += 1; if (sp >= win) sp -= win;
            const a = sp, b = (sp + win / 2) % win;
            sf = sh.read(win - a + 1) * Math.sin((Math.PI * a) / win) + sh.read(win - b + 1) * Math.sin((Math.PI * b) / win);
          }
          L[i] += (wl - L[i]) * p.mix; R[i] += (wr - R[i]) * p.mix;
        }
        for (let j = 0; j < N; j++) lp[j] = tidy(lp[j]);
      };
    },
  },
  gate: {
    label: 'Rhythm gate', doc: 'chops the sound to a pattern',
    params: { pattern: text('x.xx.x.x', 'one bar, x = on, . = off, 1–9 = level'), depth: num(1, 0, 1, '%'), smooth: num(6, 1, 60, 'ms', 'log'), length: num(0.8, 0.1, 1, '%', 'lin', 'how long each step stays open') },
    make(sr) {
      let g = 1;
      return (L, R, n, p, ctx) => {
        const s = String(p.pattern).replace(/[\s|]/g, '') || 'x', k = 1 - Math.exp(-1000 / (p.smooth * sr));
        const x = (((ctx.beat / ctx.beats) % 1) + 1) % 1 * s.length, c = s[Math.floor(x)], v = c === '.' || c === '-' ? 0 : c >= '1' && c <= '9' ? c / 9 : 1, want = 1 - p.depth * (1 - (x % 1 < p.length ? v : 0));
        for (let i = 0; i < n; i++) { g += (want - g) * k; L[i] *= g; R[i] *= g; }
      };
    },
  },
  tremolo: {
    label: 'Tremolo', doc: 'volume or side-to-side movement',
    params: { rate: num(0.5, 0.0625, 16, 'beats', 'log'), depth: num(0.5, 0, 1), pan: num(0, 0, 1, '%', 'lin', '1 = auto-pan') },
    make(sr) {
      return (L, R, n, p, ctx) => {
        for (let i = 0; i < n; i++) { const b = (ctx.beat + (i * ctx.bpm) / 60 / sr) / p.rate; L[i] *= 1 - p.depth * (0.5 + 0.5 * lfoSin(b)); R[i] *= 1 - p.depth * (0.5 + 0.5 * lfoSin(b + p.pan * 0.5)); }
      };
    },
  },
  width: {
    label: 'Width', doc: 'stereo width; keeps the low end centred',
    params: { width: num(1.3, 0, 2.5), mono: num(120, 20, 500, 'Hz', 'log', 'mono below this') },
    make(sr) {
      let z = 0;
      return (L, R, n, p) => { const k = 1 - Math.exp((-TAU * p.mono) / sr); for (let i = 0; i < n; i++) { const m = (L[i] + R[i]) * 0.5; let s = (L[i] - R[i]) * 0.5; z += (s - z) * k; s = (s - z) * p.width; L[i] = m + s; R[i] = m - s; } };
    },
  },
  lofi: {
    label: 'Lo-fi', doc: 'worn tape and vinyl',
    params: { wow: num(0.3, 0, 1, '', 'lin', 'slow pitch drift'), flutter: num(0.2, 0, 1, '', 'lin', 'fast pitch shake'), crackle: num(0.2, 0, 1), hiss: num(0.1, 0, 1), age: num(0.4, 0, 1, '', 'lin', 'dulls the highs') },
    make(sr) {
      const a = new Line(sr * 0.06), b = new Line(sr * 0.06), r = makeRng(77); let p1 = 0, p2 = 0, tl = 0, tr = 0, c = 0, cl = 0, hs = 0, cp = 0, loud = 0;
      return (L, R, n, p) => {
        const k = 1 - Math.exp((-TAU * (16000 * Math.pow(0.16, p.age))) / sr);
        for (let i = 0; i < n; i++) {
          p1 += 0.55 / sr; p2 += 6.3 / sr;
          const d = 0.02 * sr + (p.wow * 0.0045 * lfoSin(p1) + p.wow * 0.0018 * lfoSin(p1 * 2.7) + p.flutter * 0.00022 * lfoSin(p2)) * sr;
          loud += (Math.min(1, Math.abs(L[i]) * 8) - loud) * 0.00003;
          a.push(L[i]); b.push(R[i]);
          tl += (a.read(d) - tl) * k; tr += (b.read(d) - tr) * k;
          if (r() < p.crackle * 0.00025) { c = (r() * 2 - 1) * (r() < 0.08 ? 0.35 : 0.09); cp = r(); }
          cl += (c - cl) * 0.45; c *= 0.72; hs += (r() * 2 - 1 - hs) * 0.6;
          const h = hs * p.hiss * 0.018 * (0.25 + loud);
          L[i] = tl + cl * cp * (0.3 + loud) + h; R[i] = tr + cl * (1 - cp) * (0.3 + loud) - h;
        }
        if (p1 > 1000) { p1 -= 1000; } p2 -= Math.floor(p2);
      };
    },
  },
  stutter: {
    label: 'Stutter', doc: 'repeats the last slice. Leave on at 0 and automate it for glitches and fills',
    params: { on: num(0, 0, 1, '', 'lin', 'above 0.5 repeats'), slice: num(0.25, 0.03125, 1, 'beats', 'log'), decay: num(0, 0, 1) },
    make(sr) {
      const a = new Line(sr * 3), b = new Line(sr * 3); let st = -1, len = 0;
      return (L, R, n, p, ctx) => {
        const on = p.on > 0.5;
        if (on && st < 0) { st = 0; len = Math.min(sr * 2.8, Math.round((p.slice * 60 * sr) / ctx.bpm)); } else if (!on) st = -1;
        for (let i = 0; i < n; i++) {
          if (st < 0) { a.push(L[i]); b.push(R[i]); continue; }
          const want = Math.min(sr * 2.8, Math.round((p.slice * 60 * sr) / ctx.bpm)), at = st % want; if (at === 0) len = want;
          const e = Math.min(1, at / 60, (len - at) / 60), g = e * Math.pow(1 - p.decay * 0.5, Math.floor(st / want));
          L[i] = a.read(len - at) * g; R[i] = b.read(len - at) * g; st++;
        }
      };
    },
  },
  fog: {
    label: 'Fog', doc: 'buries a sound: dull, smeared, saturated, drifting, like a tape of a tape',
    params: { amount: num(0.5, 0, 1, '%', 'lin', 'how deep it is buried'), smear: num(0.5, 0, 1, '%', 'lin', 'blurs the edges'), drift: num(0.4, 0, 1, '%', 'lin', 'unsteady pitch'), grit: num(0.3, 0, 1, '%'), mix: MIX(1) },
    make(sr) {
      const a = new Line(sr * 0.08), b = new Line(sr * 0.08), D = [0.0113, 0.0197, 0.0311, 0.0437].map((x) => Math.floor(x * sr)), pa = D.map((d) => new Line(d + 8)), pb = D.map((d) => new Line(Math.floor(d * 1.13) + 8)), r = makeRng(31);
      let l1 = 0, l2 = 0, r1 = 0, r2 = 0, t1 = 0, t2 = 0, w = 0, w2 = 0, hum = 0;
      return (L, R, n, p) => {
        const k = 1 - Math.exp((-TAU * 13000 * Math.pow(0.045, p.amount)) / sr), g = 1 + p.grit * 7, q = 0.35 + p.smear * 0.35, inv = 1 / Math.pow(g, 0.7);
        for (let i = 0; i < n; i++) {
          if (r() < 3.2 / sr) t1 = r() * 2 - 1; if (r() < 9 / sr) t2 = r() * 2 - 1;
          w += (t1 - w) * 0.00005; w2 += (t2 - w2) * 0.0003;
          const d = sr * (0.03 + p.drift * (w * 0.02 + w2 * 0.0012)); a.push(L[i]); b.push(R[i]);
          let x = a.read(d), y = b.read(d * 0.97);
          if (p.smear > 0) for (let j = 0; j < 4; j++) { const A = pa[j], B = pb[j], da = D[j], db2 = Math.floor(da * 1.13); let v = A.b[(A.w - da + 1) & A.m], u = x - v * q; A.push(u); x = v + u * q; v = B.b[(B.w - db2 + 1) & B.m]; u = y - v * q; B.push(u); y = v + u * q; }
          x = softclip(x * g + p.grit * 0.12) * inv; y = softclip(y * g + p.grit * 0.12) * inv;
          l1 += (x - l1) * k; l2 += (l1 - l2) * k; r1 += (y - r1) * k; r2 += (r1 - r2) * k; hum += ((l2 + r2) * 0.5 - hum) * 0.0008;
          L[i] += (l2 - hum - L[i]) * p.mix; R[i] += (r2 - hum - R[i]) * p.mix;
        }
      };
    },
  },
  reverse: {
    label: 'Reverse', doc: 'plays the last slice backwards, for ghosts and inhales',
    params: { time: num(1, 0.125, 4, 'beats', 'log'), mix: MIX(0.6) },
    make(sr) {
      const a = new Line(sr * 9), b = new Line(sr * 9);
      return (L, R, n, p, ctx) => {
        const len = clamp((p.time * 60 * sr) / ctx.bpm, 400, sr * 4), bs = ctx.bpm / 60 / sr;
        for (let i = 0; i < n; i++) {
          a.push(L[i]); b.push(R[i]);
          const x = ((ctx.beat + (ctx.playing ? i * bs : 0)) / p.time) % 1, g = Math.min(1, x * 12, (1 - x) * 12), d = x * len * 2 + 2;
          L[i] += (a.read(d) * g - L[i]) * p.mix; R[i] += (b.read(d) * g - R[i]) * p.mix;
        }
      };
    },
  },
  grains: {
    label: 'Grains', doc: 'shatters the sound into a cloud of small pieces, at the same pitch or shifted. freeze holds the moment',
    params: { size: num(140, 20, 600, 'ms', 'log'), rate: num(16, 2, 60, '/s', 'log'), pitch: num(0, -24, 24, 'st'), scatter: num(0.4, 0, 1, '%', 'lin', 'how far back it reaches'), sparkle: num(0, 0, 1, '%', 'lin', 'some grains an octave up'), freeze: num(0, 0, 1, '', 'lin', 'above 0.5 holds'), mix: MIX(0.5) },
    make(sr) {
      const a = new Line(sr * 4), b = new Line(sr * 4), G = 20, on = new Float64Array(G), len = new Float64Array(G), pos = new Float64Array(G), inc = new Float64Array(G), pl = new Float64Array(G), pr = new Float64Array(G), r = makeRng(97); let next = 0;
      return (L, R, n, p) => {
        const hold = p.freeze > 0.5, st = Math.pow(2, p.pitch / 12), nrm = 0.9 / Math.sqrt(Math.max(1, (p.rate * p.size) / 1000));
        for (let i = 0; i < n; i++) {
          if (!hold) { a.push(L[i]); b.push(R[i]); }
          if (--next <= 0) { next = (sr / p.rate) * (0.5 + r()); for (let g = 0; g < G; g++) if (on[g] <= 0) { len[g] = (p.size / 1000) * sr * (0.7 + 0.6 * r()); on[g] = len[g]; const sp = st * (r() < p.sparkle * 0.6 ? 2 : 1); inc[g] = (hold ? 0 : 1) - sp; pos[g] = Math.max(8, (sp - (hold ? 0 : 1)) * len[g] + 16) + r() * p.scatter * sr * 0.9; const pan = r() * 2 - 1; pl[g] = Math.min(1, 1 - pan); pr[g] = Math.min(1, 1 + pan); break; } }
          let x = 0, y = 0;
          for (let g = 0; g < G; g++) if (on[g] > 0) { const u = 1 - on[g] / len[g], w = Math.sin(Math.PI * u), q = clamp(pos[g], 1, sr * 3.9); x += a.read(q) * w * pl[g]; y += b.read(q) * w * pr[g]; pos[g] += inc[g]; on[g]--; }
          L[i] += (x * nrm - L[i]) * p.mix; R[i] += (y * nrm - R[i]) * p.mix;
        }
      };
    },
  },
  warp: {
    label: 'Tape stop', doc: 'speed of the tape. Automate speed from 1 down to 0 and everything sinks to a halt; below 1 for a moment gives a stumble',
    params: { speed: num(1, 0, 1, '%') },
    make(sr) {
      const a = new Line(sr * 12), b = new Line(sr * 12); let d = 2, g = 1, sp = 1;
      return (L, R, n, p) => {
        for (let i = 0; i < n; i++) {
          a.push(L[i]); b.push(R[i]); sp += (p.speed - sp) * 0.001;
          if (sp > 0.995 && d > 2.5) { g -= 0.002; if (g <= 0) { d = 2; g = 0; } } else { g = Math.min(1, g + 0.002); if (sp <= 0.995) d = Math.min(d + 1 - sp, sr * 11.8); }
          const f = g * (sp < 0.12 ? sp / 0.12 : 1); L[i] = a.read(d) * f; R[i] = b.read(d) * f;
        }
      };
    },
  },
  resonate: {
    label: 'Resonate', doc: 'makes anything ring in a chord: put it on drums or noise and they start to sing',
    params: { notes: text('F#2 C#3 A3 E4', 'pitches to ring'), decay: num(1.5, 0.05, 10, 's', 'log'), damp: num(0.35, 0, 0.95), mix: MIX(0.4) },
    make(sr) {
      const N = 6, ln = Array.from({ length: N * 2 }, () => new Line(sr / 25)), z = new Float64Array(N * 2); let key = '', fr = [];
      return (L, R, n, p) => {
        if (p.notes !== key) { key = p.notes; fr = String(key).trim().split(/[\s+,]+/).map(noteHz).filter((x) => x > 28).slice(0, N); }
        const c = 1 - p.damp * 0.9, amp = 0.5 / Math.sqrt(fr.length || 1);
        for (let i = 0; i < n; i++) {
          let x = 0, y = 0;
          for (let j = 0; j < fr.length; j++) { const f = fr[j], g = Math.pow(10, -3 / (f * p.decay)), A = ln[j * 2], B = ln[j * 2 + 1], dl = sr / f - (1 - c) / c; z[j * 2] += (A.read(dl) - z[j * 2]) * c; z[j * 2 + 1] += (B.read(dl * 1.002) - z[j * 2 + 1]) * c; A.push(L[i] * 0.4 + z[j * 2] * g); B.push(R[i] * 0.4 + z[j * 2 + 1] * g); x += z[j * 2]; y += z[j * 2 + 1]; }
          L[i] += (x * amp - L[i]) * p.mix; R[i] += (y * amp - R[i]) * p.mix;
        }
        for (let j = 0; j < N * 2; j++) z[j] = tidy(z[j]);
      };
    },
  },
  dense: {
    label: 'Density', doc: 'three-band squeeze that lifts everything quiet. Fullness and shine, hyped at 1',
    params: { amount: num(0.4, 0, 1, '%'), low: num(0, -12, 12, 'dB'), mid: num(0, -12, 12, 'dB'), high: num(0, -12, 12, 'dB') },
    make(sr) {
      const kl = 1 - Math.exp((-TAU * 180) / sr), kh = 1 - Math.exp((-TAU * 2800) / sr), z = new Float64Array(8), e = [0, 0, 0], G = [1, 1, 1], at = 1 - Math.exp(-4 / (0.004 * sr)), re = 1 - Math.exp(-4 / (0.09 * sr)), bL = new Float32Array(BLOCK * 3), bR = new Float32Array(BLOCK * 3);
      return (L, R, n, p) => {
        for (let i = 0; i < n; i++) { z[0] += (L[i] - z[0]) * kl; z[1] += (z[0] - z[1]) * kl; z[2] += (R[i] - z[2]) * kl; z[3] += (z[2] - z[3]) * kl; const hl = L[i] - z[1], hr = R[i] - z[3]; z[4] += (hl - z[4]) * kh; z[5] += (hr - z[5]) * kh; bL[i] = z[1]; bR[i] = z[3]; bL[BLOCK + i] = z[4]; bR[BLOCK + i] = z[5]; bL[2 * BLOCK + i] = hl - z[4]; bR[2 * BLOCK + i] = hr - z[5]; }
        for (let b = 0; b < 3; b++) {
          const o = b * BLOCK, tr = b === 0 ? 0.22 : b === 1 ? 0.16 : 0.07, mk = db(b === 0 ? p.low : b === 1 ? p.mid : p.high);
          for (let i = 0; i < n; i += 4) { let x = 0; for (let j = i; j < i + 4 && j < n; j++) x = Math.max(x, Math.abs(bL[o + j]), Math.abs(bR[o + j])); e[b] += (x - e[b]) * (x > e[b] ? at : re); const lv = Math.max(e[b], 1e-4), up = lv < tr ? Math.pow(tr / lv, 0.45) : Math.pow(tr / lv, 0.65), want = 1 + (Math.min(up, 5) - 1) * p.amount * (lv < 0.002 ? lv / 0.002 : 1); G[b] += (want - G[b]) * 0.05; const g = G[b] * mk; for (let j = i; j < i + 4 && j < n; j++) { bL[o + j] *= g; bR[o + j] *= g; } }
        }
        for (let i = 0; i < n; i++) { L[i] = bL[i] + bL[BLOCK + i] + bL[2 * BLOCK + i]; R[i] = bR[i] + bR[BLOCK + i] + bR[2 * BLOCK + i]; }
      };
    },
  },
  glitch: {
    label: 'Glitch', doc: 'now and then repeats, reverses or drops a slice. Always the same way at the same place in the song',
    params: { chance: num(0.25, 0, 1, '%'), slice: num(0.5, 0.0625, 2, 'beats', 'log'), mix: MIX(1) },
    make(sr) {
      const a = new Line(sr * 5), b = new Line(sr * 5); let cell = -1, kind = 0, g = 1;
      return (L, R, n, p, ctx) => {
        const len = Math.min(sr * 2, (p.slice * 60 * sr) / ctx.bpm), c = Math.floor(ctx.beat / p.slice + 1e-6);
        if (c !== cell) { cell = c; const r = makeRng(c * 131 + 17); r(); r(); const x = r(); kind = x < p.chance ? 1 + Math.floor(r() * 4) : 0; }
        const at0 = (ctx.beat / p.slice - c) * len;
        for (let i = 0; i < n; i++) {
          a.push(L[i]); b.push(R[i]); if (!kind) continue;
          const at = Math.min(len, at0 + (ctx.playing ? i : 0)), q = kind === 1 ? len / 2 : kind === 2 ? len / 4 : len; let d;
          if (kind <= 2) d = at < q ? 0 : at - (at % q); else if (kind === 3) d = at * 2; else d = 0;
          const e = kind === 4 ? Math.max(0, 1 - at / (len * 0.3)) : Math.min(1, (at % q) / 80 + 0.02, (q - (at % q)) / 80); g += (e - g) * 0.3;
          L[i] += (a.read(d) * g - L[i]) * p.mix; R[i] += (b.read(d) * g - R[i]) * p.mix;
        }
      };
    },
  },
  pitch: {
    label: 'Pitch', doc: 'shifts incoming sound',
    params: { semitones: num(12, -24, 24, 'st'), mix: MIX(0.5) },
    make(sr) {
      const a = new Line(sr * 0.2), b = new Line(sr * 0.2), w = sr * 0.06; let ph = 0;
      return (L, R, n, p) => {
        const st = 1 - Math.pow(2, p.semitones / 12);
        for (let i = 0; i < n; i++) {
          a.push(L[i]); b.push(R[i]); ph += st / w; ph -= Math.floor(ph);
          const q = (ph + 0.5) % 1, g1 = Math.sin(Math.PI * ph), g2 = Math.sin(Math.PI * q), d1 = ph * w + 1, d2 = q * w + 1;
          L[i] += (a.read(d1) * g1 + a.read(d2) * g2 - L[i]) * p.mix; R[i] += (b.read(d1) * g1 + b.read(d2) * g2 - R[i]) * p.mix;
        }
      };
    },
  },
  ring: {
    label: 'Ring mod', doc: 'metallic, robotic',
    params: { freq: num(220, 1, 4000, 'Hz', 'log'), mix: MIX(0.5) },
    make(sr) { let ph = 0; return (L, R, n, p) => { for (let i = 0; i < n; i++) { ph += p.freq / sr; ph -= Math.floor(ph); const m = 1 - p.mix + p.mix * lfoSin(ph); L[i] *= m; R[i] *= m; } }; },
  },
  gain: { label: 'Gain', doc: 'plain level', params: { gain: num(0, -40, 24, 'dB') }, make() { return (L, R, n, p) => { const g = db(p.gain); for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; } }; } },
  custom: {
    label: 'Custom', doc: "your own effect in the patch language. Use the variable in, e.g. code: 'out = formant(in, 2+2*lfo(bps/4))*2'. Its knobs go in knobs",
    params: { code: text('out = in', 'patch code using in'), mix: MIX(1) },
    make(sr) {
      let key = null, inst = null;
      return (L, R, n, p, ctx) => {
        const kn = p.knobs || {}, k = p.code + '|' + Object.keys(kn).join();
        if (k !== key) { key = k; try { inst = instantiate(compile(p.code, kn), { sr, rng: makeRng(5), samples: ctx.samples }, kn); inst.vars.gate.setK(1); inst.vars.f.setK(220); inst.vars.vel.setK(1); inst.t = 0; } catch { inst = null; } }
        if (!inst) return;
        const v = inst.vars;
        v.in.L.set(L.subarray(0, n)); v.in.R.set(R.subarray(0, n)); v.bpm.setK(ctx.bpm); v.bps.setK(ctx.bpm / 60); v.t.setK(inst.t += n / sr); v.beat.L.set(ctx.beatBuf);
        for (const q in kn) inst.knobs[q]?.setK(Number(kn[q]) || 0);
        inst.run(n);
        const o = inst.out;
        for (let i = 0; i < n; i++) { const a = o.L[i], b = o.R[i]; L[i] += ((Number.isFinite(a) ? clamp(a, -8, 8) : 0) - L[i]) * p.mix; R[i] += ((Number.isFinite(b) ? clamp(b, -8, 8) : 0) - R[i]) * p.mix; }
      };
    },
  },
};

export class Limiter { // always last on the master; look-ahead, never lets a peak past the ceiling
  constructor(sr) { this.d = Math.round(sr * 0.003); this.a = new Line(this.d + 4); this.b = new Line(this.d + 4); this.g = 1; this.hold = 0; this.peak = 0; this.rel = 1 - Math.exp(-1 / (sr * 0.09)); this.att = 1 - Math.exp(-1 / (sr * 0.0007)); this.ceil = db(-1); this.reduction = 0; }
  run(L, R, n) {
    let { g, hold, peak } = this; const { d, a, b, ceil, rel, att } = this;
    let low = 1;
    for (let i = 0; i < n; i++) {
      const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (x >= peak) { peak = x; hold = d; } else if (hold > 0) hold--; else peak += (x - peak) * rel;
      const want = peak > ceil ? ceil / peak : 1;
      g += (want - g) * (want < g ? att : rel);
      a.push(L[i]); b.push(R[i]);
      L[i] = clamp(a.read(d) * g, -ceil, ceil); R[i] = clamp(b.read(d) * g, -ceil, ceil);
      if (g < low) low = g;
    }
    this.g = g; this.hold = hold; this.peak = tidy(peak); this.reduction = -20 * Math.log10(low);
  }
}

export function fxDefaults(type) {
  const o = {};
  for (const [k, s] of Object.entries(FX[type]?.params || {})) o[k] = s.d;
  return o;
}
export function fxDocs() {
  return Object.entries(FX).map(([t, d]) => `${t}: ${d.doc}. ${Object.entries(d.params).map(([k, s]) => (s.options ? `${k}=${s.d} (${s.options.join('|')})` : s.text ? `${k}='${s.d}'${s.doc ? ` (${s.doc})` : ''}` : `${k}=${s.d} [${s.min}..${s.max}${s.unit && s.unit !== '%' ? ' ' + s.unit : ''}]${s.doc && k !== 'mix' ? ` (${s.doc})` : ''}`)).join(', ')}`).join('\n');
}
