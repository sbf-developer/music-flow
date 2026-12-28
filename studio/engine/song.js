// The song document: what it means, how to check it, how to turn it into events,
// and the three edit commands (set, merge, del) that both people and Claude use.
import { compile } from './lang.js';
import { FX, fxDefaults } from './fx.js';
import { SOUNDS } from './sounds.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
export const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

// ───────────────────────────── pitch names ─────────────────────────────
const STEP = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export function toMidi(p) {
  if (typeof p === 'number') return p;
  const m = /^([a-g])([#b♯♭]*)(-?\d+)$/i.exec(String(p).trim());
  if (!m) { const n = Number(p); return p !== '' && Number.isFinite(n) ? n : null; }
  let n = STEP[m[1].toLowerCase()];
  for (const c of m[2]) n += c === '#' || c === '♯' ? 1 : -1;
  return n + (Number(m[3]) + 1) * 12;
}
export const useFlats = (key = '') => /^[A-G]b|^F( ?maj.*)?$|^[DGCF] ?(m$|min|dor|phr|loc|harm|blues)/i.test(key);
export const noteName = (n, flats = false) => (flats ? FLAT : SHARP)[((Math.round(n) % 12) + 12) % 12] + (Math.floor(Math.round(n) / 12) - 1);
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], locrian: [0, 1, 3, 5, 6, 8, 10], 'harmonic minor': [0, 2, 3, 5, 7, 8, 11], pentatonic: [0, 2, 4, 7, 9], 'minor pentatonic': [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10] };
/** 'F minor' → set of pitch classes in the key, or null when unknown. */
export function scaleOf(key) {
  const m = /^([A-Ga-g][#b]?)\s*(.*)$/.exec(String(key || '').trim());
  if (!m) return null;
  const root = toMidi(m[1] + '4') % 12, name = m[2].toLowerCase().trim();
  const s = SCALES[name] || (name === 'm' || name === 'min' ? SCALES.minor : name === '' || name === 'maj' ? SCALES.major : null);
  return s ? { root, set: new Set(s.map((x) => (x + root) % 12)) } : null;
}

// ───────────────────────────── patterns as text ─────────────────────────────
// notes: "start pitch length velocity, ..." in beats.   0 C3+Eb3+G3 4 .7, 4 Bb2 1
// hits:  one character per step across the pattern.     x...x...x..x.x..
const memo = new Map();
const remember = (k, make) => { let v = memo.get(k); if (!v) { if (memo.size > 3000) memo.clear(); memo.set(k, (v = make())); } return v; };

export function parseNotes(txt, problems) {
  if (!txt) return [];
  return remember('n' + txt, () => {
    const out = [];
    for (const part of String(txt).split(/[,;\n]+/)) {
      const w = part.trim().split(/\s+/);
      if (!w[0]) continue;
      const start = Number(w[0]), len = w[2] === undefined ? 1 : Number(w[2]), vel = w[3] === undefined ? 0.8 : Number(w[3]);
      if (!Number.isFinite(start) || w.length < 2 || !Number.isFinite(len) || !Number.isFinite(vel)) { problems?.push(`cannot read note "${part.trim()}" (want: start pitch length velocity)`); continue; }
      for (const p of w[1].split('+')) {
        const n = toMidi(p);
        if (n === null || n < 0 || n > 127) { problems?.push(`"${p}" is not a pitch`); continue; }
        out.push({ start, note: n, len: Math.max(0.02, len), vel: clamp(vel > 1.5 ? vel / 127 : vel, 0.02, 1) });
      }
    }
    return out.sort((a, b) => a.start - b.start || a.note - b.note);
  });
}
const short = (x) => String(+x.toFixed(4)).replace(/^0\./, '.');
export function formatNotes(list, flats) {
  const groups = new Map();
  for (const n of [...list].sort((a, b) => a.start - b.start || a.note - b.note)) {
    const k = `${short(n.start)}|${short(n.len)}|${short(+n.vel.toFixed(2))}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(noteName(n.note, flats));
  }
  return [...groups].map(([k, p]) => { const [s, l, v] = k.split('|'); return `${s} ${p.join('+')} ${l} ${v}`; }).join(', ');
}
const VEL = { x: 0.8, X: 1, o: 0.5, r: 0.7, z: 0.7 };
export const hitVel = (c) => VEL[c] ?? (c >= '1' && c <= '9' ? c / 9 : 0);
/** → [{step, vel, roll}] and the number of steps */
export function parseHits(txt) {
  return remember('h' + txt, () => {
    const s = String(txt || '').replace(/[\s|]/g, ''), hits = [];
    for (let i = 0; i < s.length; i++) { const v = hitVel(s[i]); if (v) hits.push({ step: i, vel: v, roll: s[i] === 'r' ? 2 : s[i] === 'z' ? 4 : 1 }); }
    return { steps: s.length, hits, s };
  });
}

/** The step count a row should have: a whole number of steps per beat, or a deliberate 1–12 per bar (5, 7 … against the rest). */
export function gridFor(steps, bars, beats) {
  const all = bars * beats;
  if (!steps || steps % all === 0 || (steps % bars === 0 && steps / bars <= 12)) return steps;
  return [1, 2, 3, 4, 6, 8, 12, 16].map((k) => Math.round(k * all)).filter((n) => n > 0).reduce((a, b) => (Math.abs(b - steps) < Math.abs(a - steps) ? b : a));
}

// ───────────────────────────── sounds ─────────────────────────────
/** A track's sound may be a library name, a library name with changes, or its own patch. */
export function resolveSound(s) {
  if (typeof s === 'string') s = { use: s };
  if (!isObj(s)) return null;
  if (s.use) {
    const lib = SOUNDS[s.use];
    if (!lib) return s.code || s.kit ? s : null;
    const { use, knobs, kit, ...rest } = s;
    const base = clone(lib);
    if (base.kit) { const k = { ...base.kit }; for (const [p, v] of Object.entries(kit || {})) { if (v === null) delete k[p]; else k[p] = typeof v === 'string' || v.use || v.code || !k[p] ? v : { ...(typeof k[p] === 'string' ? { use: k[p] } : k[p]), ...v, knobs: { ...(k[p].knobs || {}), ...(v.knobs || {}) } }; } return { ...base, ...rest, name: rest.name || use, kit: k }; }
    return { ...base, ...rest, name: rest.name || use, knobs: { ...base.knobs, ...knobs } };
  }
  return s;
}

// ───────────────────────────── normalise ─────────────────────────────
export const COLORS = 10;
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
const DEFAULT_BUSES = [
  { id: 'space', name: 'Space', vol: 0, fx: [{ id: 'reverb', type: 'reverb', size: 0.7, decay: 2.8, mix: 1 }] },
  { id: 'echo', name: 'Echo', vol: 0, fx: [{ id: 'delay', type: 'delay', time: 0.75, feedback: 0.42, mix: 1 }] },
];
const CURVED = (s, v) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, s.min, s.max) : Number.isFinite(parseFloat(v)) ? clamp(parseFloat(v), s.min, s.max) : s.d);

function cleanFx(list, where, bad) {
  const out = [], seen = new Set();
  for (const raw of Array.isArray(list) ? list : isObj(list) ? Object.entries(list).map(([id, v]) => ({ id, ...v })) : []) {
    if (!isObj(raw)) continue;
    const type = raw.type || raw.id;
    const def = FX[type];
    if (!def) { bad.push(`${where}: there is no effect "${type}" (choose from ${Object.keys(FX).join(', ')})`); continue; }
    let id = String(raw.id || type).replace(/[.\s]/g, '-');
    while (seen.has(id)) id += '2';
    seen.add(id);
    const o = { id, type };
    if (raw.off) o.off = true;
    if (type === 'custom') { if (raw.name) o.name = String(raw.name); o.knobs = isObj(raw.knobs) ? raw.knobs : {}; }
    for (const [k, v] of Object.entries(raw)) {
      const s = def.params[k];
      if (!s) { if (!['id', 'type', 'off', 'name', 'knobs'].includes(k)) bad.push(`${where}.${id}: ${type} has no "${k}" (it has ${Object.keys(def.params).join(', ')})`); continue; }
      if (s.options) { if (s.options.includes(v)) o[k] = v; else bad.push(`${where}.${id}.${k}: choose ${s.options.join(', ')}`); }
      else if (s.text) o[k] = String(v);
      else o[k] = CURVED(s, v);
    }
    if (type === 'custom' && o.code) try { compile(o.code, o.knobs); } catch (e) { bad.push(`${where}.${id}: ${e.message}`); }
    out.push(o);
  }
  return out;
}
function checkSound(s, where, bad) {
  const r = resolveSound(s);
  if (!r) { bad.push(`${where}: there is no sound called "${isObj(s) ? s.use : s}"`); return; }
  if (r.kit) { for (const [p, v] of Object.entries(r.kit)) checkSound(v, `${where}.kit.${p}`, bad); return; }
  if (!r.code) { bad.push(`${where}: a sound needs code, kit or use`); return; }
  try { compile(r.code, r.knobs || {}); } catch (e) { bad.push(`${where}: ${e.message}`); }
}

/** Fill gaps, drop nonsense, and list everything that looks wrong in plain words. */
export function normalise(input) {
  const bad = [], s = clone(isObj(input) ? input : {});
  const asList = (x) => (Array.isArray(x) ? x.filter(isObj) : isObj(x) ? Object.entries(x).filter(([, v]) => isObj(v)).map(([id, v]) => ({ id, ...v })) : []);
  const song = {
    title: String(s.title || 'Untitled'), bpm: clamp(Number(s.bpm) || 120, 30, 300), key: String(s.key || 'C minor'), beats: clamp(Math.round(Number(s.beats) || 4), 1, 16),
    swing: clamp(Number(s.swing) || 0, 0, 1),
  };
  if (s.swingOn === 8) song.swingOn = 8;
  if (Number(s.speed) && Number(s.speed) !== 1) song.speed = clamp(Number(s.speed), 0.4, 2); // tape speed: pitch and tempo together
  if (s.notes) song.notes = String(s.notes).slice(0, 4000);
  const ids = new Set();
  const uniq = (raw, set) => { let id = slug(raw); while (set.has(id)) id = id.replace(/-?(\d*)$/, (_, d) => '-' + ((Number(d) || 1) + 1)); set.add(id); return id; };
  song.tracks = asList(s.tracks).map((t, i) => {
    const id = uniq(t.id || t.name || 'track', ids), at = `tracks.${id}`;
    const o = { id, name: String(t.name || id), color: Number.isInteger(t.color) ? ((t.color % COLORS) + COLORS) % COLORS : i % COLORS };
    o.sound = t.sound ?? 'Warm keys';
    if (isObj(o.sound) && isObj(o.sound.knobs)) for (const [k, v] of Object.entries(o.sound.knobs)) { if (!Number.isFinite(Number(v))) { bad.push(`${at}.sound.knobs.${k} must be a number`); o.sound.knobs[k] = 0.5; } else o.sound.knobs[k] = Number(v); }
    checkSound(o.sound, `${at}.sound`, bad);
    o.vol = clamp(Number.isFinite(Number(t.vol)) ? Number(t.vol) : 0, -60, 12);
    o.pan = clamp(Number(t.pan) || 0, -1, 1);
    for (const k of ['mute', 'solo']) if (t[k]) o[k] = true;
    if (t.human) o.human = clamp(Number(t.human) || 0, 0, 1);
    if (t.octave) o.octave = clamp(Math.round(Number(t.octave) || 0), -4, 4);
    o.sends = {};
    if (isObj(t.sends)) for (const [b, v] of Object.entries(t.sends)) if (Number(v) > 0) o.sends[b] = clamp(Number(v), 0, 1.5);
    o.fx = cleanFx(t.fx, `${at}.fx`, bad);
    o.patterns = {};
    const pats = Array.isArray(t.patterns) ? Object.fromEntries(t.patterns.filter(isObj).map((p, k) => [p.id || String.fromCharCode(65 + k), p])) : t.patterns || {};
    const kit = resolveSound(o.sound)?.kit;
    for (const [pid, p] of Object.entries(pats)) {
      if (!isObj(p)) continue;
      const q = { bars: clamp(Number(p.bars) || 1, 0.25, 64) };
      if (p.name) q.name = String(p.name);
      if (isObj(p.hits)) { q.hits = {}; for (const [d, h] of Object.entries(p.hits)) { if (typeof h !== 'string') continue; const c = h.replace(/[\s|]/g, ''), want = gridFor(c.length, q.bars, song.beats); // a miscounted row would drift against everything else
        q.hits[d] = want === c.length ? h : c.padEnd(want, '.').slice(0, want);
        if (want !== c.length) bad.push(`${at}.patterns.${pid}.hits.${d} had ${c.length} steps for ${q.bars} bars of ${song.beats} beats, so it was cut to ${want}. Write it again as ${want} steps, with | after every bar`);
        if (kit && !kit[d]) bad.push(`${at}.patterns.${pid}: the kit has no "${d}" (it has ${Object.keys(kit).join(', ')})`); } }
      if (p.notes !== undefined) { const pr = []; const txt = Array.isArray(p.notes) ? p.notes.map((n) => (Array.isArray(n) ? n.join(' ') : String(n))).join(', ') : String(p.notes); parseNotes(txt, pr); q.notes = txt; for (const x of pr.slice(0, 3)) bad.push(`${at}.patterns.${pid}: ${x}`); if (kit && txt.trim()) bad.push(`${at}.patterns.${pid}: a drum kit plays hits, not notes`); }
      if (!q.hits && q.notes === undefined) q[kit ? 'hits' : 'notes'] = kit ? {} : '';
      o.patterns[String(pid).replace(/[.\s+]/g, '-')] = q;
    }
    return o;
  });
  const busIds = new Set();
  song.buses = (s.buses ? asList(s.buses) : clone(DEFAULT_BUSES)).map((b) => { const id = uniq(b.id || b.name || 'bus', busIds); return { id, name: String(b.name || id), vol: clamp(Number(b.vol) || 0, -60, 12), fx: cleanFx(b.fx, `buses.${id}.fx`, bad) }; });
  for (const t of song.tracks) for (const b of Object.keys(t.sends)) if (!busIds.has(b)) { bad.push(`tracks.${t.id}.sends.${b}: there is no bus "${b}" (there are ${[...busIds].join(', ')})`); delete t.sends[b]; }
  song.master = { vol: clamp(Number(s.master?.vol) || 0, -40, 24), fx: cleanFx(s.master?.fx, 'master.fx', bad) }; // before sections, so moves can point at it
  const secIds = new Set();
  song.sections = asList(s.sections).map((c) => {
    const id = uniq(c.id || c.name || 'section', secIds), at = `sections.${id}`;
    const o = { id, name: String(c.name || id), bars: clamp(Math.round(Number(c.bars) || 4), 1, 128), play: {} };
    for (const [t, p] of Object.entries(isObj(c.play) ? c.play : {})) {
      if (!p) continue;
      const tr = song.tracks.find((x) => x.id === t);
      if (!tr) { bad.push(`${at}.play: there is no track "${t}"`); continue; }
      const names = String(p).trim().split(/\s+/), ok = names.filter((n) => tr.patterns[n]);
      for (const n of names) if (!tr.patterns[n]) bad.push(`${at}.play.${t}: the track has no pattern "${n}"`);
      if (ok.length) o.play[t] = ok.join(' ');
    }
    const moves = Array.isArray(c.moves) ? c.moves : isObj(c.moves) ? Object.values(c.moves) : [];
    o.moves = [];
    for (const m of moves) {
      if (!isObj(m) || !m.on) continue;
      const pts = (Array.isArray(m.points) ? m.points : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).sort((a, b) => a[0] - b[0]);
      if (!pts.length) { bad.push(`${at}: move on "${m.on}" needs points [[bar, value], ...]`); continue; }
      const err = checkTarget(song, m.on);
      if (err) { bad.push(`${at}: ${err}`); continue; }
      o.moves.push({ on: m.on, points: pts.map((p) => [p[0], p[1]]) });
    }
    if (!o.moves.length) delete o.moves;
    return o;
  });
  if (!song.sections.length) song.sections.push({ id: 'loop', name: 'Loop', bars: 4, play: Object.fromEntries(song.tracks.filter((t) => Object.keys(t.patterns).length).map((t) => [t.id, Object.keys(t.patterns)[0]])) });
  const { master, ...head } = song;
  return { song: { ...head, master }, problems: bad };
}

/** 'bass.Growl', 'bass.vol', 'bass.send.space', 'bass.fx.filter.cut', 'master.fx.eq.high', 'buses.space.vol' */
export function splitTarget(on) { const p = String(on).replace(/^tracks\./, '').split('.'); return p[0] === 'buses' ? { bus: p[1], rest: p.slice(2) } : p[0] === 'master' ? { master: true, rest: p.slice(1) } : { track: p[0], rest: p.slice(1) }; }
export function checkTarget(song, on) {
  const { bus, master, track, rest } = splitTarget(on);
  const home = master ? song.master : bus ? song.buses.find((b) => b.id === bus) : song.tracks.find((t) => t.id === track);
  if (!home) return `cannot automate "${on}": no such track`;
  if (rest[0] === 'vol' || (rest[0] === 'pan' && track)) return null;
  if (rest[0] === 'fx') { const f = home.fx.find((x) => x.id === rest[1]); if (!f) return `cannot automate "${on}": no effect "${rest[1]}" there (it has ${home.fx.map((x) => x.id).join(', ') || 'none'})`; const sp = FX[f.type].params[rest[2]]; return (sp && !sp.text && !sp.options) || (f.type === 'custom' && rest[2] in f.knobs) ? null : `cannot automate "${on}": ${f.type} has no number "${rest[2]}"`; }
  if (track && rest[0] === 'send') return song.buses.some((b) => b.id === rest[1]) ? null : `cannot automate "${on}": no bus "${rest[1]}"`;
  const k = resolveSound(home.sound)?.knobs || {};
  const name = rest[0] === 'knobs' ? rest[1] : rest[0];
  return track && name in k ? null : `cannot automate "${on}": the sound has no knob "${name}" (it has ${Object.keys(k).join(', ') || 'none'})`;
}

// ───────────────────────────── timeline ─────────────────────────────
const hash = (a, b, c) => { let h = (a * 73856093) ^ (b * 19349663) ^ (c * 83492791); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** All note events per track in song beats, plus section boundaries. */
export function timeline(song) {
  const bb = song.beats, secs = [];
  let at = 0;
  for (const c of song.sections) { secs.push({ id: c.id, name: c.name, start: at, end: at + c.bars * bb, bars: c.bars, sec: c }); at += c.bars * bb; }
  const grid = song.swingOn === 8 ? 0.5 : 0.25, push = (song.swing * grid) / 3;
  const swing = (b) => { if (!push) return b; const g = b / grid, r = Math.round(g); return Math.abs(g - r) < 0.02 && r % 2 !== 0 ? b + push : b; };
  const events = {};
  song.tracks.forEach((t, ti) => {
    const ev = [], oct = (t.octave || 0) * 12;
    for (const c of secs) {
      const chain = c.sec.play[t.id]?.split(' ');
      if (!chain) continue;
      let pos = c.start, k = 0;
      while (pos < c.end - 1e-6) {
        const pid = chain[k++ % chain.length], p = t.patterns[pid], len = p.bars * bb;
        const put = (start, note, dur, vel, pad) => {
          const b = pos + start;
          if (start >= len - 1e-6 || b >= c.end - 1e-6) return;
          const r = hash(ti + 1, Math.round(b * 96), note), h = t.human || 0;
          ev.push({ beat: Math.max(0, swing(b) + (r - 0.5) * h * 0.05), end: Math.min(c.end, swing(b) + dur), note, vel: clamp(vel * (1 + (hash(ti + 7, Math.round(b * 96), note) - 0.5) * h * 0.5), 0.02, 1), pad });
        };
        if (p.notes) for (const n of parseNotes(p.notes)) put(n.start, n.note + oct, n.len, n.vel);
        for (const [pad, txt] of Object.entries(p.hits || {})) {
          const { steps, hits } = parseHits(txt), w = len / (steps || 1);
          for (const h of hits) for (let r = 0; r < h.roll; r++) put((h.step + r / h.roll) * w, 60, w / h.roll, h.vel * (r ? 0.82 : 1), pad);
        }
        pos += len;
      }
    }
    events[t.id] = ev.sort((a, b) => a.beat - b.beat);
  });
  return { sections: secs, beats: at, events };
}

// ───────────────────────────── editing ─────────────────────────────
const stepInto = (node, key) => (Array.isArray(node) ? node.find((x) => x?.id === key) ?? (/^\d+$/.test(key) ? node[+key] : undefined) : isObj(node) ? node[key] : undefined);
export function getPath(song, path) { return String(path).split('.').filter(Boolean).reduce((n, k) => (n === undefined || n === null ? undefined : stepInto(n, k)), song); }
const deepMerge = (a, b) => { if (!isObj(a) || !isObj(b)) return clone(b); const o = { ...a }; for (const [k, v] of Object.entries(b)) { if (v === null) delete o[k]; else o[k] = deepMerge(o[k], v); } return o; };

/** Apply one edit in place. {set:path,to} {merge:path,with} {del:path} {order:'tracks',ids:[]} */
export function applyEdit(song, e) {
  const verb = 'set' in e ? 'set' : 'merge' in e ? 'merge' : 'del' in e ? 'del' : 'order' in e ? 'order' : null;
  if (!verb) throw new Error('an edit needs set, merge, del or order');
  const path = String(e[verb]), keys = path.split('.').filter(Boolean);
  if (verb === 'order') {
    const list = getPath(song, path);
    if (!Array.isArray(list) || !Array.isArray(e.ids)) throw new Error(`order needs a list and ids`);
    list.sort((a, b) => { const i = e.ids.indexOf(a.id), j = e.ids.indexOf(b.id); return (i < 0 ? 1e6 : i) - (j < 0 ? 1e6 : j); });
    return song;
  }
  if (!keys.length) { if (verb === 'set' && isObj(e.to)) { for (const k of Object.keys(song)) delete song[k]; Object.assign(song, clone(e.to)); return song; } throw new Error('empty path'); }
  if (keys.some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype')) throw new Error('bad path');
  let node = song;
  for (let i = 0; i < keys.length - 1; i++) {
    let nx = stepInto(node, keys[i]);
    if (typeof nx === 'string' && (keys[i] === 'sound' || keys[i - 1] === 'kit')) { nx = { use: nx }; node[keys[i]] = nx; } // 'Reese' → {use:'Reese'} so it can be tweaked
    if (nx === undefined || nx === null) {
      if (verb === 'del') return song;
      if (Array.isArray(node)) throw new Error(`"${keys.slice(0, i + 1).join('.')}" does not exist`);
      nx = ['tracks', 'sections', 'buses', 'fx', 'moves'].includes(keys[i]) ? [] : {};
      node[keys[i]] = nx;
    }
    node = nx;
    if (typeof node !== 'object') throw new Error(`"${keys.slice(0, i + 1).join('.')}" is a plain value, nothing inside it to change`);
  }
  const last = keys.at(-1);
  if (Array.isArray(node)) {
    const i = node.findIndex((x) => x?.id === last), j = i < 0 && /^\d+$/.test(last) && +last < node.length ? +last : i;
    if (verb === 'del') { if (j >= 0) node.splice(j, 1); if (keys[0] === 'tracks' && keys.length === 2) for (const c of song.sections || []) delete c.play?.[last]; return song; }
    const val = verb === 'set' ? { id: last, ...clone(e.to) } : { id: last, ...deepMerge(j >= 0 ? node[j] : {}, e.with) };
    val.id = last;
    if (j >= 0) node[j] = val;
    else {
      const b = e.before ? node.findIndex((x) => x.id === e.before) : e.after ? node.findIndex((x) => x.id === e.after) + 1 : -1;
      if (b >= 0 && (e.before || b > 0)) node.splice(b, 0, val); else node.push(val);
    }
    return song;
  }
  if (verb === 'del') delete node[last];
  else if (verb === 'set') node[last] = clone(e.to);
  else {
    const cur = typeof node[last] === 'string' && last === 'sound' ? { use: node[last] } : node[last];
    node[last] = Array.isArray(cur) && isObj(e.with) ? Object.entries(e.with).reduce((l, [id, v]) => { applyEdit({ l }, v === null ? { del: `l.${id}` } : { merge: `l.${id}`, with: v }); return l; }, cur) : deepMerge(cur, e.with);
  }
  return song;
}

/** Apply many edits to a copy. Bad edits are skipped and reported, good ones still land. */
export function applyEdits(song, edits) {
  const next = clone(song), failed = [];
  for (const e of edits) { const before = clone(next); try { applyEdit(next, e); } catch (x) { failed.push(`${JSON.stringify(e).slice(0, 120)}: ${x.message}`); for (const k of Object.keys(next)) delete next[k]; Object.assign(next, before); } }
  const { song: clean, problems } = normalise(next);
  return { song: clean, problems: [...failed, ...problems] };
}

/** Text of a value that does not depend on the order of its keys. */
export const stable = (v) => JSON.stringify(v, (_, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

/** What changed between two songs, in words a person can scan. */
export function describeChanges(a, b) {
  const out = [], j = stable, by = (l) => new Map(l.map((x) => [x.id, x]));
  if (a.title !== b.title) out.push({ what: 'Song', text: `renamed to ${b.title}` });
  if (a.bpm !== b.bpm) out.push({ what: 'Song', text: `tempo ${a.bpm} to ${b.bpm}` });
  if (a.key !== b.key) out.push({ what: 'Song', text: `key ${b.key}` });
  if ((a.speed || 1) !== (b.speed || 1)) out.push({ what: 'Song', text: `speed ${Math.round((b.speed || 1) * 100)}%` });
  if (a.swing !== b.swing) out.push({ what: 'Song', text: `swing ${Math.round(b.swing * 100)}%` });
  const A = by(a.tracks), B = by(b.tracks);
  for (const [id, t] of B) {
    const o = A.get(id);
    if (!o) { out.push({ what: t.name, track: id, text: 'new track' }); continue; }
    const c = [];
    if (j(o.sound) !== j(t.sound)) { const ro = resolveSound(o.sound), rn = resolveSound(t.sound); if (ro?.code === rn?.code && rn?.knobs && ro?.knobs) { const k = Object.keys(rn.knobs).filter((x) => rn.knobs[x] !== ro.knobs[x]); c.push(k.length ? k.map((x) => `${x} ${Math.round((ro.knobs[x] ?? 0) * 100)} to ${Math.round(rn.knobs[x] * 100)}`).join(', ') : 'sound adjusted'); } else c.push(rn?.name && rn.name !== ro?.name ? `sound is now ${rn.name}` : 'sound rebuilt'); }
    if (j(o.patterns) !== j(t.patterns)) { const n = Object.keys(t.patterns).filter((p) => !o.patterns[p]), m = Object.keys(t.patterns).filter((p) => o.patterns[p] && j(o.patterns[p]) !== j(t.patterns[p])); if (n.length) c.push(`new pattern ${n.join(', ')}`); if (m.length) c.push(`pattern ${m.join(', ')} rewritten`); if (!n.length && !m.length) c.push('pattern removed'); }
    if (j(o.fx) !== j(t.fx)) { const n = t.fx.filter((f) => !o.fx.some((x) => x.id === f.id)).map((f) => (f.name || FX[f.type].label).toLowerCase()), g = o.fx.filter((f) => !t.fx.some((x) => x.id === f.id)).map((f) => FX[f.type].label.toLowerCase()); const m = t.fx.filter((f) => { const x = o.fx.find((y) => y.id === f.id); return x && j(x) !== j(f); }).map((f) => (f.name || FX[f.type].label).toLowerCase()); if (n.length) c.push(`added ${n.join(', ')}`); if (g.length) c.push(`removed ${g.join(', ')}`); if (m.length) c.push(`${m.join(', ')} adjusted`); }
    if (o.vol !== t.vol) c.push(`level ${t.vol > o.vol ? '+' : '−'}${Math.abs(+(t.vol - o.vol).toFixed(1))} dB`);
    if (o.pan !== t.pan) c.push('moved in the stereo field');
    if (j(o.sends) !== j(t.sends)) c.push('reverb and echo amounts');
    if (o.name !== t.name) c.push(`renamed from ${o.name}`);
    if (!!o.mute !== !!t.mute) c.push(t.mute ? 'muted' : 'unmuted');
    if ((o.human || 0) !== (t.human || 0) || (o.octave || 0) !== (t.octave || 0)) c.push('feel');
    if (c.length) out.push({ what: t.name, track: id, text: c.join(', ') });
  }
  for (const [id, t] of A) if (!B.has(id)) out.push({ what: t.name, text: 'removed' });
  const S = by(a.sections);
  const added = b.sections.filter((s) => !S.has(s.id)), gone = a.sections.filter((s) => !b.sections.some((x) => x.id === s.id));
  if (added.length) out.push({ what: 'Arrangement', text: `added ${added.map((s) => s.name).join(', ')}` });
  if (gone.length) out.push({ what: 'Arrangement', text: `removed ${gone.map((s) => s.name).join(', ')}` });
  for (const s of b.sections) { const o = S.get(s.id); if (!o) continue; const c = []; if (o.bars !== s.bars) c.push(`${s.bars} bars`); if (j(o.play) !== j(s.play)) c.push('who plays'); if (j(o.moves || []) !== j(s.moves || [])) c.push('movement'); if (c.length) out.push({ what: s.name, section: s.id, text: c.join(', ') }); }
  if (j(a.buses) !== j(b.buses)) out.push({ what: 'Reverb and echo', text: 'adjusted' });
  if (j(a.master) !== j(b.master)) out.push({ what: 'Master', text: 'adjusted' });
  return out;
}
