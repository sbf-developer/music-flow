// The patch language. Every sound in Music Flow is a few lines of text like
//
//   env = adsr(.005, .3, .4, .2)
//   osc = saw(f, voices=5, detune=14) + square(f/2)*.4
//   out = ladder(osc, 200 + env*3000*Bite, .3) * env
//
// compiled to a graph of small DSP nodes that run in 64-sample blocks.
// There is no eval: patches are data, so a song can be shared safely.

export const BLOCK = 64;
const TAU = Math.PI * 2;

// ───────────────────────────── tables ─────────────────────────────
const TSIZE = 2048;
const SINE = new Float32Array(TSIZE + 1);
for (let i = 0; i <= TSIZE; i++) SINE[i] = Math.sin((TAU * i) / TSIZE);

// Band-limited copies of a waveform, two per octave, so high notes never alias.
function mips(amp, maxH = 1024) {
  const acc = new Float64Array(TSIZE), out = [], steps = [];
  for (let h = 1; h < maxH; h *= Math.SQRT2) if (steps.at(-1) !== Math.floor(h)) steps.push(Math.floor(h));
  steps.push(maxH);
  let done = 0;
  for (const H of steps) {
    for (let h = done + 1; h <= H; h++) {
      const a = amp(h);
      if (!a) continue;
      for (let i = 0, p = 0; i < TSIZE; i++, p = (p + h) & (TSIZE - 1)) acc[i] += a * SINE[p];
    }
    done = H;
    const t = new Float32Array(TSIZE + 1);
    t.set(acc);
    t[TSIZE] = t[0];
    out.push(t);
  }
  return { tables: out, steps };
}
const waveCache = new Map();
const cached = (key, make) => {
  let w = waveCache.get(key);
  if (!w) {
    if (waveCache.size > 200) waveCache.clear();
    waveCache.set(key, (w = make()));
  }
  return w;
};
const WAVES = {
  sine: () => cached('sine', () => mips((h) => (h === 1 ? 1 : 0), 1)),
  saw: () => cached('saw', () => mips((h) => 2 / (Math.PI * h))),
  square: () => cached('square', () => mips((h) => (h % 2 ? 4 / (Math.PI * h) : 0))),
  tri: () => cached('tri', () => mips((h) => (h % 2 ? ((h % 4 === 1 ? 1 : -1) * 8) / (Math.PI * Math.PI * h * h) : 0), 256)),
};
const partialsWave = (txt) =>
  cached('p:' + txt, () => {
    const a = nums(txt);
    const sum = a.reduce((s, x) => s + Math.abs(x), 0) || 1;
    return mips((h) => (a[h - 1] || 0) / Math.sqrt(sum), Math.max(1, a.length));
  });
const pickTable = (w, inc) => {
  const H = 0.5 / Math.max(1e-7, Math.abs(inc));
  const s = w.steps;
  let i = s.length - 1;
  while (i > 0 && s[i] > H) i--;
  return w.tables[i];
};

export const nums = (t) => String(t).trim().split(/[\s,]+/).filter(Boolean).map(Number).map((x) => (Number.isFinite(x) ? x : 0));
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const softclip = (x) => (x > 3 ? 1 : x < -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x));
export const mtof = (n) => 440 * Math.pow(2, (n - 69) / 12);

export function makeRng(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

// ───────────────────────────── node base ─────────────────────────────
// L and R always hold a full block. k = constant across the block (value in v).
// Mono nodes share one array for both sides.
class Node {
  constructor(stereo = false) {
    this.L = new Float32Array(BLOCK);
    this.R = stereo ? new Float32Array(BLOCK) : this.L;
    this.st = stereo;
    this.k = false;
    this.v = 0;
  }
  setK(v) {
    if (v !== this.v) { this.v = v; this.L.fill(v); }
  }
  reset() {}
  run() {}
}
class Const extends Node {
  constructor(v) { super(); this.k = true; this.v = 0; this.setK(v); }
}
class Var extends Node {
  constructor() { super(); this.k = true; }
}
class Bin extends Node {
  constructor(op, a, b) {
    super(a.st || b.st);
    this.op = op; this.a = a; this.b = b;
    this.k = a.k && b.k;
  }
  run(n) {
    const { a, b, op } = this;
    if (this.k) { this.setK(BIN[op](a.v, b.v)); return; }
    this.side(a.L, b.L, this.L, n);
    if (this.st) this.side(a.R, b.R, this.R, n);
  }
  side(x, y, o, n) {
    switch (this.op) {
      case '+': for (let i = 0; i < n; i++) o[i] = x[i] + y[i]; break;
      case '-': for (let i = 0; i < n; i++) o[i] = x[i] - y[i]; break;
      case '*': for (let i = 0; i < n; i++) o[i] = x[i] * y[i]; break;
      case '/': for (let i = 0; i < n; i++) o[i] = y[i] === 0 ? 0 : x[i] / y[i]; break;
      default: { const f = BIN[this.op]; for (let i = 0; i < n; i++) o[i] = f(x[i], y[i]); }
    }
  }
}
const BIN = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => (b === 0 ? 0 : a / b),
  '%': (a, b) => (b === 0 ? 0 : a - b * Math.floor(a / b)),
  '^': (a, b) => { const r = Math.pow(Math.max(0, a), b); return Number.isFinite(r) ? r : 0; },
  '<': (a, b) => (a < b ? 1 : 0), '>': (a, b) => (a > b ? 1 : 0),
  min: Math.min, max: Math.max,
};
class Fn1 extends Node {
  constructor(fn, a) { super(a.st); this.fn = fn; this.a = a; this.k = a.k; }
  run(n) {
    const { fn, a } = this;
    if (this.k) { this.setK(fn(a.v)); return; }
    for (let i = 0; i < n; i++) this.L[i] = fn(a.L[i]);
    if (this.st) for (let i = 0; i < n; i++) this.R[i] = fn(a.R[i]);
  }
}
const FN1 = {
  abs: Math.abs, floor: Math.floor, tanh: softclip, sign: Math.sign, sqrt: (x) => Math.sqrt(Math.max(0, x)),
  exp: (x) => Math.exp(Math.min(20, x)), db: (x) => Math.pow(10, Math.min(60, x) / 20), mtof: (x) => mtof(Math.min(200, x)),
  semi: (x) => Math.pow(2, clamp(x, -120, 120) / 12), frac: (x) => x - Math.floor(x), uni: (x) => x * 0.5 + 0.5,
};

// ───────────────────────────── oscillators ─────────────────────────────
class Osc extends Node {
  constructor(ctx, [f, pm, det], o, wave) {
    const nv = clamp(Math.round(o.voices || 1), 1, 16);
    super(nv > 1 && o.spread > 0);
    Object.assign(this, { ctx, f, pm, det, wave, nv, ld: NaN });
    this.hasPm = !(pm.k && pm instanceof Const && pm.v === 0);
    this.ph = new Float64Array(nv);
    this.ratio = new Float64Array(nv);
    this.gl = new Float64Array(nv);
    this.gr = new Float64Array(nv);
    this.startPhase = o.phase;
    for (let i = 0; i < nv; i++) {
      const x = this.at(i);
      const pan = clamp((i % 2 ? 1 : -1) * Math.abs(x) * o.spread * (i === nv >> 1 && nv % 2 ? 0 : 1), -1, 1);
      const g = 1 / Math.sqrt(nv), a = ((pan + 1) * Math.PI) / 4;
      this.gl[i] = this.st ? g * Math.cos(a) * Math.SQRT2 : g;
      this.gr[i] = this.st ? g * Math.sin(a) * Math.SQRT2 : g;
    }
    this.reset();
  }
  at(i) { return this.nv > 1 ? (2 * i) / (this.nv - 1) - 1 : 0; }
  reset() {
    for (let i = 0; i < this.nv; i++) this.ph[i] = this.startPhase >= 0 ? this.startPhase % 1 : this.nv > 1 ? this.ctx.rng() : 0;
  }
  run(n) {
    const { L, R, f, st, hasPm, nv } = this, isr = 1 / this.ctx.sr, fL = f.L, pm = this.pm.L;
    L.fill(0);
    if (st) R.fill(0);
    if (this.det.L[0] !== this.ld) { // detune may be moved by a knob
      this.ld = this.det.L[0];
      for (let i = 0; i < nv; i++) { const x = this.at(i); this.ratio[i] = Math.pow(2, (this.ld * Math.sign(x) * Math.pow(Math.abs(x), 1.25)) / 1200); }
    }
    let top = Math.abs(fL[0]);
    if (!f.k) for (let i = 8; i < n; i += 8) { const x = Math.abs(fL[i]); if (x > top) top = x; }
    for (let v = 0; v < nv; v++) {
      const r = this.ratio[v] * isr, gl = this.gl[v], gr = this.gr[v];
      const T = pickTable(this.wave, top * r);
      let p = this.ph[v];
      if (f.k && !hasPm) {
        // whole-number phase: wraps by itself, much faster than floats
        let u = (p * 4294967296) >>> 0;
        const inc = Math.round(fL[0] * r * 4294967296) | 0;
        if (st) for (let i = 0; i < n; i++) { const j = u >>> 21, a = T[j], y = a + (T[j + 1] - a) * ((u & 2097151) * 4.76837158203125e-7); L[i] += y * gl; R[i] += y * gr; u = (u + inc) >>> 0; }
        else for (let i = 0; i < n; i++) { const j = u >>> 21, a = T[j]; L[i] += (a + (T[j + 1] - a) * ((u & 2097151) * 4.76837158203125e-7)) * gl; u = (u + inc) >>> 0; }
        p = u / 4294967296;
      } else {
        for (let i = 0; i < n; i++) {
          let q = p;
          if (hasPm) { q += pm[i] * 0.15915494309189535; q -= Math.floor(q); }
          const x = q * TSIZE, j = x | 0, y = T[j] + (T[j + 1] - T[j]) * (x - j);
          L[i] += y * gl;
          if (st) R[i] += y * gr;
          p += fL[i] * r;
          if (p >= 1 || p < 0) p -= Math.floor(p);
        }
      }
      this.ph[v] = p;
    }
  }
}
class Pulse extends Node { // two band-limited saws, offset by the width
  constructor(ctx, [f, w], o) { super(); Object.assign(this, { ctx, f, w, wave: WAVES.saw(), phase0: Math.max(0, o.phase) }); this.reset(); }
  reset() { this.p = this.phase0 % 1; }
  run(n) {
    const { L, ctx } = this, f = this.f.L, w = this.w.L, isr = 1 / ctx.sr;
    const T = pickTable(this.wave, Math.max(f[0], f[n - 1]) * isr);
    let p = this.p;
    for (let i = 0; i < n; i++) {
      let q = p + clamp(w[i], 0.02, 0.98);
      if (q >= 1) q -= 1;
      const a = p * TSIZE, b = q * TSIZE, ia = a | 0, ib = b | 0;
      L[i] = T[ia] + (T[ia + 1] - T[ia]) * (a - ia) - (T[ib] + (T[ib + 1] - T[ib]) * (b - ib));
      p += f[i] * isr;
      if (p >= 1 || p < 0) p -= Math.floor(p);
    }
    this.p = p;
  }
}
class Sync extends Node { // hard-synced saw with a smoothed reset
  constructor(ctx, [f, ratio]) { super(); Object.assign(this, { ctx, f, ratio }); this.reset(); }
  reset() { this.p = 0; }
  run(n) {
    const { L } = this, f = this.f.L, r = this.ratio.L, isr = 1 / this.ctx.sr;
    let p = this.p;
    for (let i = 0; i < n; i++) {
      const inc = f[i] * isr, rr = Math.max(1, r[i]);
      let q = p * rr;
      q -= Math.floor(q);
      const qi = inc * rr;
      let y = 2 * q - 1;
      if (q < qi) { const t = q / qi; y -= t + t - t * t - 1; } else if (q > 1 - qi) { const t = (q - 1) / qi; y -= t * t + t + t + 1; }
      const e = 2 * rr * 1 - 2 * Math.floor(rr) - 1; // value just before the reset
      if (p < inc) { const t = p / inc; y += (e + 1) * 0.5 * (1 - t) * (1 - t); }
      L[i] = y;
      p += inc;
      p -= Math.floor(p);
    }
    this.p = p;
  }
}
class Noise extends Node {
  constructor(ctx, a, o, pink) { super(o.stereo > 0); this.ctx = ctx; this.pink = pink; this.s = new Float64Array(6); this.x = 1; this.reset(); }
  reset() { this.x = (this.ctx.rng() * 4294967295) >>> 0 || 7; this.s.fill(0); }
  side(o, n, k) {
    let x = this.x;
    const s = this.s;
    for (let i = 0; i < n; i++) {
      x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
      const w = x / 2147483648;
      if (this.pink) {
        s[k] = 0.99765 * s[k] + w * 0.099046;
        s[k + 1] = 0.963 * s[k + 1] + w * 0.2965164;
        s[k + 2] = 0.57 * s[k + 2] + w * 1.0526913;
        o[i] = (s[k] + s[k + 1] + s[k + 2] + w * 0.1848) * 0.35;
      } else o[i] = w;
    }
    this.x = x || 7;
  }
  run(n) { this.side(this.L, n, 0); if (this.st) this.side(this.R, n, 3); }
}
class Dust extends Node {
  constructor(ctx, [rate]) { super(); this.ctx = ctx; this.rate = rate; }
  run(n) { const p = this.rate.L[0] / this.ctx.sr, r = this.ctx.rng; for (let i = 0; i < n; i++) this.L[i] = r() < p ? r() * 2 - 1 : 0; }
}
class Lfo extends Node {
  constructor(ctx, [rate], o) { super(); Object.assign(this, { ctx, rate, shape: o.shape, p0: o.phase }); this.reset(); }
  reset() { this.p = this.p0 < 0 ? this.ctx.rng() : this.p0 % 1; this.a = this.ctx.rng() * 2 - 1; this.b = this.ctx.rng() * 2 - 1; }
  run(n) {
    const { L, shape } = this, r = this.rate.L, isr = 1 / this.ctx.sr;
    let p = this.p;
    for (let i = 0; i < n; i++) {
      let y;
      switch (shape) {
        case 'tri': y = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4; break;
        case 'saw': y = 2 * p - 1; break;
        case 'ramp': y = 1 - 2 * p; break;
        case 'square': y = p < 0.5 ? 1 : -1; break;
        case 'random': y = this.b; break;
        case 'smooth': { const t = p * p * (3 - 2 * p); y = this.a + (this.b - this.a) * t; break; }
        default: { const x = p * TSIZE, j = x | 0; y = SINE[j]; }
      }
      L[i] = y;
      p += r[i] * isr;
      if (p >= 1 || p < 0) { p -= Math.floor(p); this.a = this.b; this.b = this.ctx.rng() * 2 - 1; }
    }
    this.p = p;
  }
}
class Rand extends Node {
  constructor(ctx, [lo, hi]) { super(); this.k = true; Object.assign(this, { ctx, lo, hi }); this.reset(); }
  reset() { this.x = this.ctx.rng(); }
  run() { this.setK(this.lo.v + (this.hi.v - this.lo.v) * this.x); }
}

// ───────────────────────────── envelopes ─────────────────────────────
class Adsr extends Node {
  constructor(ctx, a) { super(); this.ctx = ctx; this.a = a; this.reset(); }
  reset() { this.l = 0; this.stage = 0; }
  run(n) {
    const { L, ctx } = this, [A, D, S, Rl] = this.a, sr = ctx.sr;
    if (ctx.gate.v > 0) { if (this.stage === 2) this.stage = 0; } else this.stage = 2;
    const ai = 1 / Math.max(1, A.v * sr), dk = 1 - Math.exp(-4 / Math.max(1, D.v * sr)), rk = 1 - Math.exp(-5 / Math.max(1, Rl.v * sr));
    const s = clamp(S.v, 0, 1);
    let l = this.l;
    for (let i = 0; i < n; i++) {
      if (this.stage === 0) { l += ai; if (l >= 1) { l = 1; this.stage = 1; } }
      else if (this.stage === 1) l += (s - l) * dk;
      else l -= l * rk;
      L[i] = l;
    }
    this.l = l < 1e-6 ? 0 : l;
  }
}
class Perc extends Node {
  constructor(ctx, [a, d]) { super(); Object.assign(this, { ctx, a, d }); this.reset(); }
  reset() { this.i = 0; this.l = 1; }
  run(n) {
    const { L } = this, sr = this.ctx.sr, an = this.a.v * sr, m = Math.exp(-6.9 / Math.max(1, this.d.v * sr));
    let { i, l } = this;
    for (let j = 0; j < n; j++, i++) {
      if (i < an) L[j] = i / an;
      else { L[j] = l; l *= m; }
    }
    this.i = i; this.l = l < 1e-7 ? 0 : l;
  }
}
class Points extends Node {
  constructor(ctx, a, o) { super(); this.ctx = ctx; this.pts = nums(o.points); this.reset(); }
  reset() { this.t = 0; this.j = 0; }
  run(n) {
    const p = this.pts, dt = 1 / this.ctx.sr, last = p.length - 2;
    for (let i = 0; i < n; i++, this.t += dt) {
      while (this.j < last && this.t >= p[this.j + 2]) this.j += 2;
      const j = this.j;
      if (j >= last) this.L[i] = p[last + 1] ?? 0;
      else { const x = clamp((this.t - p[j]) / Math.max(1e-6, p[j + 2] - p[j]), 0, 1); this.L[i] = p[j + 1] + (p[j + 3] - p[j + 1]) * x; }
    }
  }
}
class Slew extends Node { // smooths steps
  constructor(ctx, [x, t]) { super(); Object.assign(this, { ctx, x, t }); this.reset(); }
  reset() { this.y = null; }
  run(n) {
    const k = 1 - Math.exp(-1 / Math.max(1, this.t.v * this.ctx.sr));
    if (this.y === null) this.y = this.x.L[0];
    for (let i = 0; i < n; i++) this.L[i] = this.y += (this.x.L[i] - this.y) * k;
  }
}

// ───────────────────────────── filters ─────────────────────────────
class Svf extends Node {
  constructor(ctx, [x, cut, res, gain], o, mode, poles = 1) {
    super(x.st);
    Object.assign(this, { ctx, x, cut, res, gain, mode, poles });
    this.s = new Float64Array(8);
  }
  reset() { this.s.fill(0); }
  run(n) {
    this.side(this.x.L, this.L, 0, n);
    if (this.st) this.side(this.x.R, this.R, 4, n);
  }
  side(x, o, z, n) {
    const { cut, mode, poles, s } = this, sr = this.ctx.sr, step = cut.k ? n : 16;
    const A = mode === 'peak' ? Math.pow(10, clamp(this.gain.v, -40, 40) / 40) : 1;
    for (let from = 0; from < n; from += step) {
      const to = Math.min(n, from + step);
      const g = Math.tan(Math.PI * clamp(cut.L[from], 12, sr * 0.47) / sr);
      const r = clamp(this.res.L[from], 0, 1);
      const k = mode === 'peak' ? 1 / (0.4 + r * 8) / A : 2 - 1.96 * r;
      const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
      const m0 = mode === 'lp' || mode === 'bp' ? 0 : 1, m1 = mode === 'lp' ? 0 : mode === 'bp' ? k : mode === 'peak' ? k * (A * A - 1) : -k, m2 = mode === 'lp' ? 1 : mode === 'hp' ? -1 : 0;
      for (let p = 0; p < poles; p++) {
        const src = p ? o : x, q = z + p * 2;
        let c1 = s[q], c2 = s[q + 1];
        for (let i = from; i < to; i++) {
          const v0 = src[i], v3 = v0 - c2, v1 = a1 * c1 + a2 * v3, v2 = c2 + a2 * c1 + a3 * v3;
          c1 = 2 * v1 - c1; c2 = 2 * v2 - c2;
          o[i] = m0 * v0 + m1 * v1 + m2 * v2;
        }
        s[q] = Math.abs(c1) < 1e-18 ? 0 : c1 || 0; s[q + 1] = Math.abs(c2) < 1e-18 ? 0 : c2 || 0;
      }
    }
  }
}
class Tone extends Node { // gentle one-pole
  constructor(ctx, [x, cut], o, hp) { super(x.st); Object.assign(this, { ctx, x, cut, hp }); this.reset(); }
  reset() { this.a = 0; this.b = 0; }
  run(n) {
    const k = 1 - Math.exp((-TAU * clamp(this.cut.L[0], 1, this.ctx.sr * 0.45)) / this.ctx.sr);
    let { a, b } = this;
    const { hp } = this, x = this.x.L, y = this.x.R;
    for (let i = 0; i < n; i++) { a += (x[i] - a) * k; this.L[i] = hp ? x[i] - a : a; }
    if (this.st) for (let i = 0; i < n; i++) { b += (y[i] - b) * k; this.R[i] = hp ? y[i] - b : b; }
    this.a = a; this.b = b;
  }
}
class Ladder extends Node { // four-pole with saturation in the loop
  constructor(ctx, [x, cut, res, drive]) { super(x.st); Object.assign(this, { ctx, x, cut, res, drive }); this.s = new Float64Array(8); }
  reset() { this.s.fill(0); }
  run(n) { this.side(this.x.L, this.L, 0, n); if (this.st) this.side(this.x.R, this.R, 4, n); }
  side(x, o, z, n) {
    const { cut, s } = this, sr = this.ctx.sr, step = cut.k ? n : 16;
    let a = s[z], b = s[z + 1], c = s[z + 2], d = s[z + 3];
    for (let from = 0; from < n; from += step) {
      const to = Math.min(n, from + step);
      const g = Math.tan(Math.PI * clamp(cut.L[from], 12, sr * 0.45) / sr), G = g / (1 + g);
      const k = clamp(this.res.L[from], 0, 1.05) * 4, dr = Math.max(0.05, this.drive.L[from]);
      const G4 = G * G * G * G, inv = 1 / (1 + k * G4), h = 1 / (1 + g), comp = (1 + k * 0.45) / dr;
      for (let i = from; i < to; i++) {
        const S = h * (d + G * (c + G * (b + G * a)));
        const u = softclip((x[i] * dr * 1 - k * S) * inv);
        let v = (u - a) * G, y = v + a; a = y + v;
        v = (y - b) * G; y = v + b; b = y + v;
        v = (y - c) * G; y = v + c; c = y + v;
        v = (y - d) * G; y = v + d; d = y + v;
        o[i] = y * comp;
      }
    }
    s[z] = a || 0; s[z + 1] = b || 0; s[z + 2] = c || 0; s[z + 3] = Math.abs(d) < 1e-18 ? 0 : d || 0;
  }
}
// a e i o u: three resonances each (frequency, level)
const VOWELS = [[730, 1, 1090, 0.5, 2440, 0.25], [530, 1, 1840, 0.4, 2480, 0.25], [270, 1, 2290, 0.25, 3010, 0.2], [570, 1, 840, 0.5, 2410, 0.1], [300, 1, 870, 0.3, 2240, 0.08]];
class Formant extends Node {
  constructor(ctx, [x, vowel, shift]) { super(x.st); Object.assign(this, { ctx, x, vowel, shift }); this.s = new Float64Array(12); }
  reset() { this.s.fill(0); }
  run(n) {
    const v = clamp(this.vowel.L[0], 0, 4), i = Math.min(3, Math.floor(v)), t = v - i, A = VOWELS[i], B = VOWELS[i + 1];
    this.L.fill(0);
    if (this.st) this.R.fill(0);
    for (let m = 0; m < 3; m++) {
      const f = (A[m * 2] + (B[m * 2] - A[m * 2]) * t) * this.shift.L[0], gain = (A[m * 2 + 1] + (B[m * 2 + 1] - A[m * 2 + 1]) * t) * 3;
      const g = Math.tan((Math.PI * clamp(f, 40, this.ctx.sr * 0.45)) / this.ctx.sr), k = (70 + f * 0.04) / f, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
      for (let c = 0; c < (this.st ? 2 : 1); c++) {
        const x = c ? this.x.R : this.x.L, o = c ? this.R : this.L, q = m * 4 + c * 2;
        let c1 = this.s[q], c2 = this.s[q + 1];
        for (let j = 0; j < n; j++) {
          const v3 = x[j] - c2, v1 = a1 * c1 + a2 * v3, v2 = c2 + a2 * c1 + a3 * v3;
          c1 = 2 * v1 - c1; c2 = 2 * v2 - c2;
          o[j] += v1 * k * gain;
        }
        this.s[q] = c1 || 0; this.s[q + 1] = c2 || 0;
      }
    }
  }
}

// ───────────────────────────── physical models ─────────────────────────────
class Pluck extends Node { // Karplus–Strong string
  constructor(ctx, [f, decay, bright], o) { super(); Object.assign(this, { ctx, f, decay, bright, pos: o.pos }); this.buf = new Float32Array(4096); this.reset(); }
  reset() { this.fresh = true; }
  excite() {
    const { sr, rng } = this.ctx, N = clamp(Math.ceil(sr / Math.max(20, this.f.L[0])), 8, 4000), b = clamp(this.bright.L[0], 0, 1);
    this.buf.fill(0);
    const ex = new Float32Array(N), k = 0.06 + b * 0.94;
    let y = 0, y2 = 0, m = 0;
    for (let i = 0; i < N; i++) { y += (rng() * 2 - 1 - y) * k; y2 += (y - y2) * k; ex[i] = y2; m += y2; }
    m /= N;
    const d = Math.max(1, Math.round(N * this.pos));
    let pk = 1e-6;
    for (let i = 0; i < N; i++) { const v = ex[i] - m - (ex[(i - d + N) % N] - m) * 0.9; this.buf[i] = v; pk = Math.max(pk, Math.abs(v)); }
    for (let i = 0; i < N; i++) this.buf[i] *= 0.8 / pk;
    this.w = N; this.lp = 0; this.ax = 0; this.ay = 0; this.fresh = false;
  }
  run(n) {
    if (this.fresh) this.excite();
    const { buf, L } = this, sr = this.ctx.sr, b = (1 - clamp(this.bright.v, 0, 1)) * 0.55 + 0.02;
    let { w, lp, ax, ay } = this;
    for (let i = 0; i < n; i++) {
      const f = Math.max(20, this.f.L[i]), dly = sr / f - b / (1 - b) - 0.02;
      const D = Math.floor(dly - 0.3), fr = dly - D, ap = (1 - fr) / (1 + fr);
      const x = buf[(w - D + 8192) & 4095], y = ap * (x - ay) + ax;
      ax = x; ay = y;
      lp = y * (1 - b) + lp * b;
      const g = Math.pow(10, -3 / (f * Math.max(0.02, this.decay.v)));
      buf[w & 4095] = lp * g;
      L[i] = y;
      w = (w + 1) & 4095;
    }
    Object.assign(this, { w, lp, ax, ay });
  }
}
class Comb extends Node {
  constructor(ctx, [x, f, decay, damp]) { super(); Object.assign(this, { ctx, x, f, decay, damp }); this.buf = new Float32Array(4096); this.reset(); }
  reset() { this.buf.fill(0); this.w = 0; this.lp = 0; }
  run(n) {
    const { buf, L } = this, x = this.x, sr = this.ctx.sr, da = clamp(this.damp.v, 0, 0.98);
    let { w, lp } = this;
    for (let i = 0; i < n; i++) {
      const f = Math.max(12, this.f.L[i]), d = Math.min(4090, sr / f), D = d | 0, fr = d - D;
      const y = buf[(w - D + 8192) & 4095] * (1 - fr) + buf[(w - D - 1 + 8192) & 4095] * fr;
      lp = y * (1 - da) + lp * da;
      const o = (x.L[i] + x.R[i]) * 0.5 + lp * Math.pow(10, -3 / (f * Math.max(0.005, this.decay.v)));
      buf[w] = o; L[i] = o;
      w = (w + 1) & 4095;
    }
    this.w = w; this.lp = lp || 0;
  }
}
class Modes extends Node { // bank of ringing resonators: bells, bars, bowls, bodies
  constructor(ctx, [x, f], o) {
    super();
    Object.assign(this, { ctx, x, f, rat: nums(o.ratios), dec: nums(o.decays), gain: nums(o.gains) });
    const m = this.rat.length;
    this.a1 = new Float64Array(m); this.a2 = new Float64Array(m); this.g = new Float64Array(m); this.y1 = new Float64Array(m); this.y2 = new Float64Array(m);
    this.reset();
  }
  reset() { this.y1.fill(0); this.y2.fill(0); this.lf = -1; }
  run(n) {
    const f = this.f.L[0], sr = this.ctx.sr, { rat, dec, gain, a1, a2, g, L } = this;
    if (f !== this.lf) {
      this.lf = f;
      for (let m = 0; m < rat.length; m++) {
        const w = (TAU * f * rat[m]) / sr, r = Math.exp(-6.9 / (Math.max(0.005, dec[m] ?? dec.at(-1) ?? 1) * sr));
        const ok = w < 3 && w > 0;
        a1[m] = 2 * r * Math.cos(w); a2[m] = -r * r; g[m] = ok ? (gain[m] ?? gain.at(-1) ?? 1) * Math.sin(w) : 0;
      }
    }
    L.fill(0);
    const x = this.x.L;
    for (let m = 0; m < rat.length; m++) {
      if (!g[m]) continue;
      let y1 = this.y1[m], y2 = this.y2[m];
      const c1 = a1[m], c2 = a2[m], gm = g[m];
      for (let i = 0; i < n; i++) { const y = x[i] * gm + c1 * y1 + c2 * y2; y2 = y1; y1 = y; L[i] += y; }
      this.y1[m] = Math.abs(y1) < 1e-15 ? 0 : y1; this.y2[m] = Math.abs(y2) < 1e-15 ? 0 : y2;
    }
  }
}
class Click extends Node { // one-sample impulse at note start: strike a resonator with it
  constructor() { super(); this.reset(); }
  reset() { this.go = true; }
  run() { this.L.fill(0); if (this.go) { this.L[0] = 1; this.go = false; } }
}
class Piano extends Node { // stretched partials on two slightly detuned strings, with hammer and damper
  constructor(ctx, [f, vel, bright, decay, det]) { super(true); Object.assign(this, { ctx, f, vel, bright, decay, det }); this.N = 26; const m = this.N * 2; for (const k of ['x', 'y', 'c', 's', 'pl', 'pr']) this[k] = new Float64Array(m); this.reset(); }
  reset() { this.fresh = true; }
  strike() {
    const { sr, rng } = this.ctx, f = Math.max(16, this.f.L[0]), v = clamp(this.vel.L[0], 0.02, 1), br = clamp(this.bright.L[0], 0, 1);
    const B = 0.00025 * Math.pow(f / 200, 1.2) + 0.00005, cut = (350 + 5200 * v * v * (0.25 + br * 1.3) + br * 900) * Math.pow(f / 260, 0.35);
    const base = this.decay.v * clamp(7 * Math.pow(220 / f, 0.55), 0.35, 14), pan = clamp((Math.log2(f / 260) * 0.17), -0.5, 0.5);
    this.count = 0;
    for (let h = 1; h <= this.N; h++) {
      const fh = f * h * Math.sqrt(1 + B * h * h);
      if (fh > sr * 0.42) break;
      const a = (Math.abs(Math.sin(Math.PI * h * 0.123)) + 0.08) * Math.pow(h, -0.55) * Math.exp(-fh / cut) * (h === 1 && f < 90 ? 0.5 : 1);
      if (a < 1e-5) continue;
      for (let s = 0; s < 2; s++) {
        const i = this.count++, w = (TAU * fh * (1 + (s ? 1 : -1) * this.det.L[0] * 0.00022 * (1 + 0.3 * rng()))) / sr;
        const t60 = (base / (1 + 0.16 * Math.pow(h, 1.15))) * (s ? 1.5 : 0.55), r = Math.exp(-6.9 / (t60 * sr)), ph = rng() * 0.6;
        const g = a * (s ? 0.42 : 0.58);
        this.x[i] = g * Math.sin(ph); this.y[i] = g * Math.cos(ph); this.c[i] = r * Math.cos(w); this.s[i] = r * Math.sin(w);
        const p = clamp(pan + (s ? 0.35 : -0.35) * (h % 2 ? 1 : -1), -1, 1);
        this.pl[i] = Math.cos(((p + 1) * Math.PI) / 4); this.pr[i] = Math.sin(((p + 1) * Math.PI) / 4);
      }
    }
    this.hn = 0.05 * v * (0.4 + br); this.hl = 0; this.rel = 1; this.fresh = false; this.at = 0;
  }
  run(n) {
    if (this.fresh) this.strike();
    const { L, R, x, y, c, s, pl, pr } = this, sr = this.ctx.sr;
    L.fill(0); R.fill(0);
    for (let i = 0; i < this.count; i++) {
      let a = x[i], b = y[i];
      if (a * a + b * b < 1e-13) continue;
      const cc = c[i], ss = s[i], l = pl[i], r = pr[i];
      for (let j = 0; j < n; j++) { const t = a * cc - b * ss; b = a * ss + b * cc; a = t; L[j] += b * l; R[j] += b * r; }
      x[i] = a; y[i] = b;
    }
    const damp = this.ctx.gate.v > 0 || this.f.L[0] > 1300 ? 1 : Math.exp(-1 / (0.07 * sr));
    for (let j = 0; j < n; j++) {
      this.at = Math.min(1, this.at + 1 / (0.0012 * sr));
      this.hl += ((this.ctx.rng() * 2 - 1) * this.hn - this.hl) * 0.12;
      this.hn *= 0.9985;
      this.rel *= damp;
      const g = this.rel * this.at;
      L[j] = (L[j] + this.hl) * g; R[j] = (R[j] + this.hl) * g;
    }
  }
}
// soprano a e i o u: frequency, level in dB, bandwidth for five resonances
const SING = [[800, 0, 80, 1150, -6, 90, 2900, -26, 120, 3900, -20, 130, 4950, -42, 140], [350, 0, 60, 2000, -18, 100, 2800, -15, 120, 3600, -36, 150, 4950, -48, 200], [270, 0, 60, 2140, -12, 90, 2950, -24, 100, 3900, -24, 120, 4950, -40, 120], [450, 0, 70, 800, -9, 80, 2830, -20, 100, 3800, -22, 130, 4950, -46, 135], [325, 0, 50, 700, -14, 60, 2700, -30, 170, 3800, -36, 180, 4950, -52, 200]];
class Vox extends Node { // a sung voice: breathing vocal folds into five resonances
  constructor(ctx, [f, vowel, breath, size]) { super(); Object.assign(this, { ctx, f, vowel, breath, size }); this.s = new Float64Array(10); this.reset(); }
  reset() { this.s.fill(0); this.p = 0; this.j = 0; this.jt = 0; this.z = 0; this.n = 0; }
  run(n) {
    const { L, s, ctx } = this, f = this.f.L, sr = ctx.sr, br = clamp(this.breath.L[0], 0, 1), v = clamp(this.vowel.L[0], 0, 4), i = Math.min(3, Math.floor(v)), t = v - i, A = SING[i], B = SING[i + 1], size = clamp(this.size.L[0], 0.4, 2);
    this.jt = (ctx.rng() * 2 - 1) * 0.006;
    const src = this.L; let { p, j, z } = this;
    for (let q = 0; q < n; q++) {
      j += (this.jt - j) * 0.002;
      const inc = (f[q] * (1 + j)) / sr; p += inc; if (p >= 1) p -= 1;
      const g = p < 0.6 ? Math.sin((Math.PI * p) / 0.6) : 0, open = g * g; // airflow while the folds are open
      const d = open - z; z = open; // its slope is what we hear
      src[q] = (d / Math.max(inc, 1e-5)) * 0.16 * (1 - br * 0.5) + (ctx.rng() * 2 - 1) * br * (0.12 + open * 0.5);
    }
    this.p = p; this.j = j; this.z = z;
    const f0 = f[0], X = (this.x ||= new Float32Array(BLOCK)); X.set(src); src.fill(0);
    for (let m = 0; m < 5; m++) {
      let fr = (A[m * 3] + (B[m * 3] - A[m * 3]) * t) * size; if (m === 0 && fr < f0) fr = f0; // singers raise the first resonance to the note
      const gain = Math.pow(10, (A[m * 3 + 1] + (B[m * 3 + 1] - A[m * 3 + 1]) * t + (m > 1 ? 7 : 0)) / 20), bw = A[m * 3 + 2] + (B[m * 3 + 2] - A[m * 3 + 2]) * t;
      const g = Math.tan((Math.PI * Math.min(fr, sr * 0.45)) / sr), k = Math.min(1.6, (bw * 1.6) / fr), a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2; let c1 = s[m * 2], c2 = s[m * 2 + 1];
      for (let q = 0; q < n; q++) { const v3 = X[q] - c2, v1 = a1 * c1 + a2 * v3, v2 = c2 + a2 * c1 + a3 * v3; c1 = 2 * v1 - c1; c2 = 2 * v2 - c2; src[q] += v1 * k * gain * 2.2; }
      s[m * 2] = c1 || 0; s[m * 2 + 1] = c2 || 0;
    }
  }
}
class Bowed extends Node { // a bow dragging across a string
  constructor(ctx, [f, press, bright]) { super(); Object.assign(this, { ctx, f, press, bright }); this.a = new Float32Array(4096); this.b = new Float32Array(1024); this.reset(); }
  reset() { this.a.fill(0); this.b.fill(0); this.w = 0; this.lp = 0; this.v = 0; this.y = 0; }
  run(n) {
    const { a, b, L, ctx } = this, sr = ctx.sr, pr = clamp(this.press.L[0], 0.02, 1), slope = 5 - 4 * pr, br = 0.35 + clamp(this.bright.L[0], 0, 1) * 0.6, on = ctx.gate.v > 0; let { w, lp } = this;
    for (let i = 0; i < n; i++) {
      const T = sr / Math.max(25, this.f.L[i]) - 1.5 - (1 - br) / br, beta = 0.127, d1 = Math.min(4090, T * (1 - beta)), d2 = Math.min(1020, T * beta), i1 = d1 | 0, i2 = d2 | 0, f1 = d1 - i1, f2 = d2 - i2;
      this.v += ((on ? 0.05 + 0.2 * pr : 0) - this.v) * 0.0004;
      const nut = a[(w - i1) & 4095] * (1 - f1) + a[(w - i1 - 1) & 4095] * f1, brg = b[(w - i2) & 1023] * (1 - f2) + b[(w - i2 - 1) & 1023] * f2;
      lp += (brg * 0.985 - lp) * br;
      const br1 = -lp, nt1 = -nut * 0.995, vel = br1 + nt1, dv = this.v * (1 + (ctx.rng() - 0.5) * 0.02) - vel;
      let q = Math.pow(Math.abs((dv + 0.001) * slope) + 0.75, -4); if (q > 1) q = 1;
      const nv = dv * q; w++;
      a[w & 4095] = br1 + nv; b[w & 1023] = nt1 + nv; L[i] = lp * 3;
    }
    this.w = w & 0xffffff; this.lp = lp || 0;
  }
}
class Cloud extends Node { // dozens of tiny sine grains scattered around the note
  constructor(ctx, [f, rate, size, scatter], o) { super(true); Object.assign(this, { ctx, f, rate, size, scatter, spread: o.spread, rat: nums(o.ratios) }); this.G = 28; for (const k of ['p', 'i', 't', 'd', 'l', 'r']) this[k] = new Float64Array(this.G); this.reset(); }
  reset() { this.d.fill(0); this.next = 0; }
  run(n) {
    const { L, R, p, t, d, l, r, ctx, G } = this, sr = ctx.sr, rng = ctx.rng; L.fill(0); R.fill(0);
    this.next -= n / sr;
    while (this.next <= 0) {
      this.next += (0.3 + rng() * 1.4) / Math.max(0.5, this.rate.L[0]);
      for (let g = 0; g < G; g++) if (d[g] <= 0) { const pan = (rng() * 2 - 1) * this.spread, a = 0.35 + rng() * 0.65; p[g] = 0; this.i[g] = (this.f.L[0] * this.rat[Math.floor(rng() * this.rat.length)] * Math.pow(2, ((rng() * 2 - 1) * this.scatter.L[0]) / 1200)) / sr; t[g] = 0; d[g] = Math.max(64, this.size.L[0] * (0.5 + rng()) * sr); l[g] = a * Math.min(1, 1 - pan); r[g] = a * Math.min(1, 1 + pan); break; }
    }
    for (let g = 0; g < G; g++) { if (d[g] <= 0) continue; let q = p[g], k = t[g]; const inc = this.i[g], D = d[g]; if (inc > 0.45) { d[g] = 0; continue; } for (let i = 0; i < n && k < D; i++, k++) { const x = k / D, w = 4 * x * (1 - x), y = SINE[(q * TSIZE) | 0] * w * w * 0.4; L[i] += y * l[g]; R[i] += y * r[g]; q += inc; if (q >= 1) q -= 1; } p[g] = q; t[g] = k; if (k >= D) d[g] = 0; }
  }
}
class Grind extends Node { // a sine fed back into itself, from pure to snarling
  constructor(ctx, [f, amt]) { super(); Object.assign(this, { ctx, f, amt }); this.reset(); }
  reset() { this.p = 0; this.a = 0; this.b = 0; }
  run(n) { let { p, a, b } = this; const f = this.f.L, k = this.amt.L, isr = 1 / this.ctx.sr; for (let i = 0; i < n; i++) { let q = p + (a + b) * 0.5 * k[i] * 0.22; q -= Math.floor(q); b = a; a = SINE[(q * TSIZE) | 0]; this.L[i] = a; p += f[i] * isr; if (p >= 1) p -= 1; } this.p = p; this.a = a; this.b = b; }
}
class Sample extends Node {
  constructor(ctx, [rate, start], o) { super(); Object.assign(this, { ctx, rate, start, o }); this.reset(); }
  reset() { this.p = -1; }
  run(n) {
    const s = this.ctx.samples?.[this.o.name];
    this.L.fill(0);
    if (!s) return;
    const d = s.data, len = d.length - 1, k = s.sr / this.ctx.sr;
    if (this.p < 0) this.p = clamp(this.start.v, 0, 1) * len;
    for (let i = 0; i < n; i++) {
      if (this.p >= len) { if (this.o.loop > 0) this.p -= len; else return; }
      const j = this.p | 0;
      this.L[i] = d[j] + (d[j + 1] - d[j]) * (this.p - j);
      this.p += Math.max(0, this.rate.L[i]) * k;
    }
  }
}

// ───────────────────────────── shape, time, space ─────────────────────────────
class Drive extends Node {
  constructor(ctx, [x, amt], o, kind) { super(x.st); Object.assign(this, { x, amt, kind }); this.reset(); }
  reset() { this.zl = 0; this.zr = 0; }
  run(n) { this.zl = this.side(this.x.L, this.L, this.zl, n); if (this.st) this.zr = this.side(this.x.R, this.R, this.zr, n); }
  side(x, o, z, n) {
    const a = this.amt.L, f = this.kind === 'fold' ? FOLD : this.kind === 'clip' ? HARD : softclip;
    for (let i = 0; i < n; i++) { // two points per sample tames aliasing
      const g = Math.max(0.01, a[i]), v = x[i] * g, norm = this.kind === 'fold' ? 1 : 1 / f(Math.min(g, 3));
      o[i] = 0.5 * (f(v) + f((v + z) * 0.5)) * norm;
      z = v;
    }
    return z;
  }
}
const FOLD = (x) => Math.sin(x * 1.5708);
const HARD = (x) => clamp(x, -1, 1);
class Crush extends Node {
  constructor(ctx, [x, bits, down]) { super(x.st); Object.assign(this, { x, bits, down }); this.reset(); }
  reset() { this.c = 1e9; this.a = 0; this.b = 0; }
  run(n) {
    const q = Math.pow(2, clamp(this.bits.L[0], 1, 16) - 1), d = Math.max(1, this.down.L[0]);
    for (let i = 0; i < n; i++) {
      if (++this.c >= d) { this.c -= d; if (this.c > d) this.c = 0; this.a = Math.round(this.x.L[i] * q) / q; this.b = Math.round(this.x.R[i] * q) / q; }
      this.L[i] = this.a;
      if (this.st) this.R[i] = this.b;
    }
  }
}
class Delay extends Node {
  constructor(ctx, [x, time, fb]) { super(x.st); Object.assign(this, { ctx, x, time, fb }); const len = 1 << Math.ceil(Math.log2(ctx.sr * 1.5)); this.m = len - 1; this.a = new Float32Array(len); this.b = this.st ? new Float32Array(len) : this.a; this.w = 0; }
  reset() { this.a.fill(0); this.b.fill(0); }
  run(n) { const w = this.w; this.side(this.x.L, this.L, this.a, n, w); if (this.st) this.side(this.x.R, this.R, this.b, n, w); this.w = (w + n) & this.m; }
  side(x, o, buf, n, w) {
    const { m } = this, sr = this.ctx.sr, t = this.time.L, fb = this.fb.L;
    for (let i = 0; i < n; i++, w = (w + 1) & m) {
      const d = clamp(t[i] * sr, 1, m - 2), D = d | 0, fr = d - D, y = buf[(w - D) & m] * (1 - fr) + buf[(w - D - 1) & m] * fr;
      buf[w] = x[i] + y * clamp(fb[i], -0.98, 0.98);
      o[i] = y;
    }
  }
}
class Pan extends Node {
  constructor(ctx, [x, p]) { super(true); this.x = x; this.p = p; }
  run(n) { for (let i = 0; i < n; i++) { const p = clamp(this.p.L[i], -1, 1); this.L[i] = this.x.L[i] * Math.min(1, 1 - p); this.R[i] = this.x.R[i] * Math.min(1, 1 + p); } }
}
class Stereo extends Node {
  constructor(ctx, [a, b]) { super(true); this.a = a; this.b = b; }
  run(n) { for (let i = 0; i < n; i++) { this.L[i] = this.a.L[i]; this.R[i] = this.b.R[i]; } }
}
class Mix3 extends Node {
  constructor(ctx, [a, b, x]) { super(a.st || b.st); Object.assign(this, { a, b, x }); }
  run(n) {
    const { a, b } = this, x = this.x.L;
    for (let i = 0; i < n; i++) this.L[i] = a.L[i] + (b.L[i] - a.L[i]) * x[i];
    if (this.st) for (let i = 0; i < n; i++) this.R[i] = a.R[i] + (b.R[i] - a.R[i]) * x[i];
  }
}

// ───────────────────────────── the vocabulary ─────────────────────────────
// args: signals or numbers. opts: fixed values. The docs Claude reads are generated from this table.
const osc = (w) => ({ args: { f: null, pm: 0, detune: 12 }, opts: { voices: 1, spread: 0.7, phase: -1 }, make: (c, a, o) => new Osc(c, a, o, WAVES[w]()) });
export const VOCAB = {
  sine: { ...osc('sine'), doc: 'sine wave. pm = phase modulation input for FM: sine(f, sine(f*2)*Index)' },
  saw: { ...osc('saw'), doc: 'saw. voices/detune(cents)/spread give a stereo unison stack (supersaw: voices=7, detune=20)' },
  square: { ...osc('square'), doc: 'square wave' },
  tri: { ...osc('tri'), doc: 'triangle wave' },
  wave: { args: { f: null, pm: 0, detune: 12 }, opts: { partials: '1', voices: 1, spread: 0.7, phase: -1 }, doc: "custom waveform from harmonic levels: wave(f, partials='1 0 .5 0 .3')", make: (c, a, o) => new Osc(c, a, o, partialsWave(o.partials)) },
  pulse: { args: { f: null, width: 0.5 }, opts: { phase: 0 }, doc: 'pulse with width 0–1, modulate width for PWM', make: (c, a, o) => new Pulse(c, a, o) },
  sync: { args: { f: null, ratio: 2 }, opts: {}, doc: 'hard-synced saw, sweep ratio 1–8 for tearing leads', make: (c, a) => new Sync(c, a) },
  noise: { args: {}, opts: { stereo: 0 }, doc: 'white noise', make: (c, a, o) => new Noise(c, a, o, false) },
  pink: { args: {}, opts: { stereo: 0 }, doc: 'pink noise', make: (c, a, o) => new Noise(c, a, o, true) },
  dust: { args: { rate: 20 }, opts: {}, doc: 'random single-sample clicks per second', make: (c, a) => new Dust(c, a) },
  click: { args: {}, opts: {}, doc: 'one impulse at note start, for striking modes()', make: () => new Click() },
  lfo: { args: { rate: 1 }, opts: { shape: 'sine', phase: 0 }, doc: "−1..1. shape: sine tri saw ramp square random smooth. rate in Hz; bps*2 = eighth notes. phase=-1 random", make: (c, a, o) => new Lfo(c, a, o) },
  rand: { args: { lo: 0, hi: 1 }, opts: {}, doc: 'a new random number per note', make: (c, a) => new Rand(c, a) },
  adsr: { args: { a: 0.005, d: 0.2, s: 0.7, r: 0.2 }, opts: {}, doc: 'gated envelope, seconds', make: (c, a) => new Adsr(c, a) },
  perc: { args: { a: 0, d: 0.3 }, opts: {}, doc: 'one-shot envelope: attack then exponential decay (−60 dB after d), ignores note length', make: (c, a) => new Perc(c, a) },
  points: { args: {}, opts: { points: '0 1 1 0' }, doc: "free envelope, 'time value time value ...'", make: (c, a, o) => new Points(c, a, o) },
  slew: { args: { x: null, time: 0.05 }, opts: {}, doc: 'smooth a stepping signal', make: (c, a) => new Slew(c, a) },
  lp: { args: { x: null, cut: 1000, res: 0.2 }, opts: {}, doc: '12 dB low-pass, res 0–1', make: (c, a, o) => new Svf(c, a, o, 'lp') },
  lp4: { args: { x: null, cut: 1000, res: 0.2 }, opts: {}, doc: '24 dB low-pass', make: (c, a, o) => new Svf(c, a, o, 'lp', 2) },
  hp: { args: { x: null, cut: 200, res: 0.2 }, opts: {}, doc: '12 dB high-pass', make: (c, a, o) => new Svf(c, a, o, 'hp') },
  hp4: { args: { x: null, cut: 200, res: 0.2 }, opts: {}, doc: '24 dB high-pass', make: (c, a, o) => new Svf(c, a, o, 'hp', 2) },
  bp: { args: { x: null, cut: 1000, res: 0.5 }, opts: {}, doc: 'band-pass', make: (c, a, o) => new Svf(c, a, o, 'bp') },
  notch: { args: { x: null, cut: 1000, res: 0.5 }, opts: {}, doc: 'notch', make: (c, a, o) => new Svf(c, a, o, 'notch') },
  peak: { args: { x: null, cut: 1000, res: 0.2, gain: 6 }, opts: {}, doc: 'bell EQ, gain in dB', make: (c, a, o) => new Svf(c, a, o, 'peak') },
  ladder: { args: { x: null, cut: 1000, res: 0.2, drive: 1 }, opts: {}, doc: 'fat analogue-style 24 dB low-pass that saturates; res near 1 screams (acid), drive 1–8', make: (c, a) => new Ladder(c, a) },
  soft: { args: { x: null, cut: 3000 }, opts: {}, doc: 'very gentle low-pass', make: (c, a, o) => new Tone(c, a, o, false) },
  thin: { args: { x: null, cut: 100 }, opts: {}, doc: 'very gentle high-pass', make: (c, a, o) => new Tone(c, a, o, true) },
  formant: { args: { x: null, vowel: 0, shift: 1 }, opts: {}, doc: 'vocal tract: vowel 0=a 1=e 2=i 3=o 4=u, morphs between; shift 0.8 deeper, 1.2 smaller', make: (c, a) => new Formant(c, a) },
  pluck: { args: { f: null, decay: 2, bright: 0.5 }, opts: { pos: 0.2 }, doc: 'plucked string (guitar, harp, koto, bass)', make: (c, a, o) => new Pluck(c, a, o) },
  comb: { args: { x: null, f: 200, decay: 0.5, damp: 0.2 }, opts: {}, doc: 'tuned resonating tube or string fed by x (blown, bowed, metallic)', make: (c, a) => new Comb(c, a) },
  modes: { args: { x: null, f: 440 }, opts: { ratios: '1 2.76 5.4', decays: '1 .5 .3', gains: '1 .5 .25' }, doc: "ringing resonators: modes(click(), f, ratios='1 2.76 5.4', decays='2 1 .5', gains='1 .5 .3') for bells, bars, skins, bowls", make: (c, a, o) => new Modes(c, a, o) },
  piano: { args: { f: null, vel: 0.8, bright: 0.5, decay: 1, detune: 1 }, opts: {}, doc: 'struck piano strings; detune 3+ = old upright', make: (c, a, o) => new Piano(c, a, o) },
  vox: { args: { f: null, vowel: 0, breath: 0.25, size: 1 }, opts: {}, doc: 'a singing human voice (angelic high, throat-like low). vowel 0=a 1=e 2=i 3=o 4=u, size 0.8 larger body, 1.2 child. Add vibrato on f', make: (c, a) => new Vox(c, a) },
  bowed: { args: { f: null, pressure: 0.5, bright: 0.5 }, opts: {}, doc: 'bowed string: cello, viola, scraping iron at high pressure', make: (c, a) => new Bowed(c, a) },
  cloud: { args: { f: null, rate: 18, size: 0.25, scatter: 12 }, opts: { ratios: '1 2 3 4', spread: 1 }, doc: 'cloud of tiny grains around the note: rate per second, size in seconds, scatter in cents, ratios = harmonics to pick from', make: (c, a, o) => new Cloud(c, a, o) },
  grind: { args: { f: null, amt: 1 }, opts: {}, doc: 'sine feeding back into itself: 0 pure, 1 reedy saw, 2+ snarling noise', make: (c, a) => new Grind(c, a) },
  sample: { args: { rate: 1, start: 0 }, opts: { name: '', loop: 0 }, doc: "imported audio: sample(f/261.6, name='vox')", make: (c, a, o) => new Sample(c, a, o) },
  drive: { args: { x: null, amt: 2 }, opts: {}, doc: 'soft saturation 1–20', make: (c, a, o) => new Drive(c, a, o, 'soft') },
  clip: { args: { x: null, amt: 2 }, opts: {}, doc: 'hard clip', make: (c, a, o) => new Drive(c, a, o, 'clip') },
  fold: { args: { x: null, amt: 2 }, opts: {}, doc: 'wavefolder, metallic at 3+', make: (c, a, o) => new Drive(c, a, o, 'fold') },
  crush: { args: { x: null, bits: 8, down: 1 }, opts: {}, doc: 'bit and sample-rate reduction', make: (c, a) => new Crush(c, a) },
  delay: { args: { x: null, time: 0.25, fb: 0.3 }, opts: {}, doc: 'delay up to 1.4 s, wet only', make: (c, a) => new Delay(c, a) },
  pan: { args: { x: null, p: 0 }, opts: {}, doc: '−1 left, 1 right', make: (c, a) => new Pan(c, a) },
  stereo: { args: { left: null, right: null }, opts: {}, doc: 'two different sides', make: (c, a) => new Stereo(c, a) },
  mix: { args: { a: null, b: null, x: 0.5 }, opts: {}, doc: 'crossfade a to b', make: (c, a) => new Mix3(c, a) },
};
const VARS = {
  f: 'note frequency in Hz (glides)', note: 'MIDI note', vel: 'velocity 0–1', gate: '1 while held', t: 'seconds since note start',
  bpm: 'tempo', bps: 'beats per second', beat: 'song position in beats', in: 'incoming audio (effects only)',
};
const RESERVED = new Set([...Object.keys(VOCAB), ...Object.keys(FN1), ...Object.keys(VARS), 'min', 'max', 'clamp']);

// ───────────────────────────── parser ─────────────────────────────
const SUFFIX = { ms: 0.001, s: 1, k: 1000, khz: 1000, hz: 1 };
function tokenize(src) {
  const out = [];
  let i = 0, line = 1, depth = 0;
  const fail = (m) => { throw new Error(`line ${line}: ${m}`); };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n' || c === ';') { if (!depth && out.length && out.at(-1).t !== 'nl') out.push({ t: 'nl', line }); if (c === '\n') line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '#' || (c === '/' && src[i + 1] === '/')) { while (i < src.length && src[i] !== '\n') i++; continue; }
    let m;
    if ((m = /^(\d+\.?\d*|\.\d+)(e-?\d+)?([a-z]+)?/i.exec(src.slice(i, i + 40)))) {
      let v = Number(m[1] + (m[2] || ''));
      if (m[3]) { const s = m[3].toLowerCase(); if (s === 'db') v = Math.pow(10, v / 20); else if (s in SUFFIX) v *= SUFFIX[s]; else fail(`"${m[0]}" is not a number`); }
      out.push({ t: 'num', v, line }); i += m[0].length; continue;
    }
    if ((m = /^[a-z_]\w*/i.exec(src.slice(i, i + 80)))) { out.push({ t: 'id', v: m[0], line }); i += m[0].length; continue; }
    if (c === "'" || c === '"') { const e = src.indexOf(c, i + 1); if (e < 0) fail('unclosed quote'); out.push({ t: 'str', v: src.slice(i + 1, e), line }); i = e + 1; continue; }
    if ('+-*/%^<>(),='.includes(c)) { if (c === '(') depth++; if (c === ')') depth--; out.push({ t: c, line }); i++; continue; }
    fail(`unexpected "${c}"`);
  }
  out.push({ t: 'nl', line }, { t: 'end', line });
  return out;
}
const PREC = { '<': 1, '>': 1, '+': 2, '-': 2, '*': 3, '/': 3, '%': 3, '^': 5 };
export function parse(src) {
  const tk = tokenize(String(src));
  let p = 0;
  const peek = () => tk[p], next = () => tk[p++];
  const fail = (m, l) => { throw new Error(`line ${l ?? peek().line}: ${m}`); };
  const need = (t) => { if (peek().t !== t) fail(`expected "${t}"`); return next(); };
  function prim() {
    const k = next();
    if (k.t === 'num') return { num: k.v };
    if (k.t === 'str') return { str: k.v };
    if (k.t === '-') { const x = expr(4); return 'num' in x ? { num: -x.num } : { op: '*', a: { num: -1 }, b: x }; }
    if (k.t === '+') return expr(4);
    if (k.t === '(') { const x = expr(0); need(')'); return x; }
    if (k.t === 'id') {
      if (peek().t !== '(') return { ref: k.v, line: k.line };
      next();
      const pos = [], named = {};
      while (peek().t !== ')') {
        if (peek().t === 'id' && tk[p + 1].t === '=') { const n = next().v; next(); named[n] = expr(0); }
        else pos.push(expr(0));
        if (peek().t === ',') next(); else if (peek().t !== ')') fail('expected "," or ")"');
      }
      next();
      return { call: k.v, pos, named, line: k.line };
    }
    fail(k.t === 'nl' || k.t === 'end' ? 'unexpected end of line' : `unexpected "${k.t}"`, k.line);
  }
  function expr(min) {
    let a = prim();
    while (PREC[peek().t] && PREC[peek().t] > min) { const op = next().t; a = { op, a, b: expr(op === '^' ? PREC[op] - 1 : PREC[op]) }; }
    return a;
  }
  const lines = [];
  while (peek().t !== 'end') {
    if (peek().t === 'nl') { next(); continue; }
    const id = need('id');
    if (RESERVED.has(id.v)) fail(`"${id.v}" is a built-in name, pick another`, id.line);
    need('=');
    lines.push({ name: id.v, x: expr(0), line: id.line });
    if (peek().t !== 'nl' && peek().t !== 'end') fail(`unexpected "${peek().v ?? peek().t}"`);
  }
  if (!lines.length) throw new Error('the patch is empty');
  if (!lines.some((l) => l.name === 'out')) throw new Error('the patch needs a line "out = ..."');
  return lines;
}

const progCache = new Map();
/** Parse and check a patch. Throws a readable error. */
export function compile(code, knobs = {}) {
  const names = Object.keys(knobs).sort().join();
  const key = names + '|' + code;
  let prog = progCache.get(key);
  if (!prog) {
    const lines = parse(code);
    prog = { lines, names: Object.keys(knobs) };
    // build once to surface name and argument errors now, not mid-song
    instantiate(prog, { sr: 44100, rng: makeRng(1), samples: {} }, knobs);
    if (progCache.size > 400) progCache.clear();
    progCache.set(key, prog);
  }
  return prog;
}

/** Build one playable copy of a patch. */
export function instantiate(prog, ctx, knobs = {}) {
  const vars = {}, nodes = [], env = {};
  for (const n of ['f', 'note', 'vel', 'gate', 't', 'bpm', 'bps']) vars[n] = new Var();
  vars.beat = new Node(); vars.in = new Node(true);
  ctx = { ...ctx, gate: vars.gate };
  const kn = {};
  for (const [n, v] of Object.entries(knobs)) { kn[n] = new Var(); kn[n].setK(Number(v) || 0); }
  const consts = new Map();
  const konst = (v) => { let c = consts.get(v); if (!c) consts.set(v, (c = new Const(v))); return c; };
  const add = (n) => { nodes.push(n); return n; };
  const later = new Map(); // names used before they are defined read the previous block: feedback
  const build = (x) => {
    if ('num' in x) return konst(x.num);
    if ('str' in x) throw new Error(`text '${x.str}' is only allowed as a named option`);
    if (x.op) {
      const a = build(x.a), b = build(x.b);
      if (a instanceof Const && b instanceof Const) return konst(BIN[x.op](a.v, b.v));
      return add(new Bin(x.op, a, b));
    }
    if (x.ref) {
      if (env[x.ref]) return env[x.ref];
      if (kn[x.ref]) return kn[x.ref];
      if (vars[x.ref]) return vars[x.ref];
      if (x.ref === 'pi') return konst(Math.PI);
      if (prog.lines.some((l) => l.name === x.ref)) { if (!later.has(x.ref)) later.set(x.ref, new Node(true)); return later.get(x.ref); }
      throw new Error(`line ${x.line}: unknown name "${x.ref}"`);
    }
    const { call, pos, named, line } = x;
    if (FN1[call]) { if (pos.length !== 1) throw new Error(`line ${line}: ${call}() takes one value`); const a = build(pos[0]); return a instanceof Const ? konst(FN1[call](a.v)) : add(new Fn1(FN1[call], a)); }
    if (call === 'min' || call === 'max') return add(new Bin(call, build(pos[0] ?? { num: 0 }), build(pos[1] ?? { num: 0 })));
    if (call === 'clamp') return add(new Bin('min', add(new Bin('max', build(pos[0]), build(pos[1] ?? { num: 0 }))), build(pos[2] ?? { num: 1 })));
    const def = VOCAB[call];
    if (!def) throw new Error(`line ${line}: unknown function "${call}"`);
    const an = Object.keys(def.args), on = Object.keys(def.opts);
    for (const k of Object.keys(named)) if (!an.includes(k) && !on.includes(k)) throw new Error(`line ${line}: ${call}() has no "${k}" (it has ${[...an, ...on].join(', ') || 'no options'})`);
    const o = { ...def.opts }, args = [];
    const rest = [...pos];
    for (const n of an) {
      const given = n in named ? named[n] : rest.length && !('str' in rest[0]) ? rest.shift() : undefined;
      if (given === undefined && def.args[n] === null) { if (n === 'f') { args.push(vars.f); continue; } throw new Error(`line ${line}: ${call}() is missing "${n}"`); }
      args.push(given === undefined ? konst(def.args[n]) : build(given));
    }
    for (const n of on) {
      const given = n in named ? named[n] : rest.length ? rest.shift() : undefined;
      if (given === undefined) continue;
      if ('str' in given) o[n] = given.str;
      else { const c = build(given); if (!(c instanceof Const)) throw new Error(`line ${line}: ${call}() option "${n}" must be a plain number`); o[n] = typeof def.opts[n] === 'string' ? String(c.v) : c.v; }
    }
    if (rest.length) throw new Error(`line ${line}: too many values for ${call}()`);
    return add(def.make(ctx, args, o));
  };
  for (const l of prog.lines) env[l.name] = build(l.x);
  const fb = [...later].map(([n, node]) => [node, env[n]]);
  const out = env.out, N = nodes.length;
  return {
    vars, knobs: kn, out, ctx,
    reset() { for (let i = 0; i < N; i++) nodes[i].reset(); for (const [d] of fb) { d.L.fill(0); d.R.fill(0); } },
    run(n) {
      for (let i = 0; i < N; i++) nodes[i].run(n);
      for (let i = 0; i < fb.length; i++) { fb[i][0].L.set(fb[i][1].L); fb[i][0].R.set(fb[i][1].R); }
    },
  };
}

/** The language reference, generated from the table above so it can never go stale. */
export function languageDocs() {
  const fn = Object.entries(VOCAB).map(([n, d]) => {
    const a = Object.entries(d.args).map(([k, v]) => (v === null ? k : `${k}=${v}`)), o = Object.entries(d.opts).map(([k, v]) => `${k}=${typeof v === 'string' ? `'${v}'` : v}`);
    return `${n}(${[...a, ...o].join(', ')}): ${d.doc}`;
  });
  return `Lines of "name = expression". The last word is a line "out = ...". Operators + - * / % ^ < >. Suffixes: 5ms, 2k, -6db. Comments with #.
Variables: ${Object.entries(VARS).map(([k, v]) => `${k} (${v})`).join(', ')}, plus every knob by name.
Maths: ${Object.keys(FN1).join(' ')} min(a,b) max(a,b) clamp(x,lo,hi). semi(7) = ratio of 7 semitones, uni(x) maps −1..1 to 0..1, db(-6) = gain.
Using a name before its line gives feedback (one block late).
Functions:
${fn.join('\n')}`;
}
