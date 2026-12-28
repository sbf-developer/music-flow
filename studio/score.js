// The arrangement: tracks down, sections across, every block showing the notes it plays.
import { $, h, pop, closePop, item, field, clamp } from './ui.js';
import { timeline, resolveSound } from './engine/song.js';

const DARK = new Set([1, 9]); // light colours that need dark notes on them
export const colorVar = (t) => `var(--c${t.color})`;
export const isLight = (t) => DARK.has(t.color);

/** all notes of one track inside one section as one svg path; x in beats, y 0–100 */
function notesPath(ev, sec, rows, lo, hi) {
  let d = '';
  const span = sec.end - sec.start, min = span / 260;
  for (const e of ev) {
    if (e.beat < sec.start - 0.01) continue;
    if (e.beat >= sec.end) break;
    const y = rows ? (rows.indexOf(e.pad) / Math.max(1, rows.length)) * 100 : lo === hi ? 44 : (1 - (e.note - lo) / (hi - lo)) * 88, ht = rows ? Math.max(6, 100 / rows.length - 3) : 12;
    const w = rows ? Math.min(0.2, Math.max(min, e.end - e.beat)) : Math.max(min, e.end - e.beat - min);
    d += `M${(e.beat - sec.start).toFixed(2)} ${y.toFixed(1)}h${w.toFixed(2)}v${ht.toFixed(1)}h${(-w).toFixed(2)}z`;
  }
  return d;
}

export function drawScore(app) {
  const { song, sel } = app, box = $('#score'), tl = timeline(song), bars = tl.beats / song.beats;
  const keep = [box.scrollLeft, box.scrollTop], room = Math.max(240, box.clientWidth - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--head')) - 2);
  const px = Math.max(room / bars, innerWidth < 860 ? 10 : 8.5), width = px * bars, pct = (b) => (b / tl.beats) * 100 + '%';
  app.px = width / tl.beats;
  const secs = h('div.secs', {}, h('canvas', { id: 'shape', 'aria-hidden': 'true' }), tl.sections.map((s) => h('button.sec', { style: { left: pct(s.start), width: pct(s.end - s.start) }, class: sel.section === s.id && !sel.track ? 'on' : '', title: `${s.name}, ${s.bars} bars`, onclick: () => { app.select({ section: s.id, track: null }); app.seek(s.start); }, ondblclick: (e) => sectionMenu(app, e.currentTarget, s.id), oncontextmenu: (e) => { e.preventDefault(); sectionMenu(app, e.currentTarget, s.id); } }, s.name, h('small', {}, `${s.start / song.beats + 1}`))));
  const grid = h('div.grid', { style: { width: `calc(var(--head) + ${width}px)` } });
  grid.append(h('div.row.ruler', {}, h('div.head', {}, h('button.plain', { onclick: (e) => addTrack(app, e.currentTarget) }, 'Add', h('span.wide', {}, ' track')), h('button.plain', { style: { 'margin-left': 0 }, onclick: (e) => sectionMenu(app, e.currentTarget, sel.section), 'aria-label': 'Edit section' }, 'Section')), secs));
  const solo = song.tracks.some((t) => t.solo);
  for (const t of song.tracks) {
    const kit = resolveSound(t.sound)?.kit, ev = tl.events[t.id], used = kit ? Object.keys(kit).filter((p) => ev.some((e) => e.pad === p)) : null;
    let lo = 127, hi = 0; for (const e of ev) { if (e.note < lo) lo = e.note; if (e.note > hi) hi = e.note; }
    const lane = h('div.lane', {}, tl.sections.map((s) => {
      const p = s.sec.play[t.id], on = sel.track === t.id && sel.section === s.id;
      const choose = () => { const first = p?.split(' ')[0]; app.select({ track: t.id, section: s.id, pattern: first || Object.keys(t.patterns)[0] || null }); };
      if (!p) return h('button.block.empty', { style: { left: pct(s.start), width: `calc(${pct(s.end - s.start)} - 2px)` }, class: on ? 'on' : '', 'aria-label': `${t.name} is silent in ${s.name}. Add it`, onclick: () => { if (on || !Object.keys(t.patterns).length) { const id = Object.keys(t.patterns)[0] || 'A'; app.edit([...(t.patterns[id] ? [] : [{ set: `tracks.${t.id}.patterns.${id}`, to: { bars: 2, ...(kit ? { hits: {} } : { notes: '' }) } }]), { set: `sections.${s.id}.play.${t.id}`, to: id }], 'Added to section'); app.select({ track: t.id, section: s.id, pattern: id }); } else choose(); } }, h('span', {}, '+'));
      const b = h('button.block', { style: { left: pct(s.start), width: `calc(${pct(s.end - s.start)} - 2px)`, '--c': colorVar(t) }, class: [on ? 'on' : '', isLight(t) ? 'dark' : ''].join(' '), 'aria-label': `${t.name} plays pattern ${p} in ${s.name}`, onclick: choose, oncontextmenu: (e) => { e.preventDefault(); choose(); blockMenu(app, e.currentTarget, t.id, s.id); }, ondblclick: (e) => blockMenu(app, e.currentTarget, t.id, s.id) });
      const svg = h('svg', { viewBox: `0 0 ${s.end - s.start} 100`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }); svg.append(h('path', { d: notesPath(ev, s, used, lo, hi) })); b.append(svg);
      return b;
    }));
    grid.append(h('div.row', { id: 'row-' + t.id, class: [sel.track === t.id ? 'on' : '', t.mute || (solo && !t.solo) ? 'quiet' : ''].join(' '), style: { '--c': colorVar(t) } },
      h('div.head', {}, h('button.pick', { onclick: () => app.select({ track: t.id }), oncontextmenu: (e) => { e.preventDefault(); app.select({ track: t.id }); trackMenu(app, e.currentTarget, t.id); }, title: t.name }, h('span.chip'), h('span.name', {}, t.name)), h('i.lvl'),
        h('div.ms', {}, h('button', { 'aria-pressed': String(!!t.mute), 'aria-label': `Mute ${t.name}`, title: 'Mute', onclick: () => app.edit([{ set: `tracks.${t.id}.mute`, to: !t.mute }], t.mute ? 'Unmuted' : 'Muted') }, 'M'), h('button', { 'aria-pressed': String(!!t.solo), 'aria-label': `Solo ${t.name}`, title: 'Solo', onclick: () => app.edit([{ set: `tracks.${t.id}.solo`, to: !t.solo }], 'Solo') }, 'S'))), lane));
  }
  grid.append(h('div.row.main', { class: sel.master ? 'on' : '', style: { '--c': 'var(--ink)' } }, h('div.head', {}, h('button.pick', { onclick: () => app.select({ master: true }) }, h('span.chip'), h('span.name', {}, 'Master'))), h('div.lane', {}, h('div.meter', {}, h('i', { id: 'mL' })), h('span', { id: 'mtext' }))));
  grid.append(h('div.playhead', { id: 'playhead' }));
  box.replaceChildren(grid);
  [box.scrollLeft, box.scrollTop] = keep;
  drawShape(app); app.frame(true);
}

/** how loud the song really is, drawn behind the section names after a listen */
export function drawShape(app) {
  const c = $('#shape'), r = app.report; if (!c) return;
  const w = c.clientWidth, ht = c.clientHeight, k = devicePixelRatio || 1; c.width = w * k; c.height = ht * k;
  if (!r?.full) return;
  const g = c.getContext('2d'); g.scale(k, k); g.fillStyle = getComputedStyle(document.body).color; g.globalAlpha = 0.13;
  const top = Math.max(...r.wave, 1e-6), n = r.wave.length; g.beginPath(); g.moveTo(0, ht);
  r.wave.forEach((v, i) => { const y = ht - Math.pow(v / top, 0.7) * (ht - 6); g.lineTo((i / n) * w, y); g.lineTo(((i + 1) / n) * w, y); }); g.lineTo(w, ht); g.fill();
}

const fresh = (list, base) => { let id = base, n = 2; while (list.some((x) => x.id === id)) id = `${base}-${n++}`; return id; };
export function sectionMenu(app, anchor, id) {
  const { song } = app, i = Math.max(0, song.sections.findIndex((s) => s.id === id)), s = song.sections[i];
  app.select({ section: s.id });
  pop(anchor, () => {
    const at = `sections.${s.id}`, move = (d) => { const ids = song.sections.map((x) => x.id); const j = clamp(i + d, 0, ids.length - 1); ids.splice(j, 0, ids.splice(i, 1)[0]); closePop(); app.edit([{ order: 'sections', ids }], 'Section moved'); };
    return [field('Name', h('input', { value: s.name, onchange: (e) => app.edit([{ set: `${at}.name`, to: e.target.value }], 'Renamed') })), field('Bars', h('input', { type: 'number', min: 1, max: 128, value: s.bars, onchange: (e) => app.edit([{ set: `${at}.bars`, to: clamp(+e.target.value || 1, 1, 128) }], 'Section length') })), h('hr'),
      item('Loop this section', () => { closePop(); app.loop(s.id); }), item('Duplicate', () => { closePop(); const n = fresh(song.sections, s.id.replace(/-\d+$/, '')); app.edit([{ set: `sections.${n}`, to: { ...s, id: n, name: `${s.name.replace(/ \d+$/, '')} ${n.match(/\d+$/)?.[0] || ''}`.trim() }, after: s.id }], 'Section duplicated'); app.select({ section: n }); }),
      item('Add empty section after', () => { closePop(); const n = fresh(song.sections, 'part'); app.edit([{ set: `sections.${n}`, to: { name: 'New part', bars: 8, play: {} }, after: s.id }], 'Section added'); app.select({ section: n }); }),
      i > 0 && item('Move earlier', () => move(-1)), i < song.sections.length - 1 && item('Move later', () => move(1)), song.sections.length > 1 && item('Delete', () => { closePop(); app.edit([{ del: at }], 'Section deleted'); app.select({ section: null }); })].filter(Boolean);
  }, { width: 270 });
}
function blockMenu(app, anchor, tid, sid) {
  const t = app.song.tracks.find((x) => x.id === tid), s = app.song.sections.find((x) => x.id === sid), cur = s.play[tid] || '';
  pop(anchor, () => [h('h4', {}, `${t.name} in ${s.name}`), ...Object.keys(t.patterns).map((p) => item(`Pattern ${p}`, () => { closePop(); app.edit([{ set: `sections.${sid}.play.${tid}`, to: p }], 'Pattern changed'); app.select({ pattern: p }); }, `${t.patterns[p].bars} bars`, cur === p)), h('hr'), field('Order', h('input', { value: cur, placeholder: 'A A B', onchange: (e) => app.edit([e.target.value.trim() ? { set: `sections.${sid}.play.${tid}`, to: e.target.value.trim() } : { del: `sections.${sid}.play.${tid}` }], 'Pattern order') })), item('Silence here', () => { closePop(); app.edit([{ del: `sections.${sid}.play.${tid}` }], 'Silenced here'); })], { width: 260 });
}
export function trackMenu(app, anchor, id) {
  const { song } = app, i = song.tracks.findIndex((t) => t.id === id), t = song.tracks[i], at = `tracks.${id}`, move = (d) => { const ids = song.tracks.map((x) => x.id); ids.splice(i + d, 0, ids.splice(i, 1)[0]); closePop(); app.edit([{ order: 'tracks', ids }], 'Track moved'); };
  pop(anchor, () => [field('Name', h('input', { value: t.name, onchange: (e) => app.edit([{ set: `${at}.name`, to: e.target.value }], 'Renamed') })), field('Colour', h('div', { style: { display: 'flex', gap: '3px', 'flex-wrap': 'wrap', width: '150px' } }, Array.from({ length: 10 }, (_, c) => h('button', { 'aria-label': `Colour ${c + 1}`, style: { width: '26px', height: '26px', background: `var(--c${c})`, outline: c === t.color ? '2px solid var(--ink)' : 'none' }, onclick: () => { closePop(); app.edit([{ set: `${at}.color`, to: c }], 'Colour'); } })))), field('Loose timing', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: t.human || 0, onchange: (e) => app.edit([{ set: `${at}.human`, to: +e.target.value }], 'Feel') })), field('Octave', h('input', { type: 'number', min: -4, max: 4, value: t.octave || 0, onchange: (e) => app.edit([{ set: `${at}.octave`, to: +e.target.value }], 'Octave') })), h('hr'),
    item('Duplicate', () => { closePop(); const n = fresh(song.tracks, id.replace(/-\d+$/, '')); app.edit([{ set: `tracks.${n}`, to: { ...t, id: n, name: t.name + ' copy' }, after: id }, ...song.sections.filter((s) => s.play[id]).map((s) => ({ set: `sections.${s.id}.play.${n}`, to: s.play[id] }))], 'Track duplicated'); app.select({ track: n }); }), i > 0 && item('Move up', () => move(-1)), i < song.tracks.length - 1 && item('Move down', () => move(1)), item('Delete track', () => { closePop(); app.edit([{ del: at }], 'Track deleted'); app.select({ track: null }); })].filter(Boolean), { width: 280 });
}
export function addTrack(app, anchor) {
  const make = (name, sound, kit) => () => { closePop(); const id = fresh(app.song.tracks, name.toLowerCase().replace(/\W+/g, '-')), used = app.song.tracks.map((t) => t.color), c = Array.from({ length: 10 }, (_, k) => k).find((k) => !used.includes(k)) ?? app.song.tracks.length % 10, sec = app.sel.section || app.song.sections[0].id; app.edit([{ set: `tracks.${id}`, to: { name, color: c, sound, vol: -6, sends: { [app.song.buses[0]?.id || 'space']: 0.15 }, patterns: { A: kit ? { bars: 1, hits: { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..5...5...5...5.' } } : { bars: 2, notes: '' } } } }, { set: `sections.${sec}.play.${id}`, to: 'A' }], 'Track added'); app.select({ track: id, section: sec, pattern: 'A' }); };
  pop(anchor, () => [h('h4', {}, 'Start with'), item('Drums', make('Drums', 'House kit', true)), item('Bass', make('Bass', 'Analog bass')), item('Chords', make('Chords', 'Warm keys')), item('Melody', make('Melody', 'Soft lead')), item('Pad', make('Pad', 'Warm pad')), item('Piano', make('Piano', 'Grand piano')), item('Guitar', make('Guitar', 'Nylon guitar')), h('p', {}, 'Or ask for exactly the part you hear in your head.')], { width: 240 });
}
