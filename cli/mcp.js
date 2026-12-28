#!/usr/bin/env node
// Music Flow as tools for any Claude: `claude mcp add music-flow -- node /path/to/cli/mcp.js`
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { normalise, applyEdits, describeChanges, timeline } from '../studio/engine/song.js';
import { listen, reportText } from '../studio/engine/ears.js';
import { render, toWav } from '../studio/engine/engine.js';
import { reference, CRAFT } from '../studio/engine/guide.js';
import { formatSong, range } from './flow.js';
import { loadSamples } from './samples.js';
import { picture } from './picture.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), SONGS = path.join(ROOT, 'songs'), DEMOS = path.join(ROOT, 'studio/demos');
fs.mkdirSync(SONGS, { recursive: true });
const file = (id) => { if (!/^[\w-]{1,80}$/.test(id || '')) throw new Error('a song id has only letters, digits, - and _'); return path.join(SONGS, id + '.json'); };
const open = (id) => { const f = file(id), d = path.join(DEMOS, id + '.json'), at = fs.existsSync(f) ? f : fs.existsSync(d) ? d : null; if (!at) throw new Error(`no song "${id}"`); return normalise(JSON.parse(fs.readFileSync(at, 'utf8'))).song; };
const save = (id, s) => { fs.writeFileSync(file(id) + '.tmp', formatSong(s)); fs.renameSync(file(id) + '.tmp', file(id)); };
const S = { type: 'string' }, song = { ...S, description: 'song id, the file name in songs/ without .json' }, part = { ...S, description: 'a section id, or bars like 9-16. Leave out for the whole song' };
const TOOLS = {
  reference: ['Song format, edit commands, every sound, effect and the patch language. Read once before writing music.', {}, [], () => CRAFT + '\n\n' + reference()],
  list_songs: ['List songs.', {}, [], () => [...new Set([...fs.readdirSync(SONGS), ...fs.readdirSync(DEMOS)].filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)))].map((id) => { const s = open(id); return `${id}: ${s.title}, ${s.bpm} bpm, ${s.key}, ${s.tracks.length} tracks, ${timeline(s).beats / s.beats} bars`; }).join('\n')],
  read_song: ['The whole song document.', { song }, ['song'], (a) => formatSong(open(a.song))],
  edit_song: ['Change a song. An open studio window updates as you write. Creates the song if it does not exist.', { song, edits: { type: 'array', items: { type: 'object' }, description: 'edit commands, see reference: {"set":path,"to":value} {"merge":path,"with":{}} {"del":path} {"order":path,"ids":[]}' } }, ['song', 'edits'], (a) => { let s; try { s = open(a.song); } catch { file(a.song); s = normalise({ title: a.song }).song; s.sections = []; } const { song: n, problems } = applyEdits(s, a.edits); save(a.song, n); return [...describeChanges(normalise(s).song, n).map((c) => `${c.what}: ${c.text}`), ...problems.map((p) => '! ' + p)].join('\n') || 'No change'; }],
  listen: ['Hear the song: loudness, balance, energy per bar, levels, clashes, chords.', { song, part }, ['song'], (a) => { const s = open(a.song); return reportText(listen(s, { ...range(s, a.part), samples: loadSamples(file(a.song)) })); }],
  look: ['See the song: waveform, spectrogram and notes as a picture.', { song, part }, ['song'], (a) => { const s = open(a.song), at = range(s, a.part); return { image: picture(s, listen(s, { ...at, samples: loadSamples(file(a.song)), keepAudio: true }), at).toString('base64') }; }],
  render: ['Write a WAV file next to the song.', { song, part }, ['song'], (a) => { const s = open(a.song), f = file(a.song).replace(/\.json$/, `${a.part ? '-' + a.part : ''}.wav`); fs.writeFileSync(f, Buffer.from(toWav(render(s, { ...range(s, a.part), samples: loadSamples(file(a.song)) })))); return f; }],
};
const reply = (id, x) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...x }) + '\n');
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.id === undefined) return;
  if (m.method === 'initialize') return reply(m.id, { result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'music-flow', version: '0.1.0' } } });
  if (m.method === 'ping') return reply(m.id, { result: {} });
  if (m.method === 'tools/list') return reply(m.id, { result: { tools: Object.entries(TOOLS).map(([name, [description, properties, required]]) => ({ name, description, inputSchema: { type: 'object', properties, required } })) } });
  if (m.method === 'tools/call') { try { const t = TOOLS[m.params.name]; if (!t) throw new Error('no such tool'); const r = t[3](m.params.arguments || {}); return reply(m.id, { result: { content: [r.image ? { type: 'image', data: r.image, mimeType: 'image/png' } : { type: 'text', text: r }] } }); } catch (e) { return reply(m.id, { result: { isError: true, content: [{ type: 'text', text: e.message }] } }); } }
  reply(m.id, { error: { code: -32601, message: 'not supported' } });
});
