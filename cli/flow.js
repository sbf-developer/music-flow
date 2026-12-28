#!/usr/bin/env node
// Command line for people and for Claude Code. Run `flow help`.
import fs from 'node:fs';
import path from 'node:path';
import { normalise, applyEdits, describeChanges, getPath, timeline } from '../studio/engine/song.js';
import { render, toWav } from '../studio/engine/engine.js';
import { listen, reportText } from '../studio/engine/ears.js';
import { languageDocs } from '../studio/engine/lang.js';
import { fxDocs } from '../studio/engine/fx.js';
import { soundDocs, SOUNDS } from '../studio/engine/sounds.js';
import { SONG_DOC, EDIT_DOC } from '../studio/engine/guide.js';
import { loadSamples } from './samples.js';
import { picture } from './picture.js';

const HELP = `flow <command> <song.json> ...

  check   song.json                      list problems
  listen  song.json [part]               written report of how it sounds
  look    song.json [part] [-o out.png]  spectrogram, waveform and piano roll as a picture
  render  song.json [part] [-o out.wav]  audio file   (--only drums,bass  --stems dir)
  get     song.json path                 read one value, e.g. tracks.bass.sound
  set     song.json path value           value is JSON or plain text
  edit    song.json [edits.jsonl]        one edit per line, or from stdin: {"set":"bpm","to":124}
  docs    [sounds|effects|language|song] reference
  code    "Sound name"                   print a library sound's patch

part = a section id (drop), or bars (9-16)`;

const [cmd, file, ...rest] = process.argv.slice(2);
const opt = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest.splice(i, 2)[1] : undefined; };
const read = (f) => { const raw = JSON.parse(fs.readFileSync(f, 'utf8')); const { song, problems } = normalise(raw); return { song, problems }; };
const save = (f, s) => { fs.writeFileSync(f + '.tmp', formatSong(s)); fs.renameSync(f + '.tmp', f); };
/** Compact but diff-friendly JSON: short things stay on one line. */
export function formatSong(v, ind = '') {
  const flat = JSON.stringify(v);
  if (flat === undefined || v === null || typeof v !== 'object' || flat.length + ind.length < 150) return flat.replace(/^\{(.+)\}$/, '{ $1 }');
  const inn = ind + '  ';
  return Array.isArray(v) ? `[\n${v.map((x) => inn + formatSong(x, inn)).join(',\n')}\n${ind}]` : `{\n${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${inn}${JSON.stringify(k)}: ${formatSong(x, inn)}`).join(',\n')}\n${ind}}` + (ind ? '' : '\n');
}
export function range(song, part) {
  if (!part) return {};
  const m = /^(\d+)(?:-(\d+))?$/.exec(part);
  if (m) return { from: (m[1] - 1) * song.beats, to: (m[2] || m[1]) * song.beats };
  const s = timeline(song).sections.find((x) => x.id === part || x.name.toLowerCase() === part.toLowerCase());
  if (!s) throw new Error(`no section "${part}" (there are ${song.sections.map((x) => x.id).join(', ')})`);
  return { from: s.start, to: s.end };
}
const say = (l) => l.forEach((p) => console.log('! ' + p));

const run = {
  check() { const { song, problems } = read(file); say(problems); const t = timeline(song); console.log(`${song.title}: ${song.tracks.length} tracks, ${t.beats / song.beats} bars, ${((t.beats * 60) / song.bpm).toFixed(0)} s. ${problems.length ? problems.length + ' problems' : 'No problems.'}`); if (problems.length) process.exitCode = 1; },
  listen() { const { song, problems } = read(file); say(problems); console.log(reportText(listen(song, { ...range(song, rest[0]), samples: loadSamples(file) }))); },
  look() { const o = opt('-o') || file.replace(/\.json$/, '.png'); const { song } = read(file); const r = listen(song, { ...range(song, rest[0]), samples: loadSamples(file), keepAudio: true }); fs.writeFileSync(o, picture(song, r, range(song, rest[0]))); console.log(o); },
  render() {
    const stems = opt('--stems'), only = opt('--only')?.split(','), o = opt('-o') || file.replace(/\.json$/, '.wav'), { song, problems } = read(file); say(problems);
    const at = range(song, rest[0]), samples = loadSamples(file);
    if (stems) { fs.mkdirSync(stems, { recursive: true }); for (const t of song.tracks) { fs.writeFileSync(path.join(stems, t.id + '.wav'), Buffer.from(toWav(render(song, { ...at, samples, only: [t.id] })))); console.log(path.join(stems, t.id + '.wav')); } return; }
    fs.writeFileSync(o, Buffer.from(toWav(render(song, { ...at, samples, only })))); console.log(o);
  },
  get() { const v = getPath(read(file).song, rest[0] || ''); console.log(typeof v === 'string' ? v : formatSong(v)); },
  set() { let v = rest.slice(1).join(' '); try { v = JSON.parse(v); } catch { /* plain text */ } finish([{ set: rest[0], to: v }]); },
  edit() { const t = fs.readFileSync(rest[0] || 0, 'utf8'); finish(t.split('\n').filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l))); },
  docs() { const w = file || 'all', d = { sounds: soundDocs, effects: fxDocs, language: languageDocs, song: () => SONG_DOC + '\n\n' + EDIT_DOC }; console.log(w === 'all' ? Object.entries(d).map(([k, f]) => `# ${k}\n${f()}`).join('\n\n') : d[w]()); },
  code() { const s = SOUNDS[file]; if (!s) throw new Error(`no sound "${file}"`); console.log(s.code || formatSong(s.kit)); if (s.knobs) console.log('knobs', JSON.stringify(s.knobs)); },
};
function finish(edits) {
  const { song } = read(file), { song: next, problems } = applyEdits(song, edits);
  say(problems); save(file, next);
  for (const c of describeChanges(song, next)) console.log(`${c.what}: ${c.text}`);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === new URL(import.meta.url).pathname) {
  if (!run[cmd]) console.log(HELP); else try { await run[cmd](); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
