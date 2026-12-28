// The player. Takes a song document and produces audio, block by block.
// It runs unchanged in the browser's audio thread, in a worker and in Node,
// so what Claude analyses is exactly what you hear.
import { BLOCK, compile, instantiate, mtof } from './lang.js';
import { FX, fxDefaults, Limiter } from './fx.js';
import { resolveSound, splitTarget, timeline, toMidi } from './song.js';

const db = (x) => (x <= -59.9 ? 0 : Math.pow(10, x / 20));
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

class Voice {
  constructor(player) {
    const e = player.engine, r = (this.seed = { s: 1 });
    const rng = () => { let s = r.s; s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; r.s = s || 9; return s / 4294967296; };
    this.inst = instantiate(player.prog, { sr: e.sr, rng, samples: e.samples }, player.knobs);
    this.inst.vars.beat.L = this.inst.vars.beat.R = e.beatBuf;
    this.on = false; this.fresh = false;
  }
  start(note, vel, end, offset, seed, legato) {
    const v = this.inst.vars;
    this.note = note; this.end = end; this.target = mtof(note);
    if (!legato) {
      this.freq = this.target; this.seed.s = (seed >>> 0) || 1;
      for (let i = 0; i < 4; i++) this.inst.ctx.rng();
      v.vel.setK(vel); v.f.setK(this.freq); this.inst.reset();
      this.t = 0; this.offset = offset; this.quiet = 0; this.heard = false; this.kill = 0; this.g = 1; this.age = 0;
    }
    v.note.setK(note); v.gate.setK(1);
    this.held = true; this.on = true;
  }
  release() { this.held = false; this.inst.vars.gate.setK(0); }
  fade(blocks) { if (!this.kill) { this.kill = 1 / blocks; } }
}

class Player { // one patch and its voices
  constructor(engine, sound) {
    this.engine = engine; this.sound = sound; this.key = Player.key(sound);
    this.knobs = { ...(sound.knobs || {}) }; this.want = { ...this.knobs }; this.names = Object.keys(this.knobs);
    this.prog = compile(sound.code, this.knobs);
    this.mono = !!sound.mono; this.max = this.mono ? 1 : clamp(sound.voices || 12, 1, 32);
    this.voices = []; this.free = []; this.update(sound);
    this.free.push(new Voice(this)); // warm one up so the first note is on time
  }
  static key(s) { return `${s.code}|${Object.keys(s.knobs || {}).join()}|${!!s.mono}|${s.voices || 0}`; }
  update(s) {
    this.sound = s; this.glide = Math.max(0, Number(s.glide) || 0); this.base = s.note === undefined ? null : toMidi(s.note); this.shift = Number(s.tune) || 0;
    this.gain = db((this.engine.levels[s.code] ?? 0) + (Number(s.level) || 0));
    for (const k of this.names) this.want[k] = Number(s.knobs[k]) || 0;
  }
  noteOn(note, vel, end, offset, seed) {
    if (this.base !== null) note = this.base;
    note += this.shift;
    const live = this.voices.filter((v) => !v.kill);
    if (this.mono && live.length) {
      const v = live[live.length - 1];
      if (v.held && v.age > 0) { v.start(note, vel, end, 0, 0, true); if (!this.glide) v.freq = v.target; return v; }
      for (const o of live) o.fade(3);
    } else if (live.length >= this.max) {
      let old = live.find((v) => !v.held) || live[0];
      old.fade(4);
    }
    const v = this.free.pop() || new Voice(this);
    v.start(note, vel, end, offset, seed, false);
    this.voices.push(v);
    return v;
  }
  /** adds its voices into L, R */
  render(L, R, n, beat, playing) {
    const e = this.engine;
    for (const k of this.names) { const d = this.want[k] - this.knobs[k]; this.knobs[k] = Math.abs(d) < 1e-5 ? this.want[k] : this.knobs[k] + d * 0.12; }
    const G = this.gain;
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const v = this.voices[i], { vars, knobs, out } = v.inst;
      if (v.held && playing && beat >= v.end - 1e-9) v.release();
      if (v.freq !== v.target) { const k = this.glide > 0 ? 1 - Math.exp(-n / (e.sr * this.glide * 0.35)) : 1; v.freq = Math.abs(v.target - v.freq) < 0.01 ? v.target : v.freq * Math.pow(v.target / v.freq, k); }
      vars.f.setK(v.freq); vars.t.setK(v.t); vars.bpm.setK(e.bpm); vars.bps.setK(e.bpm / 60);
      for (const k of this.names) knobs[k].setK(this.knobs[k]);
      const o = v.offset, m = n - o; v.offset = 0;
      v.inst.run(m);
      const a = out.L, b = out.R;
      let pk = 0, g = v.g * G;
      const step = v.kill ? (v.kill * G) / n : 0;
      for (let j = 0; j < m; j++) {
        const x = a[j], y = b[j];
        L[o + j] += x * g; R[o + j] += y * g;
        g -= step;
        if (x > pk) pk = x; else if (-x > pk) pk = -x;
      }
      if (!(pk < 50)) { v.kill = 1; pk = 0; for (let j = 0; j < n; j++) { if (!(Math.abs(L[j]) < 50)) L[j] = 0; if (!(Math.abs(R[j]) < 50)) R[j] = 0; } } // a patch that blew up is silenced, not sent to the speakers
      if (v.kill) v.g -= v.kill;
      v.t += m / e.sr; v.age++;
      if (pk > 2e-4) { v.heard = true; v.quiet = 0; } else v.quiet += m / e.sr;
      if (v.g <= 1e-4 || (v.quiet > (v.held ? 1.2 : 0.06) && (v.heard || !v.held)) || v.t > 90) { v.on = false; this.voices.splice(i, 1); if (this.free.length < 8) this.free.push(v); }
    }
  }
  releaseAll() { for (const v of this.voices) if (v.held) v.release(); }
}

class Chain { // a list of effects that survives edits: unchanged ones keep their tails
  constructor(engine) { this.e = engine; this.list = []; }
  update(fx) {
    const old = new Map(this.list.map((x) => [x.id + x.type, x]));
    this.list = fx.map((f) => { const x = old.get(f.id + f.type) || { id: f.id, type: f.type, run: FX[f.type].make(this.e.sr) }; x.off = !!f.off; x.base = { ...fxDefaults(f.type), ...f }; x.p = { ...x.base, ...(f.knobs ? { knobs: { ...f.knobs } } : {}) }; return x; });
  }
  run(L, R, n) { for (const x of this.list) if (!x.off) x.run(L, R, n, x.p, this.e); }
  find(id) { return this.list.find((x) => x.id === id); }
}

class Strip { // channel: sound → effects → level, pan, sends
  constructor(engine, id) { Object.assign(this, { engine, id, L: new Float32Array(BLOCK), R: new Float32Array(BLOCK), chain: new Chain(engine), players: new Map(), dying: [], sends: {}, sg: {}, gl: 0, gr: 0, peak: 0, sleep: 1e9, vol: 0, pan: 0, i: 0, ev: [], first: true }); }
  update(t, ev, audible) {
    this.t = t; this.vol = t.vol; this.pan = t.pan; this.audible = audible; this.sends = { ...t.sends }; this.ev = ev; this.chain.update(t.fx);
    const s = resolveSound(t.sound), want = new Map();
    this.kit = !!s?.kit;
    if (s?.kit) for (const [pad, v] of Object.entries(s.kit)) { const r = resolveSound(v); if (r?.code) want.set(pad, r); } else if (s?.code) want.set('', s);
    for (const [k, p] of this.players) { const w = want.get(k); if (!w || Player.key(w) !== p.key) { for (const v of p.voices) v.fade(12); this.dying.push(p); this.players.delete(k); } }
    for (const [k, w] of want) { const p = this.players.get(k); if (p) p.update(w); else try { this.players.set(k, new Player(this.engine, w)); } catch { /* reported when the edit was checked */ } }
  }
  trigger(pad, note, vel, end, offset, seed) {
    const p = this.players.get(this.kit ? pad : ''), e = this.engine;
    if (!p) return null;
    const ch = this.kit && p.sound.choke;
    if (ch) for (const [k, q] of this.players) if (k !== pad && q.sound.choke === ch) for (const v of q.voices) v.fade(5);
    this.sleep = 0;
    e.hits.set(this.id, e.now + offset);
    if (this.kit) e.hits.set(`${this.id}.${pad}`, e.now + offset);
    return p.noteOn(note, vel, end, offset, seed);
  }
  render(n, beat, playing) {
    const { L, R } = this;
    if (this.sleep > 3) { this.peak *= 0.8; this.live = false; return; }
    this.live = true;
    L.fill(0); R.fill(0);
    for (const p of this.players.values()) if (p.voices.length) {
      const pan = Number(p.sound.pan) || 0, pv = p.sound.vol;
      if (this.kit && (pan || pv)) { const { tl, tr } = this.engine; tl.fill(0); tr.fill(0); p.render(tl, tr, n, beat, playing); const g = db(Number(pv) || 0), a = g * Math.min(1, 1 - pan), b = g * Math.min(1, 1 + pan); for (let i = 0; i < n; i++) { L[i] += tl[i] * a; R[i] += tr[i] * b; } } else p.render(L, R, n, beat, playing);
    }
    if (this.dying.length) { for (const p of this.dying) p.render(L, R, n, beat, playing); this.dying = this.dying.filter((p) => p.voices.length); }
    this.chain.run(L, R, n);
    const on = this.audible ? db(this.vol) : 0, wl = on * Math.min(1, 1 - this.pan), wr = on * Math.min(1, 1 + this.pan);
    if (this.first) { this.gl = wl; this.gr = wr; this.first = false; }
    const dl = (wl - this.gl) / n, dr = (wr - this.gr) / n;
    let { gl, gr } = this, pk = 0, raw = 0;
    for (let i = 0; i < n; i++) { const x = L[i], y = R[i], q = Math.max(Math.abs(x), Math.abs(y)); if (q > raw) raw = q; gl += dl; gr += dr; L[i] = x * gl; R[i] = y * gr; const m = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (m > pk) pk = m; }
    this.gl = wl; this.gr = wr;
    this.peak = Math.max(pk, this.peak * 0.93);
    this.sleep = raw > 1e-5 ? 0 : this.sleep + n / this.engine.sr;
  }
}

export class Engine {
  constructor(sr = 44100) {
    Object.assign(this, { sr, bpm: 120, beats: 4, beat: 0, now: 0, playing: false, loop: null, samples: {}, levels: {}, hits: new Map(), strips: new Map(), buses: new Map(), order: [], targets: [], total: 16, sections: [], masterVol: 0, mg: 1 });
    this.beatBuf = new Float32Array(BLOCK); this.tl = new Float32Array(BLOCK); this.tr = new Float32Array(BLOCK);
    this.mL = new Float32Array(BLOCK); this.mR = new Float32Array(BLOCK);
    this.master = new Chain(this); this.limiter = new Limiter(sr); this.pl = 0; this.pr = 0; this.tap = null;
  }
  setSong(song, levels) {
    if (levels) Object.assign(this.levels, levels);
    this.song = song; this.bpm = song.bpm; this.beats = song.beats;
    const tl = timeline(song);
    this.total = tl.beats; this.sections = tl.sections;
    const solo = song.tracks.some((t) => t.solo), seen = new Set();
    this.order = song.tracks.map((t) => { seen.add(t.id); let s = this.strips.get(t.id); if (!s) this.strips.set(t.id, (s = new Strip(this, t.id))); s.update(t, tl.events[t.id], !t.mute && (!solo || t.solo)); return s; });
    for (const k of [...this.strips.keys()]) if (!seen.has(k)) this.strips.delete(k);
    const bs = new Set();
    this.busList = song.buses.map((b) => { bs.add(b.id); let x = this.buses.get(b.id); if (!x) this.buses.set(b.id, (x = { id: b.id, L: new Float32Array(BLOCK), R: new Float32Array(BLOCK), chain: new Chain(this), quiet: 9 })); x.vol = b.vol; x.chain.update(b.fx); return x; });
    for (const k of [...this.buses.keys()]) if (!bs.has(k)) this.buses.delete(k);
    this.master.update(song.master.fx); this.masterVol = song.master.vol;
    this.compileMoves(song);
    if (this.beat >= this.total) this.beat = 0;
    if (this.loop && this.loop[1] > this.total + 1e-6) this.loop = null;
    this.cue();
  }
  compileMoves(song) {
    const by = new Map();
    for (const s of this.sections) for (const m of s.sec.moves || []) {
      let t = by.get(m.on);
      if (!t) { t = this.target(song, m.on); if (!t) continue; t.segs = []; by.set(m.on, t); }
      t.segs.push({ from: s.start, to: s.end, pts: m.points.map(([b, v]) => [s.start + b * this.beats, v]) });
    }
    this.targets = [...by.values()];
  }
  target(song, on) {
    const { bus, master, track, rest } = splitTarget(on);
    const home = master ? this.master : bus ? this.buses.get(bus)?.chain : this.strips.get(track)?.chain, strip = this.strips.get(track), b = this.buses.get(bus);
    if (rest[0] === 'fx') { const f = home?.find(rest[1]); if (!f) return null; if (f.type === 'custom' && f.p.knobs && rest[2] in f.p.knobs) { const base = f.p.knobs[rest[2]]; return { base, set: (v) => { f.p.knobs[rest[2]] = v; } }; } const spec = FX[f.type].params[rest[2]]; return spec ? { base: f.base[rest[2]], log: spec.curve === 'log', set: (v) => { f.p[rest[2]] = clamp(v, spec.min, spec.max); } } : null; }
    if (rest[0] === 'vol') return master ? { base: this.masterVol, set: (v) => { this.masterVol = clamp(v, -60, 24); } } : b ? { base: b.vol, set: (v) => { b.vol = v; } } : strip ? { base: strip.vol, set: (v) => { strip.vol = clamp(v, -60, 12); } } : null;
    if (!strip) return null;
    if (rest[0] === 'pan') return { base: strip.pan, set: (v) => { strip.pan = clamp(v, -1, 1); } };
    if (rest[0] === 'send') return { base: strip.sends[rest[1]] || 0, set: (v) => { strip.sends[rest[1]] = Math.max(0, v); } };
    const p = strip.players.get(''), k = rest[0] === 'knobs' ? rest[1] : rest[0];
    return p && k in p.want ? { base: p.want[k], set: (v) => { p.want[k] = v; } } : null;
  }
  applyMoves(beat) {
    for (const t of this.targets) {
      let v = t.base;
      for (const s of t.segs) if (beat >= s.from - 1e-9 && beat < s.to - 1e-9) {
        const p = s.pts;
        if (beat <= p[0][0]) v = p[0][1];
        else if (beat >= p[p.length - 1][0]) v = p[p.length - 1][1];
        else for (let i = 1; i < p.length; i++) if (beat < p[i][0]) { const [a, x] = p[i - 1], [b, y] = p[i], k = (beat - a) / Math.max(1e-9, b - a); v = t.log && x > 0 && y > 0 ? x * Math.pow(y / x, k) : x + (y - x) * k; break; }
        break;
      }
      if (v !== t.last) { t.last = v; t.set(v); }
    }
  }
  cue() { // point every track at its next event
    for (const s of this.order) { let lo = 0, hi = s.ev.length; while (lo < hi) { const m = (lo + hi) >> 1; if (s.ev[m].beat < this.beat - 1e-9) lo = m + 1; else hi = m; } s.i = lo; }
  }
  play(beat) { if (beat !== undefined) this.seek(beat); if (this.loop && (this.beat < this.loop[0] || this.beat >= this.loop[1])) this.seek(this.loop[0]); this.playing = true; this.rest = null; }
  stop() { this.playing = false; this.releaseAll(); }
  seek(beat) { this.rest = null; this.beat = clamp(beat, 0, Math.max(0, this.total - 1e-6)); this.releaseAll(); this.cue(); }
  releaseAll() { for (const s of this.strips.values()) for (const p of s.players.values()) p.releaseAll(); }
  noteOn(track, note, vel = 0.8, pad) { return this.strips.get(track)?.trigger(pad ?? '', note, vel, Infinity, 0, (this.now * 7 + note) >>> 0); }
  noteOff(track, note, pad) { const s = this.strips.get(track); if (s) for (const [k, p] of s.players) if (pad === undefined || k === pad) for (const v of p.voices) if (v.held && v.end === Infinity && (v.note === note || p.base !== null || pad !== undefined)) v.release(); }
  block(n) {
    const { mL, mR, sr } = this, bps = this.bpm / 60, dB = (n * bps) / sr;
    for (let i = 0; i < n; i++) this.beatBuf[i] = this.beat + (this.playing ? (i * bps) / sr : 0);
    if (this.playing) {
      const end = this.loop ? this.loop[1] : this.total, b1 = Math.min(this.beat + dB, end);
      for (const s of this.order) while (s.i < s.ev.length && s.ev[s.i].beat < b1 - 1e-9) {
        const e = s.ev[s.i++], off = clamp(Math.round(((e.beat - this.beat) / bps) * sr), 0, n - 1);
        s.trigger(e.pad, e.note, e.vel, e.end, off, Math.imul(Math.round(e.beat * 960) + 1, 2654435761) ^ (e.note * 40503));
      }
    }
    if (this.targets.length) this.applyMoves(this.playing ? this.beat : this.rest ?? this.beat); // tails ring out at the final settings
    mL.fill(0); mR.fill(0);
    for (const b of this.busList || []) { b.L.fill(0); b.R.fill(0); }
    for (const s of this.order) {
      s.render(n, this.beat, this.playing);
      if (!s.live) continue;
      const { L, R } = s;
      for (let i = 0; i < n; i++) { mL[i] += L[i]; mR[i] += R[i]; }
      for (const b of this.busList) {
        const w = s.sends[b.id] || 0, g0 = s.sg[b.id] ?? w;
        s.sg[b.id] = w;
        if (w || g0) { let g = g0; const d = (w - g0) / n; b.quiet = 0; for (let i = 0; i < n; i++) { g += d; b.L[i] += L[i] * g; b.R[i] += R[i] * g; } }
      }
      if (this.tap) this.tap(s.id, L, R, n);
    }
    for (const b of this.busList || []) {
      if (b.quiet > 40) continue;
      b.chain.run(b.L, b.R, n);
      const g = db(b.vol); let pk = 0;
      for (let i = 0; i < n; i++) { const x = b.L[i] * g, y = b.R[i] * g; mL[i] += x; mR[i] += y; if (Math.abs(x) > pk) pk = Math.abs(x); }
      b.quiet = pk > 1e-5 ? 0 : b.quiet + n / sr;
      if (this.tap) { for (let i = 0; i < n; i++) { b.L[i] *= g; b.R[i] *= g; } this.tap(`bus:${b.id}`, b.L, b.R, n); }
    }
    this.master.run(mL, mR, n);
    const g = db(this.masterVol), d = (g - this.mg) / n; let k = this.mg;
    for (let i = 0; i < n; i++) { k += d; mL[i] *= k; mR[i] *= k; }
    this.mg = g;
    this.limiter.run(mL, mR, n);
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) { const x = Math.abs(mL[i]), y = Math.abs(mR[i]); if (x > a) a = x; if (y > b) b = y; }
    this.pl = Math.max(a, this.pl * 0.94); this.pr = Math.max(b, this.pr * 0.94);
    this.now += n;
    if (this.playing) {
      this.beat += dB;
      const end = this.loop ? this.loop[1] : this.total;
      if (this.beat >= end - 1e-9) {
        if (this.loop) { this.beat = this.loop[0] + Math.max(0, this.beat - end); this.releaseAll(); this.cue(); } else { this.stop(); this.rest = this.total - 1e-6; this.beat = 0; this.cue(); }
      }
    }
  }
  process(L, R, N = L.length) { for (let i = 0; i < N; i += BLOCK) { const n = Math.min(BLOCK, N - i); this.block(n); for (let j = 0; j < n; j++) { L[i + j] = this.mL[j]; R[i + j] = this.mR[j]; } } }
}

// ───────────────────────────── level matching ─────────────────────────────
// Patches come out at wildly different loudness. Each one is measured once so that
// "0 dB" means the same thing for a sub bass, a bell and something Claude just made up.
const levelCache = new Map();
export function measureLevel(sound, samples = {}, drum = sound.note !== undefined) {
  const key = `${sound.code}|${sound.mono ? 1 : 0}|${sound.note ?? ''}|${drum}`;
  if (levelCache.has(key)) return levelCache.get(key);
  let lvl = 0;
  try {
    const sr = 22050, e = new Engine(sr); e.samples = samples;
    const mid = Object.fromEntries(Object.keys(sound.knobs || {}).map((k) => [k, 0.5]));
    let loud = 0, peak = 0;
    for (const note of drum ? [60] : [43, 60]) {
      const p = new Player(e, { ...sound, knobs: mid, level: 0, tune: 0 }), L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
      p.noteOn(note, 0.8, Infinity, 0, 1);
      let w = 0, c = 0, z = 0, zr = 0, l1 = 0, l2 = 0, grow = 0, was = 0;
      for (let b = 0; b < (sr * 1.1) / BLOCK || (grow > 1.05 && b < (sr * 10) / BLOCK); b++) { // keep going while it is still swelling
        L.fill(0); R.fill(0); p.render(L, R, BLOCK, 0, false);
        for (let i = 0; i < BLOCK; i++) { // rough ear weighting: less low end, a little more presence
          const x = L[i], y = R[i]; peak = Math.max(peak, Math.abs(x), Math.abs(y));
          z += (x - z) * 0.03; zr += (y - zr) * 0.03; l1 += (x - l1) * 0.4; l2 += (y - l2) * 0.4;
          const a = x - z * 0.85 + (x - l1) * 0.5, d = y - zr * 0.85 + (y - l2) * 0.5; w += a * a + d * d; c += 2;
        }
        if (c >= sr * 0.2) { loud = Math.max(loud, w / c); grow = w / c / (was + 1e-9); was = w / c; w = 0; c = 0; }
      }
    }
    if (peak > 1e-5) lvl = clamp(drum ? -6 - 20 * Math.log10(peak) : Math.min(-19 - 10 * Math.log10(loud + 1e-12), -2 - 20 * Math.log10(peak)), -40, 40);
  } catch { lvl = 0; }
  levelCache.set(key, lvl);
  return lvl;
}
/** Loudness trims for every patch used in the song, keyed by code. */
export function levelsFor(song, samples) {
  const out = {}, visit = (s, drum) => { const r = resolveSound(s); if (!r) return; if (r.kit) Object.values(r.kit).forEach((x) => visit(x, true)); else if (r.code) out[r.code] = measureLevel(r, samples, drum || r.note !== undefined); };
  for (const t of song.tracks) visit(t.sound, false);
  return out;
}

/** Render a song, or beats from..to of it, to two Float32Arrays. */
export function render(song, { sr = 44100, from = 0, to, tail = 2.5, samples = {}, only, tap, onProgress, onEngine } = {}) {
  const er = sr / (song.speed || 1); // a slowed song is made at a higher rate and played back at the normal one
  const e = new Engine(er); e.samples = samples;
  if (only) song = { ...song, tracks: song.tracks.map((t) => ({ ...t, solo: false, mute: !only.includes(t.id) })) };
  e.setSong(song, levelsFor(song, samples));
  to = Math.min(to ?? e.total, e.total);
  if (to < e.total) for (const s of e.order) s.ev = s.ev.filter((x) => x.beat < to - 1e-9);
  const body = Math.round(((to - from) * 60 * er) / song.bpm), N = body + Math.round(tail * sr), L = new Float32Array(N), R = new Float32Array(N);
  e.tap = tap ?? null; onEngine?.(e); e.maxReduction = 0; e.play(from);
  for (let i = 0, k = 0; i < N; i += BLOCK, k++) {
    if (i >= body && e.playing) e.stop();
    const n = Math.min(BLOCK, N - i);
    e.pos = i;
    e.block(BLOCK);
    if (e.limiter.reduction > e.maxReduction) e.maxReduction = e.limiter.reduction;
    L.set(n === BLOCK ? e.mL : e.mL.subarray(0, n), i); R.set(n === BLOCK ? e.mR : e.mR.subarray(0, n), i);
    if (onProgress && k % 2000 === 0) onProgress(i / N);
  }
  return { L, R, sr, body };
}

/** Stereo WAV file bytes. */
export function toWav({ L, R, sr }, bits = 24) {
  const n = L.length, by = bits / 8, buf = new ArrayBuffer(44 + n * 2 * by), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2 * by, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2 * by, true); v.setUint16(32, 2 * by, true); v.setUint16(34, bits, true); str(36, 'data'); v.setUint32(40, n * 2 * by, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (const c of [L, R]) {
    const x = clamp(c[i], -1, 1);
    if (bits === 24) { const s = Math.round(x * 8388607); v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); } else v.setInt16(o, Math.round(x * 32767 + (Math.random() - Math.random()) * 0.5), true);
    o += by;
  }
  return buf;
}
