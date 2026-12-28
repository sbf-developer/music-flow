// Notes: a drum grid for kits, a piano roll for everything else.
import { h, clamp, words } from './ui.js';
import { parseHits, parseNotes, formatNotes, noteName, scaleOf, useFlats, resolveSound, hitVel } from './engine/song.js';

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const colorOf = (i) => { const p = h('i', { style: { color: `var(--c${i})` } }); document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };
function setup(canvas, w, ht) { const k = devicePixelRatio || 1; canvas.width = w * k; canvas.height = ht * k; canvas.style.width = w + 'px'; canvas.style.height = ht + 'px'; const g = canvas.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); return g; }
const theme = () => { const s = getComputedStyle(document.body), p = h('i', { style: { color: 'var(--line)', background: 'var(--well)', 'border-color': 'var(--bg)' } }); document.body.append(p); const c = getComputedStyle(p), o = { ink: s.color, line: c.color, well: c.backgroundColor, bg: c.borderColor }; p.remove(); return o; };

export function drumGrid(app, t, pid, wrap) {
  const p = t.patterns[pid], kit = resolveSound(t.sound).kit, pads = [...new Set([...Object.keys(kit), ...Object.keys(p.hits || {})])], at = `tracks.${t.id}.patterns.${pid}.hits`;
  const base = Math.max(4, Math.round(p.bars * app.song.beats * 4)), rows = pads.map((d) => { const x = parseHits(p.hits?.[d]); const n = x.steps || base; return { d, n, s: x.steps ? x.s.split('') : Array(n).fill('.') }; });
  const side = h('div.pads'), box = h('div.canvas'), cv = h('canvas', { 'aria-label': `${t.name} pattern ${pid}` }), cur = h('div.cursor'); box.append(cv, cur); wrap.append(side, box);
  const RH = clamp(Math.floor((wrap.clientHeight - 12) / pads.length), 17, 30), W = Math.max(box.clientWidth - 14, Math.min(base, 512) * 15), H = RH * pads.length;
  for (const d of pads) side.append(h('button', { style: { height: RH + 'px', 'line-height': RH + 'px' }, class: app.sel.pad === d ? 'on' : '', title: 'Hear it and open its knobs', onclick: () => { app.audio.tap(t.id, 60, d); app.select({ pad: d }); } }, words(d)));
  const c = theme(), col = colorOf(t.color);
  const draw = () => {
    const g = setup(cv, W, H), beats = p.bars * app.song.beats;
    rows.forEach((r, y) => { const cw = W / r.n, per = r.n / beats; for (let i = 0; i < r.n; i++) { const v = hitVel(r.s[i]); g.fillStyle = c.well; g.globalAlpha = Math.floor(i / per + 1e-6) % 2 ? 0.42 : 1; g.fillRect(i * cw + 1, y * RH + 1.5, cw - 2, RH - 3); g.globalAlpha = 1; if (v) { g.fillStyle = col; const hh = (RH - 3) * (0.35 + 0.65 * v), roll = r.s[i] === 'r' ? 2 : r.s[i] === 'z' ? 4 : 1; for (let k = 0; k < roll; k++) g.fillRect(i * cw + 1 + (k * (cw - 2)) / roll, y * RH + 1.5 + (RH - 3 - hh), (cw - 2) / roll - (roll > 1 ? 1 : 0), hh); } } });
    g.fillStyle = c.ink; g.globalAlpha = 0.5; for (let b = 1; b < p.bars; b++) g.fillRect((b / p.bars) * W - 0.5, 0, 1, H);
  };
  let paint = null, changed = new Set();
  const cell = (e) => { const r = cv.getBoundingClientRect(), y = Math.floor((e.clientY - r.top) / RH), row = rows[y]; return row ? { row, i: clamp(Math.floor(((e.clientX - r.left) / W) * row.n), 0, row.n - 1) } : null; };
  const put = (k) => { if (k.row.s[k.i] === paint) return; k.row.s[k.i] = paint; changed.add(k.row); if (paint !== '.') app.audio.tap(t.id, 60, k.row.d, hitVel(paint)); draw(); };
  cv.addEventListener('pointerdown', (e) => { const k = cell(e); if (!k) return; if (e.pointerType !== 'touch') cv.setPointerCapture(e.pointerId); const was = k.row.s[k.i], next = e.altKey || e.button === 2 ? '4' : e.shiftKey ? 'X' : 'x'; paint = hitVel(was) && (was === next || next === 'x') ? '.' : next; put(k); });
  cv.addEventListener('pointermove', (e) => { if (paint === null || e.pointerType === 'touch') return; const k = cell(e); if (k) put(k); });
  const done = () => { if (paint === null) return; paint = null; if (!changed.size) return; const ed = [...changed].map((r) => (r.s.every((x) => x === '.') ? { del: `${at}.${r.d}` } : { set: `${at}.${r.d}`, to: r.s.join('') })); changed = new Set(); app.edit(ed, 'Drums changed', { keepEditor: true }); };
  cv.addEventListener('pointerup', done); cv.addEventListener('pointercancel', done); cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.title = 'Click to add or remove. Shift = accent, right-click = soft.';
  draw();
  return { bars: p.bars, move: (x) => { cur.style.opacity = x === null ? 0 : 1; if (x !== null) { cur.style.height = H + 'px'; cur.style.transform = `translateX(${x * W}px)`; } } };
}

export function pianoRoll(app, t, pid, wrap) {
  const p = t.patterns[pid], beats = p.bars * app.song.beats, flats = useFlats(app.song.key), scale = scaleOf(app.song.key), KW = 44, VH = 34;
  let notes = parseNotes(p.notes).map((n) => ({ ...n })), sel = null;
  const mid = notes.length ? [Math.min(...notes.map((n) => n.note)), Math.max(...notes.map((n) => n.note))] : /bass/i.test(t.name) ? [33, 48] : [57, 72];
  let lo = Math.max(0, mid[0] - 4), hi = Math.min(127, mid[1] + 4); while (hi - lo < 18) { lo--; hi++; }
  const box = h('div.canvas', { tabIndex: 0, 'aria-label': `${t.name} pattern ${pid}, piano roll` }), cv = h('canvas'), cur = h('div.cursor'); box.append(cv, cur); wrap.append(box);
  const rows = hi - lo + 1, RH = clamp((wrap.clientHeight - VH - 14) / rows, 7.5, 16), W = Math.max(box.clientWidth - 14, KW + beats * 22), H = RH * rows + VH, bw = (W - KW) / beats;
  const X = (b) => KW + b * bw, Y = (n) => (hi - n) * RH, c = theme(), col = colorOf(t.color), black = (n) => [1, 3, 6, 8, 10].includes(n % 12);
  const draw = () => {
    const g = setup(cv, W, H);
    for (let n = lo; n <= hi; n++) { const inKey = !scale || scale.set.has(n % 12); g.fillStyle = c.well; g.globalAlpha = inKey ? 0.9 : 0.35; g.fillRect(KW, Y(n) + 0.5, W - KW, RH - 1); g.globalAlpha = 1; g.fillStyle = black(n) ? '#2a2b2f' : '#fbfbfa'; g.fillRect(0, Y(n) + 0.5, KW - 6, RH - 1); if (n % 12 === (scale?.root ?? 0) || n % 12 === 0) { g.fillStyle = black(n) ? '#fbfbfa' : '#2a2b2f'; g.font = `${Math.min(12, RH + 2)}px ${css('--font')}`; g.textBaseline = 'middle'; g.fillText(noteName(n, flats), 5, Y(n) + RH / 2 + 0.5); } }
    for (let b = 0; b <= beats; b++) { g.fillStyle = c.ink; g.globalAlpha = b % app.song.beats ? 0.1 : 0.4; g.fillRect(X(b) - 0.5, 0, 1, RH * rows); } g.globalAlpha = 1;
    for (const n of notes) { const w = Math.max(3, n.len * bw - 1); g.fillStyle = col; g.globalAlpha = 0.4 + n.vel * 0.6; g.fillRect(X(n.start) + 0.5, Y(n.note) + 0.5, w, RH - 1); g.globalAlpha = 1; if (n === sel) { g.strokeStyle = c.ink; g.lineWidth = 2; g.strokeRect(X(n.start) + 0.5, Y(n.note) + 0.5, w, RH - 1); } g.fillStyle = n === sel ? c.ink : col; const vh = n.vel * (VH - 8); g.fillRect(X(n.start) + 0.5, H - vh, Math.max(3, Math.min(6, w)), vh); }
  };
  const save = (label = 'Notes changed') => app.edit([{ set: `tracks.${t.id}.patterns.${pid}.notes`, to: formatNotes(notes, flats) }], label, { keepEditor: true });
  const snap = (b, e) => { const s = e.altKey ? 0.0625 : 0.25; return Math.round(b / s) * s; };
  let drag = null, lastLen = notes.at(-1)?.len ?? 1;
  const where = (e) => { const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return { x, y, beat: (x - KW) / bw, note: hi - Math.floor(y / RH) }; };
  const hit = (q) => [...notes].reverse().find((n) => q.note === n.note && q.beat >= n.start && q.beat <= n.start + Math.max(n.len, 5 / bw));
  cv.addEventListener('pointerdown', (e) => {
    const q = where(e); box.focus({ preventScroll: true });
    if (q.x < KW && q.y < RH * rows) { app.audio.tap(t.id, q.note, undefined, 0.8, 400); return; }
    if (e.pointerType !== 'touch') cv.setPointerCapture(e.pointerId);
    if (q.y > RH * rows) { drag = { vel: true }; velAt(q); return; }
    let n = hit(q);
    if (e.button === 2 || (n && e.detail === 2)) { if (n) { notes = notes.filter((x) => x !== n); sel = null; draw(); save('Note removed'); } return; }
    if (!n) { n = { start: clamp(Math.floor(q.beat / 0.25) * 0.25, 0, beats - 0.0625), note: clamp(q.note, lo, hi), len: Math.min(lastLen, beats), vel: 0.75 }; notes.push(n); drag = { n, add: true, dx: 0, resize: true }; } else drag = { n, dx: q.beat - n.start, resize: (n.start + n.len - q.beat) * bw < Math.min(9, n.len * bw * 0.35), x0: q.x, y0: q.y };
    sel = n; app.audio.tap(t.id, n.note, undefined, n.vel, 260); draw();
  });
  const velAt = (q) => { let b = null; for (const n of notes) if (Math.abs(X(n.start) - q.x) < 9 && (!b || Math.abs(X(n.start) - q.x) < Math.abs(X(b.start) - q.x))) b = n; if (b) { const v = clamp((H - q.y) / (VH - 8), 0.05, 1); for (const n of notes) if (Math.abs(n.start - b.start) < 0.01) n.vel = +v.toFixed(2); drag.moved = true; draw(); } };
  cv.addEventListener('pointermove', (e) => {
    const q = where(e);
    if (!drag) { const n = hit(q); cv.style.cursor = q.x < KW ? 'pointer' : n ? ((n.start + n.len - q.beat) * bw < Math.min(9, n.len * bw * 0.35) ? 'ew-resize' : 'grab') : 'crosshair'; return; }
    if (drag.vel) return velAt(q);
    const n = drag.n; if (drag.x0 !== undefined && !drag.moved && Math.hypot(q.x - drag.x0, q.y - drag.y0) < 4) return;
    drag.moved = true;
    if (drag.resize) { const l = snap(q.beat, e) - n.start; if (l > 0 && (!drag.add || Math.abs(l - n.len) > 0.2)) { n.len = Math.max(0.0625, Math.min(l, beats - n.start)); lastLen = n.len; } } else { n.start = clamp(snap(q.beat - drag.dx, e), 0, beats - 0.0625); const m = clamp(q.note, lo, hi); if (m !== n.note) { n.note = m; app.audio.tap(t.id, m, undefined, n.vel, 160); } }
    draw();
  });
  const up = () => { if (!drag) return; const d = drag; drag = null; if (d.add) save('Note added'); else if (d.moved) save(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('contextmenu', (e) => e.preventDefault());
  box.addEventListener('keydown', (e) => { if (!sel) return; if (e.key === 'Delete' || e.key === 'Backspace') { notes = notes.filter((n) => n !== sel); sel = null; } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { sel.note = clamp(sel.note + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1), lo, hi); app.audio.tap(t.id, sel.note); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') sel.start = clamp(sel.start + (e.key === 'ArrowRight' ? 0.25 : -0.25), 0, beats - 0.25); else return; e.preventDefault(); e.stopPropagation(); draw(); save(); });
  cv.title = 'Click to add, drag to move or stretch, double-click to remove. The bars below set how hard each note is played.';
  draw();
  if (H > box.clientHeight + 4) box.scrollTop = Math.max(0, (H - box.clientHeight) / 2);
  return { bars: p.bars, move: (x) => { cur.style.opacity = x === null ? 0 : 1; if (x !== null) { cur.style.height = RH * rows + 'px'; cur.style.transform = `translateX(${KW + x * (W - KW)}px)`; } } };
}
