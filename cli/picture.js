// One PNG that shows a render: waveform, spectrogram, and every track's notes.
import zlib from 'node:zlib';
import { spectrum } from '../studio/engine/ears.js';
import { timeline, resolveSound } from '../studio/engine/song.js';
const PAL = [[229, 72, 45], [242, 160, 20], [40, 150, 95], [20, 140, 160], [50, 95, 205], [125, 80, 195], [225, 100, 150], [140, 95, 60], [110, 125, 140], [170, 170, 30]];
export function picture(song, r, { from = 0, to } = {}) {
  const W = 1400, wh = 110, sh = 380, lane = 34, H = wh + sh + song.tracks.length * lane + 6, px = Buffer.alloc(W * H * 3, 18), tl = timeline(song);
  to ??= tl.beats;
  const put = (x, y, c, a = 1) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 3; for (let i = 0; i < 3; i++) px[o + i] = px[o + i] * (1 - a) + c[i] * a; };
  const { L, R, body, sr } = r.audio, xb = (b) => Math.round(((b - from) / (to - from)) * (W - 1));
  for (let x = 0; x < W; x++) { let m = 0, s = 0, n = 0; for (let i = Math.floor((x * body) / W); i < ((x + 1) * body) / W; i += 2) { const v = Math.max(Math.abs(L[i]), Math.abs(R[i])); m = Math.max(m, v); s += v * v; n++; } const a = Math.round((m * wh) / 2), b = Math.round((Math.sqrt(s / n) * wh) / 2); for (let y = -a; y <= a; y++) put(x, wh / 2 + y, [120, 130, 150]); for (let y = -b; y <= b; y++) put(x, wh / 2 + y, [235, 240, 250]); }
  const mono = new Float32Array(body); for (let i = 0; i < body; i++) mono[i] = (L[i] + R[i]) / 2;
  const P = new Float64Array(2048);
  for (let x = 0; x < W; x++) { spectrum(mono, Math.floor((x * Math.max(1, body - 4096)) / W), P); for (let y = 0; y < sh; y++) { const f = 30 * Math.pow(18000 / 30, 1 - y / sh), k = Math.max(1, (f * 4096) / sr), hi = Math.max(k + 1, (f * 1.02 * 4096) / sr); let v = 0; for (let i = Math.floor(k); i < hi; i++) v = Math.max(v, P[i] || 0); const d = Math.max(0, Math.min(1, (10 * Math.log10(v * f / 400 + 1e-9) + 28) / 78)); put(x, wh + y, [255 * Math.min(1, d * 1.7), 255 * Math.max(0, d * 1.5 - 0.45), 255 * Math.max(0, Math.min(1, d < 0.45 ? d * 1.4 : 1.1 - d))]); } }
  song.tracks.forEach((t, i) => { const y0 = wh + sh + i * lane + 4, ev = tl.events[t.id], kit = resolveSound(t.sound)?.kit, pads = kit ? Object.keys(kit) : null, ns = ev.map((e) => e.note), lo = Math.min(...ns), hi = Math.max(...ns, lo + 1); for (const e of ev) { if (e.end < from || e.beat > to) continue; const y = y0 + Math.round((kit ? pads.indexOf(e.pad) / Math.max(1, pads.length - 1) : 1 - (e.note - lo) / (hi - lo)) * (lane - 8)); for (let x = xb(e.beat); x <= Math.max(xb(e.beat) + 1, xb(e.end) - 1); x++) { put(x, y, PAL[t.color], 0.4 + e.vel * 0.6); put(x, y + 1, PAL[t.color], 0.4 + e.vel * 0.6); } } });
  for (const s of tl.sections) if (s.start >= from && s.start < to) for (let y = 0; y < H; y++) put(xb(s.start), y, [255, 255, 255], 0.5);
  const raw = Buffer.alloc((W * 3 + 1) * H); for (let y = 0; y < H; y++) px.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
  const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); const o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE((c ^ 0xffffffff) >>> 0, b.length + 4); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(H, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
