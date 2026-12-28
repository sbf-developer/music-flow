/** Read a WAV file to one mono channel. */
export function parseWav(buf) {
  const v = new DataView(buf), tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let o = 12, fmt = null;
  while (o + 8 <= v.byteLength) {
    const id = tag(o), len = v.getUint32(o + 4, true), at = o + 8;
    if (id === 'fmt ') { let t = v.getUint16(at, true); if (t === 0xfffe) t = v.getUint16(at + 24, true); fmt = { t, ch: v.getUint16(at + 2, true), sr: v.getUint32(at + 4, true), bits: v.getUint16(at + 14, true) }; }
    if (id === 'data' && fmt) {
      const by = fmt.bits / 8, n = Math.floor(Math.min(len, v.byteLength - at) / by / fmt.ch), d = new Float32Array(n + 1);
      const get = fmt.t === 3 ? (p) => v.getFloat32(p, true) : by === 2 ? (p) => v.getInt16(p, true) / 32768 : by === 3 ? (p) => ((v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16)) / 8388608) : by === 4 ? (p) => v.getInt32(p, true) / 2147483648 : (p) => (v.getUint8(p) - 128) / 128;
      for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < fmt.ch; c++) s += get(at + (i * fmt.ch + c) * by); d[i] = s / fmt.ch; }
      return { data: d, sr: fmt.sr };
    }
    o = at + len + (len & 1);
  }
  throw new Error('no audio in this WAV file');
}
