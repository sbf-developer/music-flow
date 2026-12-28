#!/usr/bin/env node
// npm start: serves the studio, keeps songs as files, pushes file changes to the open page,
// and passes what you type to Claude (API key, or the Claude Code you already have).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { formatSong } from './flow.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), APP = path.join(ROOT, 'studio'), SONGS = path.join(ROOT, 'songs'), PORT = Number(process.env.PORT) || 4321;
const KEY = process.env.ANTHROPIC_API_KEY, MODEL = process.env.MUSIC_FLOW_MODEL || 'claude-opus-5-6';
const hasCli = !KEY && spawnSync('claude', ['--version'], { stdio: 'ignore' }).status === 0;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wav': 'audio/wav' };
fs.mkdirSync(SONGS, { recursive: true });
const okId = (id) => /^[\w-]{1,80}$/.test(id), file = (id) => path.join(SONGS, id + '.json');
const body = (q) => new Promise((yes, no) => { let s = ''; q.setEncoding('utf8'); q.on('data', (d) => { s += d; if (s.length > 5e6) { no(new Error('too large')); q.destroy(); } }); q.on('end', () => yes(s)); q.on('error', no); });

async function viaApi(turns, res, signal) {
  // the reference and craft notes never change, so they are cached between requests
  const messages = turns.map((t, i) => ({ role: t.role, content: [{ type: 'text', text: t.content, ...(i === 0 ? { cache_control: { type: 'ephemeral' } } : {}) }] }));
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: MODEL, max_tokens: 32000, stream: true, messages }) });
  if (!r.ok) throw new Error(JSON.parse(await r.text())?.error?.message || `API error ${r.status}`);
  let buf = ''; const dec = new TextDecoder();
  for await (const c of r.body) { buf += dec.decode(c, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!l.startsWith('data: ')) continue; const e = JSON.parse(l.slice(6)); if (e.type === 'content_block_delta' && e.delta.text) res.write(e.delta.text); if (e.type === 'error') throw new Error(e.error.message); } }
}
function viaClaudeCode(turns, res, signal) {
  return new Promise((yes, no) => {
    const text = turns.map((t, i) => (i ? `\n\n[${t.role === 'user' ? 'Request' : 'Your earlier reply'}]\n` : '') + t.content).join('');
    const p = spawn('claude', ['-p', '--output-format', 'stream-json', '--include-partial-messages', '--verbose', '--no-session-persistence', '--tools', ''], { cwd: SONGS, signal }); let buf = '', err = '';
    p.on('error', no); p.stderr.on('data', (d) => { err += d; });
    p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const e = JSON.parse(l); if (e.type === 'stream_event' && e.event?.delta?.text) res.write(e.event.delta.text); } catch { /* partial noise */ } } });
    p.on('close', (c) => (c ? no(new Error(err.trim().slice(0, 300) || `Claude Code stopped (${c})`)) : yes())); p.stdin.end(text);
  });
}

const server = http.createServer(async (q, s) => {
  const send = (code, data, type = 'application/json') => { s.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); s.end(data); };
  try {
    const host = (q.headers.host || '').replace(/:\d+$/, ''), origin = q.headers.origin;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host) || (origin && new URL(origin).host !== q.headers.host)) return send(403, 'Only this computer can use the studio', 'text/plain');
    const url = new URL(q.url, 'http://x'), [, api, what, id, extra] = url.pathname.split('/').map(decodeURIComponent);
    if (api === 'api') {
      if (what === 'info') return send(200, JSON.stringify({ ai: KEY ? 'api' : hasCli ? 'claude-code' : null }));
      if (what === 'ask' && q.method === 'POST') {
        const { turns } = JSON.parse(await body(q)); if (!KEY && !hasCli) return send(501, 'No AI is set up', 'text/plain');
        const ctl = new AbortController(); s.on('close', () => ctl.abort()); s.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        try { await (KEY ? viaApi : viaClaudeCode)(turns, s, ctl.signal); } catch (e) { if (!ctl.signal.aborted) s.write('\u0000error:' + e.message); } return s.end();
      }
      if (what === 'songs' && !id) return send(200, JSON.stringify(fs.readdirSync(SONGS).filter((f) => f.endsWith('.json')).map((f) => { const at = fs.statSync(path.join(SONGS, f)).mtimeMs; let title = f; try { title = JSON.parse(fs.readFileSync(path.join(SONGS, f))).title || f; } catch { /* half-written */ } return { id: f.slice(0, -5), title, at }; }).sort((a, b) => b.at - a.at)));
      if (id && !okId(id)) return send(400, '"bad name"');
      if (what === 'songs') {
        if (q.method === 'GET') return fs.existsSync(file(id)) ? send(200, fs.readFileSync(file(id))) : send(404, '"none"');
        if (q.method === 'PUT') { const t = formatSong(JSON.parse(await body(q))); fs.writeFileSync(file(id) + '.tmp', t); fs.renameSync(file(id) + '.tmp', file(id)); return send(200, '"ok"'); }
        if (q.method === 'DELETE') { fs.rmSync(file(id), { force: true }); return send(200, '"ok"'); }
      }
      if (what === 'watch') {
        s.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); s.write(':ok\n\n'); let was = fs.existsSync(file(id)) ? fs.readFileSync(file(id), 'utf8') : '';
        const look = () => { try { const now = fs.readFileSync(file(id), 'utf8'); if (now === was) return; const o = JSON.parse(now); was = now; s.write(`data: ${JSON.stringify(o)}\n\n`); } catch { /* not there, or mid-write */ } };
        fs.watchFile(file(id), { interval: 300 }, look); return s.on('close', () => fs.unwatchFile(file(id), look));
      }
      if (what === 'samples') { const dir = path.join(SONGS, id); if (!extra) return send(200, JSON.stringify(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.wav$/i.test(f)).map((f) => f.slice(0, -4)) : [])); const f = path.join(dir, path.basename(extra) + '.wav'); return fs.existsSync(f) ? send(200, fs.readFileSync(f), 'audio/wav') : send(404, '"none"'); }
      return send(404, '"no such thing"');
    }
    const p = path.normalize(path.join(APP, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
    if (!p.startsWith(APP + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return send(404, 'Not found', 'text/plain');
    send(200, fs.readFileSync(p), TYPES[path.extname(p)] || 'application/octet-stream');
  } catch (e) { if (!s.headersSent) send(500, JSON.stringify(e.message)); else s.end(); }
});
server.listen(PORT, '127.0.0.1', () => console.log(`Music Flow is running at http://localhost:${PORT}\nAI in the studio: ${KEY ? `Claude API (${MODEL})` : hasCli ? 'your Claude Code' : 'off (set ANTHROPIC_API_KEY or install Claude Code)'}`));
