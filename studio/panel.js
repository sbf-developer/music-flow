// The lower half: the selected part's notes, sound and effects, or the master channel and what Claude hears.
import { $, h, knob, pop, closePop, item, words, show, clamp } from './ui.js';
import { FX, fxDefaults } from './engine/fx.js';
import { SOUNDS } from './engine/sounds.js';
import { resolveSound } from './engine/song.js';
import { compile } from './engine/lang.js';
import { drumGrid, pianoRoll } from './editor.js';
import { colorVar, trackMenu } from './score.js';

const VOL = { min: -36, max: 6, unit: 'dB', d: 0, level: true }, PAN = { min: -1, max: 1, unit: 'pan', d: 0 }, UNIT = { min: 0, max: 1, d: 0 };
const MAIN = { eq: ['low', 'mid', 'high', 'lowcut'], filter: ['cut', 'res', 'lfo'], drive: ['amount', 'tone', 'mix'], comp: ['threshold', 'ratio', 'makeup'], delay: ['time', 'feedback', 'mix'], reverb: ['size', 'decay', 'mix'], duck: ['depth', 'release'], lofi: ['wow', 'crackle', 'age'] };

export function drawDetail(app) {
  const box = $('#detail'), { song, sel } = app, t = song.tracks.find((x) => x.id === sel.track);
  app.editor = null;
  box.replaceChildren();
  if (!t) return master(app, box);
  const kit = resolveSound(t.sound)?.kit, pats = Object.keys(t.patterns), pid = t.patterns[sel.pattern] ? sel.pattern : pats[0];
  const tab = app.tab === 'heard' ? 'notes' : app.tab; box.dataset.tab = tab;
  const next = () => String.fromCharCode(65 + [...Array(26).keys()].find((i) => !t.patterns[String.fromCharCode(65 + i)]));
  const bar = h('div.bar', {}, h('h2', {}, t.name),
    h('div.seg', { role: 'group', 'aria-label': 'Patterns' }, pats.map((p) => h('button', { 'aria-pressed': String(p === pid), onclick: () => app.select({ pattern: p }), title: `Pattern ${p}` }, p)), h('button', { 'aria-label': 'New pattern from this one', title: 'New pattern from this one', onclick: () => { const n = next(); app.edit([{ set: `tracks.${t.id}.patterns.${n}`, to: pid ? t.patterns[pid] : { bars: 2, ...(kit ? { hits: {} } : { notes: '' }) } }, ...(sel.section ? [{ set: `sections.${sel.section}.play.${t.id}`, to: n }] : [])], 'Pattern added'); app.select({ pattern: n }); } }, '+')),
    pid && h('button.plain', { onclick: (e) => pop(e.currentTarget, () => [1, 2, 4, 8].map((b) => item(`${b} ${b === 1 ? 'bar' : 'bars'}`, () => { closePop(); resize(app, t, pid, b); }, '', t.patterns[pid].bars === b)), { width: 160 }) }, `${t.patterns[pid].bars} ${t.patterns[pid].bars === 1 ? 'bar' : 'bars'}`),
    pid && navigator.mediaDevices?.getUserMedia && h('button.plain', { onclick: () => app.record(t.id, pid), title: kit ? 'Beatbox a rhythm and it becomes drums' : 'Hum or sing a melody and it becomes notes' }, kit ? 'Beatbox it' : 'Hum it'),
    h('button.plain.push', { onclick: (e) => trackMenu(app, e.currentTarget, t.id) }, 'Track'), tabs(app, box, [['notes', 'Notes'], ['sound', 'Sound'], ['fx', 'Effects']], tab));
  const edit = h('div.edit'), sound = h('div.col.sound'), fx = h('div.col.fxs');
  box.append(bar, edit, sound, fx);
  box.style.setProperty('--c', colorVar(t));
  if (pid) app.editor = { track: t.id, pattern: pid, ...(kit ? drumGrid : pianoRoll)(app, t, pid, edit) }; else edit.append(h('p.empty', {}, 'No patterns yet. Press + to start one, or ask Claude for a part.'));
  soundColumn(app, t, sound, kit);
  mixAndFx(app, fx, `tracks.${t.id}`, t.fx, [
    kn(app, `tracks.${t.id}.vol`, 'Level', t.vol, VOL), kn(app, `tracks.${t.id}.pan`, 'Pan', t.pan, PAN),
    ...song.buses.map((b) => kn(app, `tracks.${t.id}.sends.${b.id}`, b.name, t.sends[b.id] || 0, UNIT, `How much goes to ${b.name}`))]);
}
function tabs(app, box, list, now) { const s = h('div.seg.tabs', { role: 'group', 'aria-label': 'View' }); s.append(...list.map(([k, l]) => h('button', { 'aria-pressed': String(k === now), onclick: () => { app.tab = k; drawDetail(app); } }, l))); return s; }
function resize(app, t, pid, bars) {
  const p = t.patterns[pid], q = { ...p, bars };
  if (p.hits) { q.hits = {}; for (const [d, s] of Object.entries(p.hits)) { const x = s.replace(/[\s|]/g, ''), n = Math.round((x.length * bars) / p.bars); q.hits[d] = x.repeat(Math.ceil(bars / p.bars)).slice(0, n); } }
  app.edit([{ set: `tracks.${t.id}.patterns.${pid}`, to: q }], 'Pattern length');
}
/** a knob bound to a path in the song */
function kn(app, path, label, value, spec, title) { return knob({ label, value, spec, title, onlive: (v) => app.live([{ set: path, to: v }]), ondone: (v) => app.edit([{ set: path, to: v }], label, { keepDetail: true }) }); }

function soundColumn(app, t, col, kit) {
  const pad = kit ? (kit[app.sel.pad] ? app.sel.pad : Object.keys(kit)[0]) : null, at = `tracks.${t.id}.sound` + (pad ? `.kit.${pad}` : ''), raw = pad ? kit[pad] : t.sound, s = resolveSound(raw);
  const name = pad ? words(pad) : null;
  col.append(h('div.colhead', {}, h('h3', {}, name || 'Sound'), h('button', { onclick: (e) => picker(app, e.currentTarget, at, t, pad) }, (pad ? (raw.use || s?.name) : s?.name || t.sound.use || 'Own patch') || 'Choose')));
  if (kit && !pad) return;
  const knobs = Object.entries(s?.knobs || {}), grid = h('div.knobs');
  for (const [k, v] of knobs) grid.append(kn(app, `${at}.knobs.${k}`, words(k), v, UNIT));
  if (pad) grid.append(kn(app, `${at}.vol`, 'Level', raw.vol || 0, { min: -30, max: 6, unit: 'dB', d: 0, level: true }), kn(app, `${at}.pan`, 'Pan', raw.pan || 0, PAN), kn(app, `${at}.tune`, 'Pitch', raw.tune || 0, { min: -12, max: 12, unit: 'st', d: 0 }));
  else grid.append(kn(app, `${at}.glide`, 'Glide', s?.glide || 0, { min: 0, max: 0.5, unit: 's', d: 0 }));
  col.append(grid);
  if (kit) col.append(h('button.plain', { style: { padding: '5px 9px', background: 'var(--well)', 'font-weight': 600 }, onclick: (e) => picker(app, e.currentTarget, `tracks.${t.id}.sound`, t, null, 'Kit') }, `Kit: ${t.sound.use || (typeof t.sound === 'string' ? t.sound : 'own')}`));
  if (s?.code) {
    const area = h('textarea.patch', { value: s.code, spellcheck: false, 'aria-label': 'Patch text' }), err = h('p.err', { hidden: true }), box = h('details', { style: { 'margin-top': '10px' }, open: app.patchOpen, ontoggle: () => { app.patchOpen = box.open; } }, h('summary', { style: { cursor: 'pointer', color: 'var(--soft)', padding: '6px 0' } }, 'How this sound is made'), area, err);
    area.addEventListener('input', () => { try { compile(area.value, s.knobs || {}); err.hidden = true; app.live([{ merge: at, with: { ...(typeof raw === 'string' ? {} : raw), code: area.value } }]); } catch (e) { err.textContent = e.message; err.hidden = false; } });
    area.addEventListener('change', () => { if (err.hidden && area.value !== s.code) app.edit([{ set: at, to: { ...(typeof raw === 'object' ? raw : {}), use: undefined, name: (s.name || 'Sound') + (raw.code ? '' : ' (edited)'), code: area.value, knobs: s.knobs, ...(s.mono ? { mono: true } : {}), ...(s.glide ? { glide: s.glide } : {}) } }], 'Patch edited', { keepDetail: true }); });
    col.append(box);
  }
}
function picker(app, anchor, at, t, pad, only) {
  const groups = {}, now = pad ? resolveSound(resolveSound(t.sound).kit[pad]) : resolveSound(t.sound);
  for (const [n, s] of Object.entries(SOUNDS)) if (only ? s.group === only : pad ? s.group === 'Drum' : s.group !== 'Drum') (groups[s.group] ||= []).push(n);
  const old = pad ? resolveSound(t.sound).kit[pad] : null;
  const row = (n) => { const b = item(n, () => { app.edit([{ set: at, to: pad ? { use: n, ...(old.vol ? { vol: old.vol } : {}), ...(old.pan ? { pan: old.pan } : {}), ...(old.choke ? { choke: old.choke } : {}) } : n }], `Sound: ${n}`); for (const x of b.closest('.pop').querySelectorAll('[aria-current]')) x.removeAttribute('aria-current'); b.setAttribute('aria-current', 'true'); if (!app.playing) app.audio.tap(t.id, /bass|808|abyss/i.test(n) ? 40 : 60, pad || (SOUNDS[n].kit ? 'kick' : undefined), 0.8, 700); }, '', now?.name === n); return b; };
  pop(anchor, () => {
    const parts = Object.entries(groups).map(([g, l]) => h('section', {}, h('h4', {}, g), h('div.two', {}, l.map(row)))), none = h('p', { hidden: true }, 'Nothing by that name. Describe the sound to Claude and it will make it.');
    const find = h('input.find', { type: 'search', placeholder: 'Find a sound', 'aria-label': 'Find a sound', oninput: () => { const q = find.value.trim().toLowerCase(); let any = false; for (const p of parts) { const whole = p.firstChild.textContent.toLowerCase().includes(q); let n = 0; for (const b of p.querySelectorAll('.item')) { b.hidden = !whole && !b.textContent.toLowerCase().includes(q); if (!b.hidden) n++; } p.hidden = !n; any ||= n > 0; } none.hidden = any; } });
    return [find, ...parts, none];
  }, { width: 420 });
}

function mixAndFx(app, col, home, list, mix) {
  col.append(h('div.knobs', {}, mix), h('div.colhead', { style: { 'margin-bottom': '4px' } }, h('h3', {}, 'Effects'), h('button', { onclick: (e) => pop(e.currentTarget, () => h('div.two', {}, Object.entries(FX).filter(([k]) => k !== 'custom').map(([k, f]) => { const b = item(f.label, () => { closePop(); let id = k, n = 2; while (list.some((x) => x.id === id)) id = k + n++; app.openFx = id; app.edit([{ set: `${home}.fx.${id}`, to: { type: k } }], `Added ${f.label.toLowerCase()}`); }); b.title = f.doc; return b; })), { width: 300 }) }, 'Add')));
  if (!list.length) col.append(h('p.empty', {}, 'No effects yet.'));
  list.forEach((f, i) => {
    const def = FX[f.type], at = `${home}.fx.${f.id}`, v = { ...fxDefaults(f.type), ...f }, open = app.openFx === f.id || list.length === 1;
    const row = h('div.fx', { class: f.off ? 'off' : '' }, h('header', {}, h('button.t', { 'aria-expanded': String(open), onclick: () => { app.openFx = open ? null : f.id; drawDetail(app); } }, f.name || def.label), i > 0 && h('button.m', { 'aria-label': 'Move earlier', title: 'Move earlier in the chain', onclick: () => { const ids = list.map((x) => x.id); ids.splice(i - 1, 0, ids.splice(i, 1)[0]); app.edit([{ order: `${home}.fx`, ids }], 'Effect order'); } }, 'Up'), h('button.m', { onclick: () => app.edit([{ set: `${at}.off`, to: !f.off }], f.off ? 'Effect on' : 'Effect off') }, f.off ? 'Turn on' : 'Bypass'), h('button.m', { 'aria-label': `Remove ${def.label}`, onclick: () => app.edit([{ del: at }], `Removed ${def.label.toLowerCase()}`) }, 'Remove')));
    if (open) {
      const g = h('div.knobs'), rest = h('div');
      if (f.type === 'custom') for (const [k, x] of Object.entries(f.knobs || {})) g.append(kn(app, `${at}.knobs.${k}`, words(k), x, UNIT));
      for (const [k, s] of Object.entries(def.params)) {
        if (s.options) rest.append(h('label', {}, words(k), h('select', { onchange: (e) => app.edit([{ set: `${at}.${k}`, to: e.target.value }], words(k)) }, s.options.map((o) => h('option', { value: o, selected: v[k] === o }, words(o))))));
        else if (s.text) { if (f.type === 'custom') continue; if (k === 'by') { const ops = app.song.tracks.flatMap((t) => { const kt = resolveSound(t.sound)?.kit; return kt ? [[t.id, t.name], ...Object.keys(kt).map((p) => [`${t.id}.${p}`, `${t.name}: ${words(p)}`])] : [[t.id, t.name]]; }); rest.append(h('label', {}, 'Follows', h('select', { onchange: (e) => app.edit([{ set: `${at}.${k}`, to: e.target.value }], 'Duck source') }, ops.map(([o, l]) => h('option', { value: o, selected: v[k] === o }, l))))); } else rest.append(h('label', {}, words(k), h('input', { value: v[k], onchange: (e) => app.edit([{ set: `${at}.${k}`, to: e.target.value }], words(k)) }))); }
        else g.append(kn(app, `${at}.${k}`, words(k), v[k], s, s.doc));
      }
      row.append(rest, g);
    } else row.addEventListener('click', (e) => { if (e.target === row) { app.openFx = f.id; drawDetail(app); } });
    col.append(row);
  });
}

function master(app, box) {
  const { song } = app, tab = app.tab === 'notes' ? 'heard' : app.tab; box.dataset.tab = tab; box.style.setProperty('--c', 'var(--ink)');
  const sec = song.sections.find((s) => s.id === app.sel.section), one = !app.sel.master && sec;
  box.append(h('div.bar', {}, h('h2', {}, one ? sec.name : 'Master'), h('button.plain', { onclick: () => app.hear(one ? sec.id : 'all', true) }, app.hearing ? 'Listening…' : app.report ? 'Listen again' : 'Listen'), h('span.push'), tabs(app, box, [['heard', 'What Claude hears'], ['sound', 'Reverb and echo'], ['fx', 'Master effects']], tab)));
  const heard = h('div.heard.col'), bus = h('div.col.sound'), fx = h('div.col.fxs'); box.append(heard, bus, fx);
  const r = app.report;
  if (!r) heard.append(h('h3', {}, 'What Claude hears'), h('p.empty', {}, app.hearing ? 'Listening to the song.' : 'Press Listen for a report on loudness, balance and clashes.'));
  else {
    heard.append(h('div.figures', {}, [[r.lufs.toFixed(1), 'loudness, LUFS'], [r.peak.toFixed(1), 'peak, dB'], [Math.round(r.width * 100) + '%', 'stereo width'], [r.harmony.sections.find((s) => s.section === (one ? sec.name : s.section))?.chords.slice(0, 4).join('  ') || '–', 'chords']].map(([a, b]) => h('div', {}, h('b', {}, a), h('span', {}, b)))),
      h('div.bands', { 'aria-label': 'Tonal balance against a typical record' }, r.balance.map((b) => { const x = clamp(b.off, -12, 12) / 24; return h('div', {}, h('span', {}, words(b.band)), h('i', {}, h('b', { style: { left: (x < 0 ? 0.5 + x : 0.5) * 100 + '%', width: Math.abs(x) * 100 + '%' } })), h('span', {}, `${b.off > 0 ? '+' : '−'}${Math.abs(b.off).toFixed(0)} dB`)); })));
    const notes = [...r.warnings, ...r.clashes.slice(0, 2).map((c) => `${c.a} and ${c.b} share the ${c.band}.`)];
    heard.append(notes.length ? h('ul', {}, notes.slice(0, 6).map((w) => h('li', {}, w))) : h('p.empty', {}, 'Nothing sticks out. Balance is measured against a typical finished record.'));
  }
  for (const b of song.buses) { const k = h('div.knobs'); k.append(kn(app, `buses.${b.id}.vol`, 'Level', b.vol, VOL)); for (const f of b.fx) for (const p of (MAIN[f.type] || Object.keys(FX[f.type].params).slice(0, 3)).filter((p) => p !== 'mix')) k.append(kn(app, `buses.${b.id}.fx.${f.id}.${p}`, words(p), f[p] ?? FX[f.type].params[p].d, FX[f.type].params[p])); bus.append(h('div.colhead', {}, h('h3', {}, b.name)), k); }
  mixAndFx(app, fx, 'master', song.master.fx, [kn(app, 'master.vol', 'Level', song.master.vol, { min: -20, max: 18, unit: 'dB', d: 0, level: true })]);
}
