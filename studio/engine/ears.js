// How Claude hears. Renders the song offline and turns the audio into a short
// written report: loudness, balance, width, energy per bar, who masks whom, the chords.
import { render } from './engine.js';
import { timeline, scaleOf, noteName, useFlats, resolveSound } from './song.js';

const dB = (x) => 10 * Math.log10(x + 1e-12);
const N = 4096;
const COS = new Float64Array(N / 2), SIN = new Float64Array(N / 2), HANN = new Float64Array(N), REV = new Uint16Array(N);
for (let i = 0; i < N / 2; i++) { COS[i] = Math.cos((2 * Math.PI * i) / N); SIN[i] = Math.sin((2 * Math.PI * i) / N); }
for (let i = 0; i < N; i++) { HANN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); let r = 0; for (let b = 0; b < 12; b++) r |= ((i >> b) & 1) << (11 - b); REV[i] = r; }
const re = new Float64Array(N), im = new Float64Array(N);
/** power spectrum of x[at .. at+4096] */
export function spectrum(x, at, out) {
  for (let i = 0; i < N; i++) { re[REV[i]] = (x[at + i] || 0) * HANN[i]; im[i] = 0; }
  for (let s = 2; s <= N; s <<= 1) {
    const h = s >> 1, st = N / s;
    for (let i = 0; i < N; i += s) for (let j = 0, k = 0; j < h; j++, k += st) {
      const a = i + j, b = a + h, c = COS[k], d = SIN[k], tr = re[b] * c + im[b] * d, ti = im[b] * c - re[b] * d;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
  for (let i = 0; i < N / 2; i++) out[i] = re[i] * re[i] + im[i] * im[i];
  return out;
}
export const BANDS = [['sub', 20, 60], ['bass', 60, 150], ['low mids', 150, 400], ['mids', 400, 1000], ['upper mids', 1000, 3000], ['presence', 3000, 7000], ['air', 7000, 16000]];
const TYPICAL = [-6.5, -3.2, -6, -9, -11, -15.5, -20.5]; // share of total energy in a typical finished record, dB
const bandSum = (P, sr) => BANDS.map(([, a, b]) => { let s = 0; for (let k = Math.max(1, Math.round((a * N) / sr)), e = Math.round((b * N) / sr); k < e; k++) s += P[k]; return s; });

function kWeight(x, sr) { // ITU loudness weighting
  const y = new Float32Array(x.length);
  const mk = (type, f, q, g) => { const w = (2 * Math.PI * f) / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q), A = Math.pow(10, g / 40); if (type === 'hp') { const a0 = 1 + al; return [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - al) / a0]; } const k = 2 * Math.sqrt(A) * al, a0 = A + 1 - (A - 1) * c + k; return [(A * (A + 1 + (A - 1) * c + k)) / a0, (-2 * A * (A - 1 + (A + 1) * c)) / a0, (A * (A + 1 + (A - 1) * c - k)) / a0, (2 * (A - 1 - (A + 1) * c)) / a0, (A + 1 - (A - 1) * c - k) / a0]; };
  const a = mk('shelf', 1682, 0.707, 4), b = mk('hp', 38, 0.5, 0);
  let p = 0, q = 0, r = 0, s = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], u = a[0] * v + p; p = a[1] * v - a[3] * u + q; q = a[2] * v - a[4] * u; const w = b[0] * u + r; r = b[1] * u - b[3] * w + s; s = b[2] * u - b[4] * w; y[i] = w; }
  return y;
}
function lufs(kl, kr, a, b, sr) { // gated, over samples a..b
  const w = Math.round(sr * 0.4), h = w >> 2, bl = [];
  a = Math.max(0, Math.floor(a)); b = Math.min(kl.length, Math.floor(b));
  if (b - a < w) { let s = 0; for (let i = a; i < b; i++) s += kl[i] ** 2 + kr[i] ** 2; return -0.691 + dB(s / Math.max(1, b - a)); }
  for (let i = a; i + w <= b; i += h) { let s = 0; for (let j = i; j < i + w; j += 2) s += kl[j] ** 2 + kr[j] ** 2; bl.push((s * 2) / w); }
  const mean = (l) => l.reduce((x, y) => x + y, 0) / Math.max(1, l.length);
  const g1 = bl.filter((x) => -0.691 + dB(x) > -70), gate = dB(mean(g1)) - 10;
  return -0.691 + dB(mean(g1.filter((x) => dB(x) > gate)));
}

// ───────────────────────────── harmony from the notes ─────────────────────────────
const CHORDS = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]], ['m9', [0, 2, 3, 7, 10]], ['maj9', [0, 2, 4, 7, 11]], ['9', [0, 2, 4, 7, 10]], ['sus2', [0, 2, 7]], ['sus4', [0, 5, 7]], ['dim', [0, 3, 6]], ['m7b5', [0, 3, 6, 10]], ['aug', [0, 4, 8]], ['add9', [0, 2, 4, 7]], ['m(add9)', [0, 2, 3, 7]], ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]], ['5', [0, 7]], ['m11', [0, 2, 3, 5, 7, 10]], ['7sus4', [0, 5, 7, 10]], ['maj7#11', [0, 4, 6, 7, 11]]];
export function chordName(w, bass, flats) { // w: 12 weights
  const max = Math.max(...w);
  if (!max) return '–';
  const on = w.map((x) => x > max * 0.16);
  if (on.filter(Boolean).length === 1) return noteName(on.indexOf(true) + 60, flats).replace(/-?\d+$/, '');
  let best = null;
  for (let r = 0; r < 12; r++) { if (!on[r]) continue; for (const [n, t] of CHORDS) { let s = 0; for (let i = 0; i < 12; i++) { const inC = t.includes(i), v = w[(r + i) % 12] / max; s += inC ? (on[(r + i) % 12] ? v : -0.75) : -v * 1.05; } if (r === bass) s += 0.6; s -= t.length * 0.02; if (!best || s > best.s) best = { s, r, n }; } }
  const nm = (p) => noteName(p + 60, flats).replace(/-?\d+$/, '');
  return nm(best.r) + best.n + (bass !== null && bass !== best.r ? '/' + nm(bass) : '');
}
export function harmony(song) {
  const { sections, events } = timeline(song), flats = useFlats(song.key), scale = scaleOf(song.key), out = [], odd = new Map();
  const pitched = song.tracks.filter((t) => !resolveSound(t.sound)?.kit && !t.mute && resolveSound(t.sound)?.group !== 'Effect');
  for (const s of sections) {
    const names = [];
    for (let b = 0; b < s.bars; b++) {
      const a = s.start + b * song.beats, z = a + song.beats, w = Array(12).fill(0); let low = null;
      for (const t of pitched) for (const e of events[t.id]) { if (e.beat >= z) break; const d = Math.min(e.end, z) - Math.max(e.beat, a); if (d <= 0.05) continue; w[e.note % 12] += d * e.vel; if (low === null || e.note < low.n || (e.note === low.n && d > low.d)) low = { n: e.note, d }; if (scale && !scale.set.has(e.note % 12)) odd.set(`${t.name} ${noteName(e.note, flats)}`, (odd.get(`${t.name} ${noteName(e.note, flats)}`) || 0) + 1); }
      names.push(chordName(w, low ? low.n % 12 : null, flats));
    }
    let k = 1; while (k < names.length && !names.every((n, i) => n === names[i % k])) k++;
    out.push({ section: s.name, chords: names.slice(0, k) });
  }
  return { sections: out, outside: [...odd].sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x[0]) };
}

// ───────────────────────────── listening ─────────────────────────────
export function listen(song, { from, to, samples, sr = 44100, onProgress, keepAudio } = {}) {
  const tl = timeline(song), a = from ?? 0, z = Math.min(to ?? tl.beats, tl.beats), spb = (60 * sr) / song.bpm / (song.speed || 1);
  const T = new Map(), P = new Float64Array(N / 2);
  const tap = (id, L, R, n) => {
    if (id.startsWith('bus:')) return;
    let t = T.get(id);
    if (!t) T.set(id, (t = { buf: new Float32Array(N), n: 0, sum: Array(7).fill(0), frames: [], peak: 0, side: 0, mid: 0 }));
    const p = Math.floor(engine.pos / N);
    if (t.frame !== p) { if (t.n) flush(t); t.frame = p; t.n = 0; t.buf.fill(0); }
    const o = engine.pos % N;
    for (let i = 0; i < n; i++) { const m = (L[i] + R[i]) * 0.5; t.buf[o + i] = m; t.mid += m * m; t.side += ((L[i] - R[i]) * 0.5) ** 2; const q = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (q > t.peak) t.peak = q; }
    t.n = 1;
  };
  const flush = (t) => { spectrum(t.buf, 0, P); const b = bandSum(P, sr); b.forEach((x, i) => { t.sum[i] += x; }); t.frames[t.frame] = b; };
  let engine = null;
  const r = render(song, { sr, from: a, to: z, samples, onProgress, tail: z >= tl.beats - 1e-6 ? 2.5 : 0.3, tap, onEngine: (e) => { engine = e; } });
  for (const t of T.values()) if (t.n) flush(t);
  const { L, R, body } = r, kl = kWeight(L, sr), kr = kWeight(R, sr);
  let peak = 0, lr = 0, ll = 0, rr = 0;
  for (let i = 0; i < L.length; i++) { const x = L[i], y = R[i], q = Math.max(Math.abs(x), Math.abs(y)); if (q > peak) peak = q; lr += x * y; ll += x * x; rr += y * y; }
  const loud = lufs(kl, kr, 0, body, sr), total = Array(7).fill(0), mono = new Float32Array(L.length), sd = new Float32Array(L.length), sideB = Array(7).fill(0);
  for (let i = 0; i < L.length; i++) { mono[i] = (L[i] + R[i]) * 0.5; sd[i] = (L[i] - R[i]) * 0.5; }
  for (let i = 0; i + N <= body; i += N) { bandSum(spectrum(mono, i, P), sr).forEach((x, k) => { total[k] += x; }); bandSum(spectrum(sd, i, P), sr).forEach((x, k) => { sideB[k] += x; }); }
  const sumAll = total.reduce((x, y) => x + y, 0) || 1, shares = total.map((x) => dB(x / sumAll));
  const bars = [], bar = song.beats * spb;
  for (let i = 0; i * bar < body - 1; i++) bars.push(Math.round(lufs(kl, kr, i * bar, Math.min(body, (i + 1) * bar), sr) * 10) / 10);
  const wave = []; const step = body / Math.max(1, Math.round(((z - a) / song.beats) * 8));
  for (let i = 0; i < body - 1; i += step) { let s = 0, n = 0; for (let j = Math.floor(i); j < i + step && j < body; j += 3) { s += mono[j] * mono[j]; n++; } wave.push(Math.sqrt(s / Math.max(1, n))); }
  const secs = tl.sections.filter((s) => s.end > a && s.start < z).map((s) => ({ name: s.name, id: s.id, lufs: lufs(kl, kr, Math.max(0, (s.start - a) * spb), Math.min(body, (s.end - a) * spb), sr) }));
  const W = [-14, -5, -1, 0, 1.5, 3.5, 3]; // rough ear weighting per band
  const tracks = song.tracks.map((t) => {
    const x = T.get(t.id);
    if (!x || !x.sum.some((v) => v > 1e-6)) return { id: t.id, name: t.name, silent: true, idle: t.mute || !tl.events[t.id].some((e) => e.beat < z && e.end > a) };
    const act = x.frames.filter((f) => f && f.reduce((p, q) => p + q, 0) > 1e-3), e = x.sum.reduce((s, v, i) => s + v * Math.pow(10, W[i] / 10), 0) / Math.max(1, act.length);
    const all = x.sum.reduce((p, q) => p + q, 0), main = x.sum.map((v, i) => [v / all, BANDS[i][0]]).filter((v) => v[0] > 0.18).sort((p, q) => q[0] - p[0]).map((v) => v[1]);
    return { id: t.id, name: t.name, level: dB(e), main, peak: 20 * Math.log10(x.peak + 1e-9), width: x.side / (x.mid + x.side + 1e-12), frames: x.frames, active: act.length };
  });
  const top = Math.max(...tracks.filter((t) => !t.silent).map((t) => t.level), -200);
  for (const t of tracks) if (!t.silent) t.rel = t.level - top;
  const clashes = [];
  const live = tracks.filter((t) => !t.silent);
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) for (let b = 0; b < 6; b++) {
    let both = 0, tot = 0, cnt = 0;
    for (let f = 0; f < live[i].frames.length; f++) { const p = live[i].frames[f]?.[b] || 0, q = live[j].frames[f]?.[b] || 0; both += Math.min(p, q); if (p > 0.02 && q > 0.02) cnt++; }
    for (const t of live) for (const f of t.frames) tot += f?.[b] || 0;
    const s = (2 * both) / (tot + 1e-9);
    if (s > 0.3 && cnt > 8) clashes.push({ a: live[i].name, b: live[j].name, band: BANDS[b][0], s });
  }
  clashes.sort((x, y) => y.s - x.s);
  const res = {
    seconds: body / sr, lufs: loud, peak: 20 * Math.log10(peak + 1e-9), crest: 20 * Math.log10(peak + 1e-9) - dB((ll + rr) / 2 / L.length), reduction: engine?.maxReduction || 0,
    balance: BANDS.map(([n], i) => ({ band: n, share: shares[i], off: shares[i] - TYPICAL[i] })), width: sideB.slice(3).reduce((x, y) => x + y, 0) / (total.slice(3).reduce((x, y) => x + y, 0) + sideB.slice(3).reduce((x, y) => x + y, 0) + 1e-12), lowWidth: sideB[1] / (total[1] + sideB[1] + 1e-12), corr: lr / Math.sqrt(ll * rr + 1e-12),
    bars, firstBar: Math.round(a / song.beats) + 1, wave, sections: secs, tracks: tracks.map(({ frames, ...t }) => t), clashes: clashes.slice(0, 5), harmony: harmony(song),
  };
  if (keepAudio) res.audio = r;
  res.warnings = warnings(res, song);
  return res;
}

function warnings(r) {
  const w = [];
  if (r.lufs < -60) return ['Nothing is sounding in this range.'];
  if (r.reduction > 6) w.push(`The limiter is pulling down ${r.reduction.toFixed(0)} dB at the loudest point, so the mix is being squashed. Lower master.vol or the loudest tracks.`);
  if (r.lufs < -20) w.push(`Quiet at ${r.lufs.toFixed(1)} LUFS. Raise master.vol by about ${Math.round(-13 - r.lufs)} dB if it should compete with released music.`);
  if (r.lufs > -7.5) w.push(`Very loud at ${r.lufs.toFixed(1)} LUFS, transients will be flat.`);
  for (const b of r.balance) if (Math.abs(b.off) > 6) w.push(`${b.band[0].toUpperCase() + b.band.slice(1)} ${b.off > 0 ? 'heavy' : 'thin'} by ${Math.abs(b.off).toFixed(0)} dB against a typical record.`);
  if (r.lowWidth > 0.2) w.push('The bass range is wide, which weakens it on big systems and in mono.');
  if (r.corr < 0.1) w.push('Left and right are nearly unrelated, parts may vanish in mono.');
  for (const t of r.tracks) if (t.silent) { if (!t.idle) w.push(`${t.name} makes no sound although it has notes here.`); } else if (t.rel < -26) w.push(`${t.name} is barely audible (${t.rel.toFixed(0)} dB below the loudest track).`);
  return w;
}

/** The report as text, the form Claude reads. */
export function reportText(r) {
  const f = (x, d = 1) => x.toFixed(d), L = [];
  L.push(`Heard ${f(r.seconds, 0)} s. Loudness ${f(r.lufs)} LUFS (streaming masters sit around −14 to −8), peak ${f(r.peak)} dB, crest ${f(r.crest)} dB, limiter max ${f(r.reduction)} dB, stereo width above the lows ${f(r.width * 100, 0)}% (10–35% is common).`);
  L.push(`Tonal balance vs a typical record: ${r.balance.map((b) => `${b.band} ${b.off >= 0 ? '+' : '−'}${f(Math.abs(b.off), 0)}`).join(', ')} dB.`);
  L.push(`Sections (LUFS): ${r.sections.map((s) => `${s.name} ${f(s.lufs)}`).join(', ')}.`);
  if (r.bars.length <= 160) L.push(`Per bar from ${r.firstBar}: ${r.bars.map((b) => f(Math.max(-60, b), 0)).join(' ')}`);
  L.push(`Tracks by perceived level (relative to loudest): ${[...r.tracks].filter((t) => !t.silent).sort((a, b) => b.rel - a.rel).map((t) => `${t.id} ${f(t.rel, 0)} [${t.main.join('/')}]`).join(', ')}.`);
  if (r.clashes.length) L.push(`Sharing the same space: ${r.clashes.map((c) => `${c.a} and ${c.b} in the ${c.band}`).join('; ')}.`);
  L.push(`Chords per bar: ${r.harmony.sections.map((s) => `${s.section}: ${s.chords.join(' | ')}`).join('; ')}.`);
  if (r.harmony.outside.length) L.push(`Notes outside the key: ${r.harmony.outside.join(', ')} (fine if intended).`);
  if (r.warnings.length) L.push(`Worth a look: ${r.warnings.join(' ')}`);
  return L.join('\n');
}
