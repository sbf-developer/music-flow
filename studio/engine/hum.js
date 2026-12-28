// From a recording of someone humming, singing or beatboxing to notes and hits.
import { scaleOf } from './song.js';
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const median = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];

function down(x, sr, want = 11025) { // average down; enough for a voice
  const k = sr / want, n = Math.floor(x.length / k), y = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = Math.floor(i * k); j < (i + 1) * k; j++) { s += x[j]; c++; } y[i] = s / c; }
  return y;
}
/** pitch per 10 ms: MIDI number or null, plus loudness */
export function pitchTrack(pcm, rate) {
  const sr = 11025, x = down(pcm, rate, sr), hop = 110, W = 512, out = [], lo = Math.floor(sr / 900), hi = Math.floor(sr / 70);
  for (let at = 0; at + W + hi < x.length; at += hop) {
    let e = 0; for (let i = 0; i < W; i++) e += x[at + i] ** 2;
    const rms = Math.sqrt(e / W); let best = 0; const d = new Float32Array(hi + 2); let sum = 0;
    if (rms > 0.002) for (let l = 1; l <= hi; l++) { let s = 0; for (let i = 0; i < W; i += 2) { const v = x[at + i] - x[at + i + l]; s += v * v; } sum += s; d[l] = (s * l) / (sum + 1e-9); } // normalised difference, as in YIN
    if (rms > 0.002) { let low = lo; for (let l = lo; l < hi; l++) if (d[l] < d[low]) low = l; const lim = Math.max(0.06, d[low] + 0.05); if (d[low] < 0.3) for (let l = lo; l < hi; l++) if (d[l] < lim && d[l] <= d[l + 1]) { best = l; break; } }
    if (best) { const a = d[best - 1], b = d[best], c = d[best + 1], sh = clamp((a - c) / (2 * (a - 2 * b + c) || 1), -0.5, 0.5); out.push({ m: 69 + 12 * Math.log2(sr / (best + sh) / 440), rms }); } else out.push({ m: null, rms });
  }
  return { frames: out, dt: hop / sr };
}
/** shift that makes the starts sit best on the grid, in seconds */
function align(starts, step) { let best = 0, err = 1e9; for (let o = -0.25; o <= 0.12; o += 0.01) { let e = Math.abs(o + 0.06) * 0.15; for (const s of starts) { const q = (s + o) / step; e += (Math.abs(q - Math.round(q)) * step) / starts.length; } if (e < err) { err = e; best = o; } } return best; }

export function hummed(pcm, rate, { bpm, key, beats, range = [48, 84] }) {
  const { frames, dt } = pitchTrack(pcm, rate), top = Math.max(...frames.map((f) => f.rms), 1e-6), gate = Math.max(0.004, top * 0.09), notes = [];
  let cur = null;
  const end = (i) => { if (cur && cur.p.length >= 7) notes.push({ s: cur.i * dt, e: i * dt, m: median(cur.p), v: Math.max(...cur.r) / top }); cur = null; };
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i], on = f.m !== null && f.rms > gate;
    if (!on) { if (cur && ++cur.gap > 4) end(i - cur.gap); continue; }
    if (cur) { const m = median(cur.p.slice(-9)), ahead = frames.slice(i, i + 6).filter((q) => q.m !== null), moved = ahead.length > 3 && Math.abs(median(ahead.map((q) => q.m)) - m) > 0.62, dip = cur.r.length > 9 && Math.min(...cur.r.slice(-5)) < 0.4 * Math.max(...cur.r) && f.rms > 1.5 * Math.min(...cur.r.slice(-5)); if (moved || dip) end(i); }
    cur ||= { i, p: [], r: [], gap: 0 }; cur.p.push(f.m); cur.r.push(f.rms); cur.gap = 0;
  }
  end(frames.length);
  if (!notes.length) return [];
  const spb = 60 / bpm, off = align(notes.map((n) => n.s), spb / 4), tune = median(notes.map((n) => n.m - Math.round(n.m))), scale = scaleOf(key), out = [];
  let shift = 0; const mid = median(notes.map((n) => n.m)); while (mid + shift < range[0]) shift += 12; while (mid + shift > range[1]) shift -= 12;
  for (const n of notes) {
    const start = Math.max(0, Math.round(((n.s + off) / spb) * 4) / 4), len = Math.max(0.25, Math.round(((n.e - n.s) / spb) * 4) / 4), raw = n.m - tune + shift; let p = Math.round(raw);
    if (scale && !scale.set.has(((p % 12) + 12) % 12)) p = Math.abs(raw - (p - 1)) < Math.abs(raw - (p + 1)) ? p - 1 : p + 1;
    if (start >= beats) continue;
    const prev = out.at(-1); if (prev && prev.start === start) { if (len > prev.len) out.pop(); else continue; } if (prev && prev.start + prev.len > start) prev.len = Math.max(0.25, start - prev.start);
    out.push({ start, note: p, len: Math.min(len, beats - start), vel: +(0.5 + 0.45 * n.v).toFixed(2) });
  }
  return out;
}

export function beatboxed(pcm, rate, { bpm, beats, pads }) {
  const sr = rate, hop = Math.round(sr * 0.005), env = []; let hits = [];
  for (let i = 0; i + hop < pcm.length; i += hop) { let s = 0; for (let j = 1; j < hop; j++) s += pcm[i + j] ** 2 + 6 * (pcm[i + j] - pcm[i + j - 1]) ** 2; env.push(Math.sqrt(s / hop)); }
  const top = Math.max(...env, 1e-6); let last = -99;
  for (let i = 0; i < 12; i++) env.unshift(0); // quiet run-up
  for (let i = 12; i < env.length; i++) { const before = Math.min(env[i - 1], env[i - 2]), slow = env.slice(Math.max(0, i - 12), i).reduce((a, b) => a + b, 0) / Math.min(12, i); if (env[i] > top * 0.07 && env[i] > slow * 1.7 && env[i] > before * 1.35 && i - last > 14) { last = i; hits.push(i - 12); } }
  hits = hits.map((i) => { const a = i * hop, n = Math.min(pcm.length - a, Math.round(sr * 0.045)); let lo = 0, z = 0, hi = 0, pk = 0; for (let j = 1; j < n; j++) { const x = pcm[a + j]; z += (x - z) * 0.035; lo += z * z; hi += (x - pcm[a + j - 1]) ** 2; pk = Math.max(pk, Math.abs(x)); } return { t: (i * hop) / sr, bright: Math.log(hi / (lo + 1e-9)), pk }; });
  if (!hits.length) return {};
  const spb = 60 / bpm, off = align(hits.map((h) => h.t), spb / 4), steps = Math.round(beats * 4), row = {}, pick = (...n) => n.find((x) => pads.includes(x)) || pads[0], b = hits.map((h) => h.bright).sort((x, y) => x - y), lo = b[0], hi = b.at(-1), pkTop = Math.max(...hits.map((h) => h.pk)), cls = (v) => (v < -3 ? 0 : v < 4 ? 1 : 2), one = cls(lo) === cls(hi);
  for (const x of hits) { const s = Math.round(((x.t + off) / spb) * 4); if (s < 0 || s >= steps) continue; const kind = one && hi - lo > 2.5 ? (x.bright < (lo + hi) / 2 ? 0 : 1) : cls(x.bright), pad = kind === 0 ? pick('kick') : kind === 1 ? pick('snare', 'clap', 'rim') : pick('hat', 'shaker'); row[pad] ||= Array(steps).fill('.'); row[pad][s] = x.pk > pkTop * 0.75 ? 'x' : String(clamp(Math.round((x.pk / pkTop) * 9), 3, 7)); }
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v.join('')]));
}
