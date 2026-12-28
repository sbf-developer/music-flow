import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compile } from '../studio/engine/lang.js';
import { SOUNDS } from '../studio/engine/sounds.js';
import { FX } from '../studio/engine/fx.js';
import { normalise, applyEdits, parseNotes, formatNotes, parseHits, timeline, describeChanges, stable, toMidi, noteName } from '../studio/engine/song.js';
import { render, toWav, measureLevel } from '../studio/engine/engine.js';
import { parseWav } from '../studio/engine/wav.js';
import { listen, chordName } from '../studio/engine/ears.js';
import { hummed } from '../studio/engine/hum.js';
import { objectStream, askClaude, readable } from '../studio/ai.js';

const one = (sound, notes = '0 A3 1 .8', more = {}) => normalise({ bpm: 120, key: 'A minor', tracks: [{ id: 'a', sound, patterns: { A: { bars: 1, notes } }, ...more }], sections: [{ id: 'x', bars: 1, play: { a: 'A' } }] }).song;
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const demos = fs.readdirSync(new URL('../studio/demos/', import.meta.url)).map((f) => [f, JSON.parse(fs.readFileSync(new URL('../studio/demos/' + f, import.meta.url)))]);

test('every library sound compiles', () => { for (const [n, s] of Object.entries(SOUNDS)) if (s.code) assert.doesNotThrow(() => compile(s.code, s.knobs), n); });
test('patch errors say what and where', () => {
  assert.throws(() => compile('x = saw(f)\nout = lowpass(x)'), /line 2: unknown function "lowpass"/);
  assert.throws(() => compile('out = saw(f, vox=2)'), /has no "vox"/);
  assert.throws(() => compile('x = 1'), /out =/);
});
test('sounds play in tune', () => {
  for (const s of ['Warm keys', 'Nylon guitar', 'Grand piano', 'Chip lead', 'Marimba']) {
    const { L } = render(one(s), { tail: 0 }), a = L.subarray(8000, 16000); let best = 0, lag = 0;
    for (let l = 100; l < 300; l++) { let c = 0, e = 0; for (let i = 0; i < 4000; i++) { c += a[i] * a[i + l]; e += a[i + l] ** 2; } c /= Math.sqrt(e) + 1e-9; if (c > best) { best = c; lag = l; } }
    assert.ok(Math.abs(44100 / lag - 220) < 3, `${s}: ${44100 / lag} Hz`);
  }
});
test('every effect stays finite and under the ceiling', () => { for (const type of Object.keys(FX)) { const { L } = render(one('Supersaw', '0 A3+E4 2 1', { fx: [{ type }] }), { tail: 0.3 }); assert.ok(L.every(Number.isFinite), type); assert.ok(peak(L) <= 0.892, type); } });
test('a runaway patch is silenced', () => { const { L } = render(one({ code: 'fb = saw(f) + fb*3\nout = fb', knobs: {} }), { tail: 0.2 }); assert.ok(L.every(Number.isFinite) && peak(L) <= 0.892); });
test('rendering is repeatable', () => { const s = demos[0][1], a = render(normalise(s).song, { to: 8 }).L, b = render(normalise(s).song, { to: 8 }).L; assert.deepEqual(a.slice(0, 99999), b.slice(0, 99999)); });
test('loudness matching evens out made-up patches', () => { const q = measureLevel({ code: 'out = saw(f)*.01', knobs: {} }), l = measureLevel({ code: 'out = saw(f)*.02', knobs: {} }); assert.ok(Math.abs(q - l - 6) < 0.3); });
test('notes and hits survive a round trip', () => {
  const t = '0 C3+Eb3+G3 4 .7, 4.5 Bb2 1.25 .5'; assert.equal(formatNotes(parseNotes(t), true), t);
  assert.equal(toMidi('C4'), 60); assert.equal(noteName(61, true), 'Db4');
  assert.deepEqual(parseHits('x.r.').hits.map((h) => [h.step, h.roll]), [[0, 1], [2, 2]]);
});
test('patterns loop, chains alternate, triplets fit', () => {
  const { song } = normalise({ tracks: [{ id: 'd', sound: 'House kit', patterns: { A: { bars: 1, hits: { kick: 'x...' } }, B: { bars: 1, hits: { kick: 'xxx' } } } }], sections: [{ id: 's', bars: 4, play: { d: 'A B' } }] });
  assert.deepEqual(timeline(song).events.d.map((e) => +e.beat.toFixed(2)), [0, 4, 5.33, 6.67, 8, 12, 13.33, 14.67]);
});
test('edits: good ones land, bad ones are explained', () => {
  const s = demos.find(([f]) => f.startsWith('harbour'))[1], { song, problems } = applyEdits(s, [{ set: 'tracks.bass.sound.knobs.Bite', to: 0.9 }, { set: 'bpm.x', to: 1 }, { set: 'sections.gap', to: { name: 'Gap', bars: 2 }, before: 'drop' }, { set: 'tracks.bass.fx.zap', to: { type: 'zap' } }]);
  assert.equal(song.tracks.find((t) => t.id === 'bass').sound.knobs.Bite, 0.9);
  assert.equal(song.sections.findIndex((x) => x.id === 'gap') + 1, song.sections.findIndex((x) => x.id === 'drop'));
  assert.equal(problems.length, 2); assert.match(problems.join(), /no effect "zap"/);
  assert.ok(describeChanges(normalise(s).song, song).some((c) => c.what === 'Bass'));
});
test('edits cannot touch object prototypes', () => { applyEdits(demos[0][1], [{ set: '__proto__.hacked', to: 1 }]); assert.equal({}.hacked, undefined); });
test('the demo songs are clean and loud enough', () => { for (const [f, raw] of demos) { const { song, problems } = normalise(raw); assert.deepEqual(problems, [], f); const part = timeline(song).sections[2], r = listen(song, { from: part.start, to: part.start + 8 }); assert.ok(r.lufs > -22 && r.peak <= -0.9, `${f} ${r.lufs}`); } });
test('chords get their names', () => { const w = (...n) => Array.from({ length: 12 }, (_, i) => (n.includes(i) ? 1 : 0)); assert.equal(chordName(w(0, 3, 7, 10), 0, true), 'Cm7'); assert.equal(chordName(w(5, 9, 0), 9, true), 'F/A'); });
test('wav files read back', () => { const L = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 9) * 0.5), r = parseWav(toWav({ L, R: L, sr: 44100 })); assert.equal(r.sr, 44100); assert.ok(Math.abs(r.data[500] - L[500]) < 1e-3); });
test('a hummed tune becomes the right notes', () => { const { L } = render(one('Whistle', '0 A4 1 .8, 1 C5 .5 .8, 1.5 D5 .5 .8, 2 E5 1.5 .8'), { tail: 0.3 }); assert.deepEqual(hummed(L, 44100, { bpm: 120, key: 'A minor', beats: 4 }).map((n) => [n.start, n.note]), [[0, 69], [1, 72], [1.5, 74], [2, 76]]); });
test('edits are read out of streaming text', () => { const feed = objectStream(), t = 'ok ```\n{"say":"a } b"}\n{"set":"x","to":{"a":1}}\n```', got = []; for (let i = 0; i <= t.length; i++) got.push(...feed(t.slice(0, i))); assert.deepEqual(got, [{ say: 'a } b' }, { set: 'x', to: { a: 1 } }]); });
test('asking: edits arrive live, mistakes go back once for repair', async () => {
  const song = normalise(demos[0][1]).song, asked = [], replies = [`{"say":"Slower."}\n{"set":"bpm","to":50}\n{"set":"tracks.${song.tracks[0].id}.fx.oops","to":{"type":"nope"}}`, '{"say":"Slower and fixed."}'];
  const out = await askClaude({ home: { ask: async (t, { onText }) => { asked.push(t.at(-1).content); const r = replies.shift(); onText(r); return r; } }, song, text: 'slower', sel: {}, beat: 0, history: [], onStatus() {}, onSay() {}, onSong() {} });
  assert.equal(out.song.bpm, 50); assert.equal(asked.length, 2); assert.match(asked[1], /no effect "nope"/); assert.equal(out.say, 'Slower and fixed.');
});
test('a slowed version is longer and lower', () => { const s = one('Chip lead', '0 A3 4 .8'), slow = { ...s, speed: 0.5 }, a = render(s, { tail: 0 }), b = render(slow, { tail: 0 }); assert.equal(b.L.length, a.L.length * 2); const z = (x) => { let n = 0; for (let i = 5001; i < 35000; i++) if (x[i - 1] < 0 && x[i] >= 0) n++; return n; }; assert.ok(Math.abs(z(a.L) / z(b.L) - 2) < 0.1); });
test('key order alone is not a change', () => { const s = normalise(demos[0][1]).song, flip = (v) => (Array.isArray(v) ? v.map(flip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, flip(x)])) : v); assert.equal(stable(flip(s)), stable(s)); assert.deepEqual(describeChanges(s, flip(s)), []); });
test('miscounted drum rows are put back on the grid and reported', () => {
  const make = (kick, bars = 4) => normalise({ tracks: [{ id: 'd', sound: 'House kit', patterns: { A: { bars, hits: { kick } } } }], sections: [{ id: 's', bars, play: { d: 'A' } }] });
  for (const n of [63, 66, 68, 70, 74]) { const { song, problems } = make('x...'.repeat(20).slice(0, n)); assert.equal(song.tracks[0].patterns.A.hits.kick.length, 64, `${n}`); assert.match(problems[0], new RegExp(`had ${n} steps`)); assert.ok(timeline(song).events.d.every((e) => Number.isInteger(e.beat * 4))); }
  for (const [row, bars] of [['x...x...x...x...|x...x...x...x...', 2], ['x.xx.', 1], ['xxxxxxxxxxxx', 1], ['x', 1], ['x'.repeat(32), 1]]) assert.deepEqual(make(row, bars).problems, []);
});
test('Claude sees drum rows split by bar', () => { const { song } = normalise({ tracks: [{ id: 'd', sound: 'House kit', patterns: { A: { bars: 2, hits: { kick: 'x...x...x...x...x.......x.......' } } } }] }); assert.match(readable(song), /x\.\.\.x\.\.\.x\.\.\.x\.\.\.\|x\.\.\.\.\.\.\.x/); });
