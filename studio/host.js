// Where the studio lives: a Claude artifact, your own computer (npm start), or a plain web page.
// Each home offers the same five things: list, load, save, watch, ask.
const DEMOS = ['kaltstart-2', 'harbour-lights', 'slow-tuesday', 'undertow', 'first-snow'];
const wait = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
const demo = async (id) => { const r = await fetch(new URL(`./demos/${id}.json`, import.meta.url)); if (!r.ok) throw new Error('missing'); return r.json(); };
const TITLES = { 'kaltstart-2': 'Kaltstart II', 'harbour-lights': 'Harbour Lights', 'slow-tuesday': 'Slow Tuesday', undertow: 'Undertow', 'first-snow': 'First Snow' };
const withDemos = (list) => [...list, ...DEMOS.filter((d) => !list.some((x) => x.id === d)).map((id) => ({ id, title: TITLES[id], demo: true }))];

export async function findHome() {
  if (window.claude?.use) return artifactHome();
  try { const r = await fetch('/api/info'); if (r.ok) return localHome(await r.json()); } catch { /* not served by Music Flow */ }
  return browserHome();
}

function artifactHome() {
  // the page works at once; storage and Claude join when the viewer answers
  const late = { db: null, sample: null, downloads: null, dictation: null }, changed = new Set();
  const get = (n) => window.claude.use(n).then((x) => { late[n] = x; for (const f of changed) f(n); return x; }, () => null);
  const db = get('db'), sample = get('sample'); get('downloads'); get('dictation');
  const mem = browserHome();
  const rev = Math.random().toString(36).slice(2, 8); let n = 0, busy = null, next = null;
  const flush = async (d) => { while (next) { const w = next; next = null; try { await d.doc('songs/' + w.id).set(w.body); } catch (e) { home.onSaveError?.(e); } } busy = null; };
  const home = {
    kind: 'artifact', late, onChange: (f) => changed.add(f),
    async list() { const d = await wait(db, 9000); if (!d) return mem.list(); try { const s = await wait(d.collection('songs').get(), 9000); return withDemos((s?.docs || []).map((x) => ({ id: x.id, title: x.data().title, at: x.data().at })).sort((a, b) => (b.at || 0) - (a.at || 0))); } catch { return withDemos([]); } },
    async load(id) { const d = await wait(db, 9000); if (d) { try { const s = await wait(d.doc('songs/' + id).get(), 9000); if (s?.exists) return s.data().song; } catch { /* fall through to the demo */ } } return demo(id).catch(() => mem.load(id)); },
    async save(id, song) { const d = await wait(db, 9000); if (!d) return mem.save(id, song); next = { id, body: { title: song.title, song, by: rev + n++, at: Date.now() } }; busy ||= flush(d); return busy; },
    async remove(id) { const d = await wait(db, 9000); if (d) await d.doc('songs/' + id).delete(); else mem.remove(id); },
    watch(id, fn) { let off = () => {}, stop = false; db.then((d) => { if (!d || stop) return; off = d.doc('songs/' + id).onSnapshot((s) => { if (!s.exists || s.metadata.fromCache || s.metadata.hasPendingWrites) return; const x = s.data(); if (!String(x.by || '').startsWith(rev)) fn(x.song, x.note); }, () => {}); }); return () => { stop = true; off(); }; },
    async canAsk() { return !!(await wait(sample, 15000)); },
    async ask(turns, { onText, signal }) { const s = await wait(sample, 15000); if (!s) throw { code: 'unavailable' }; const r = await s(turns, { onText: ({ text }) => onText(text), signal, cache: false, effort: 'medium' }); return r.text; },
    async download(name, data) { if (!late.downloads) throw new Error('Downloads are not available in this view.'); await late.downloads.save({ filename: name, data }); },
  };
  return home;
}

function localHome(info) {
  const mine = new Map();
  return {
    kind: 'local', info,
    async list() { return withDemos(await (await fetch('/api/songs')).json()); },
    async load(id) { const r = await fetch('/api/songs/' + id); return r.ok ? r.json() : demo(id); },
    async save(id, song) { const body = JSON.stringify(song); mine.set(id, body); await fetch('/api/songs/' + id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body }); },
    async remove(id) { await fetch('/api/songs/' + id, { method: 'DELETE' }); },
    watch(id, fn) { const es = new EventSource('/api/watch/' + id); es.onmessage = (e) => { const s = JSON.parse(e.data); if (JSON.stringify(s) !== mine.get(id)) fn(s); }; return () => es.close(); },
    async samples(id) { return (await fetch(`/api/samples/${id}`)).json(); },
    async canAsk() { return info.ai !== null; },
    async ask(turns, { onText, signal }) {
      const r = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turns }), signal });
      if (!r.ok) throw new Error(await r.text());
      const rd = r.body.getReader(), dec = new TextDecoder(); let text = '';
      for (;;) { const { done, value } = await rd.read(); if (done) break; text += dec.decode(value, { stream: true }); onText(text); }
      const m = /\u0000error:(.*)$/s.exec(text); if (m) throw new Error(m[1]);
      return text;
    },
    async download(name, data) { linkSave(name, data); },
  };
}
const linkSave = (name, data) => { const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };

function browserHome() {
  const K = 'music-flow:', read = (k) => { try { return JSON.parse(localStorage.getItem(K + k)); } catch { return null; } }, write = (k, v) => { try { localStorage.setItem(K + k, JSON.stringify(v)); } catch { /* full or blocked */ } };
  return {
    kind: 'browser',
    async list() { return withDemos((read('index') || []).sort((a, b) => b.at - a.at)); },
    async load(id) { return read('song:' + id) || demo(id); },
    async save(id, song) { write('song:' + id, song); write('index', [{ id, title: song.title, at: Date.now() }, ...(read('index') || []).filter((x) => x.id !== id)]); },
    async remove(id) { try { localStorage.removeItem(K + 'song:' + id); } catch { /* blocked */ } write('index', (read('index') || []).filter((x) => x.id !== id)); },
    watch() { return () => {}; }, async canAsk() { return false; }, async ask() { throw { code: 'unavailable' }; }, async download(n, d) { linkSave(n, d); },
  };
}
