// Small building blocks: elements, knobs, pop-ups.
export const $ = (s, r = document) => r.querySelector(s);
export function h(tag, props, ...kids) {
  const [t, ...cls] = tag.split('.'), e = t === 'svg' || t === 'path' ? document.createElementNS('http://www.w3.org/2000/svg', t) : document.createElement(t || 'div');
  if (cls.length) e.setAttribute('class', cls.join(' '));
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') for (const [a, b] of Object.entries(v)) e.style.setProperty(a, b); else if (k === 'class') e.setAttribute('class', [e.getAttribute('class'), v].filter(Boolean).join(' ')); else if (k in e && !(e instanceof SVGElement) && k !== 'list') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(3)) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const words = (s) => String(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const toUnit = (v, s) => (s.curve === 'log' ? Math.log(v / s.min) / Math.log(s.max / s.min) : (v - s.min) / (s.max - s.min));
const fromUnit = (u, s) => (s.curve === 'log' ? s.min * Math.pow(s.max / s.min, u) : s.min + u * (s.max - s.min));
export function show(v, s) {
  if (s.unit === '%' || (s.min === 0 && s.max === 1 && !s.unit)) return `${Math.round(v * 100)}%`;
  if (s.unit === 'pan') return Math.abs(v) < 0.02 ? 'centre' : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? 'left' : 'right'}`;
  if (s.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(v < 10000 ? 1 : 0)} kHz` : `${Math.round(v)} Hz`;
  if (s.unit === 'dB') return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} dB`;
  const n = Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
  return `${n.replace(/\.?0+$/, '')}${s.unit ? (s.unit.startsWith(':') ? s.unit : ' ' + s.unit) : ''}`;
}
/** drag up and down, arrow keys, double-click to reset. onlive while moving, ondone when let go */
export function knob({ label, value, spec, onlive, ondone, title }) {
  const s = spec, arc = h('path.arc'), tip = h('path.tip'), read = h('em'), svg = h('svg', { viewBox: '0 0 44 44', 'aria-hidden': 'true' });
  const pt = (u, r) => { const a = (-225 + u * 270) * (Math.PI / 180); return [22 + r * Math.cos(a), 22 + r * Math.sin(a)]; };
  const seg = (a, b) => { const [x, y] = pt(a, 17), [p, q] = pt(b, 17); return `M${x} ${y}A17 17 0 ${Math.abs(b - a) * 270 > 180 ? 1 : 0} ${b > a ? 1 : 0} ${p} ${q}`; };
  svg.append(h('path.rail', { d: seg(0, 1) }), arc, tip);
  const zero = s.min < 0 && s.max > 0 && !s.level ? toUnit(0, s) : 0;
  let v = value, from = value;
  const e = h('div.knob', { tabIndex: 0, role: 'slider', title: title || undefined, 'aria-label': label }, svg, h('span', {}, label), read);
  const draw = () => { const u = clamp(toUnit(v, s), 0, 1); arc.setAttribute('d', Math.abs(u - zero) < 0.004 ? '' : seg(zero, u)); const [a, b] = pt(u, 8), [c, d] = pt(u, 14); tip.setAttribute('d', `M${a} ${b}L${c} ${d}`); read.textContent = show(v, s); e.setAttribute('aria-valuenow', +v.toFixed(3)); e.setAttribute('aria-valuemin', s.min); e.setAttribute('aria-valuemax', s.max); e.setAttribute('aria-valuetext', show(v, s)); };
  const set = (u) => { v = +fromUnit(clamp(u, 0, 1), s).toPrecision(4); draw(); onlive?.(v); };
  let y0 = 0, u0 = 0, down = false;
  e.addEventListener('pointerdown', (ev) => { if (ev.button) return; ev.preventDefault(); e.focus({ preventScroll: true }); e.setPointerCapture(ev.pointerId); down = true; y0 = ev.clientY - ev.clientX * 0.4; u0 = toUnit(v, s); from = v; });
  e.addEventListener('pointermove', (ev) => { if (!down) return; const y = ev.clientY - ev.clientX * 0.4; let u = u0 + (y0 - y) / (ev.shiftKey ? 900 : 170); if (s.min < 0 && Math.abs(u - zero) < 0.015) u = zero; set(u); });
  const up = () => { if (down) { down = false; if (v !== from) ondone?.(v); } };
  e.addEventListener('pointerup', up); e.addEventListener('pointercancel', up);
  e.addEventListener('dblclick', () => { if (s.d === undefined) return; v = s.d; draw(); onlive?.(v); ondone?.(v); });
  let t; e.addEventListener('keydown', (ev) => { const d = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02, PageUp: 0.1, PageDown: -0.1 }[ev.key]; if (!d) return; ev.preventDefault(); set(toUnit(v, s) + d); clearTimeout(t); t = setTimeout(() => ondone?.(v), 350); });
  draw();
  return e;
}

let closer = null;
export function pop(anchor, build, opts = {}) {
  const p = $('#pop'), again = !p.hidden && p.owner === anchor;
  closePop();
  if (again) return;
  p.replaceChildren(...[build(closePop)].flat()); p.owner = anchor; p.hidden = false; anchor.setAttribute('aria-expanded', 'true');
  p.style.width = opts.width ? opts.width + 'px' : '';
  const a = anchor.getBoundingClientRect(), w = p.offsetWidth, ht = p.offsetHeight, below = a.bottom + 6 + ht < innerHeight || a.top < ht + 12;
  p.style.left = clamp(a.left, 12, innerWidth - w - 12) + 'px';
  p.style.top = clamp(below ? a.bottom + 6 : a.top - ht - 6, 8, Math.max(8, innerHeight - ht - 8)) + 'px';
  const out = (e) => { if (!p.contains(e.target) && !anchor.contains(e.target)) closePop(); }, esc = (e) => { if (e.key === 'Escape') { closePop(); anchor.focus(); } };
  setTimeout(() => addEventListener('pointerdown', out, true)); addEventListener('keydown', esc, true);
  closer = () => { removeEventListener('pointerdown', out, true); removeEventListener('keydown', esc, true); };
  (p.querySelector('[autofocus]') || p.querySelector('[aria-current=true]') || p.querySelector('button,input'))?.focus({ preventScroll: false });
}
export function closePop() { const p = $('#pop'); if (p.hidden) return; p.hidden = true; p.owner?.removeAttribute('aria-expanded'); closer?.(); closer = null; }
export const item = (label, onclick, small, current) => h('button.item', { type: 'button', onclick, 'aria-current': current ? 'true' : undefined }, label, small ? h('small', {}, small) : null);
export const field = (label, input) => h('label.field', {}, label, input);
let tt; export function toast(m, ms = 3200) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, ms); }
