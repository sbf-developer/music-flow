// The studio: one song, one selection, and the ways to change them.
import { $, h, pop, closePop, item, field, toast, clamp } from './ui.js';
import { applyEdits, describeChanges, normalise, timeline, clone } from './engine/song.js';
import { Audio } from './audio.js';
import { findHome } from './host.js';
import { askClaude } from './ai.js';
import { drawScore, drawShape, colorVar, isLight } from './score.js';
import { drawDetail } from './panel.js';
import { parseWav } from './engine/wav.js';
import { hummed, beatboxed } from './engine/hum.js';
import { formatNotes, resolveSound, useFlats } from './engine/song.js';

const app = (window.flow = {
  song: null, id: null, sel: { track: null, section: null, pattern: null, pad: null, master: false }, tab: 'notes', past: [], future: [], talk: [], audio: new Audio(), playing: false, looping: null, report: null,

  // ── changing the song ──
  edit(edits, label, opts = {}) {
    const { song, problems } = applyEdits(app.livedFrom || app.song, edits);
    const before = app.livedFrom || app.song; app.livedFrom = null;
    if (problems.length) toast(problems[0], 5000);
    app.commit(song, label, opts, before);
  },
  /** while a knob is moving: hear it, but do not record a step yet */
  live(edits) { app.livedFrom ||= app.song; app.song = applyEdits(app.livedFrom, edits).song; app.audio.setSong(app.song); },
  commit(song, label, opts = {}, before = app.song) {
    if (JSON.stringify(song) === JSON.stringify(before)) { app.song = song; return; }
    app.past.push({ song: before, label }); if (app.past.length > 200) app.past.shift(); app.future = [];
    app.show(song, opts); app.save();
  },
  show(song, opts = {}) {
    app.song = song; app.comparing = false; app.audio.setSong(song); app.fixSelection(); app.drawTop(); drawScore(app);
    if (!opts.keepDetail && !(opts.keepEditor && app.editor)) drawDetail(app);
    app.drawPoint(); app.hearSoon();
  },
  undo() { const p = app.past.pop(); if (!p) return; app.future.push({ song: app.song, label: p.label }); const turn = app.talk.findLast((t) => !t.undone && t.after === JSON.stringify(app.song)); if (turn) turn.undone = true; app.show(p.song); app.save(); toast(`Undid: ${p.label}`); app.drawReply(); },
  redo() { const p = app.future.pop(); if (!p) return; app.past.push({ song: app.song, label: p.label }); app.show(p.song); app.save(); toast(`Redid: ${p.label}`); },
  save() { clearTimeout(app.saving); app.saving = setTimeout(() => app.home.save(app.id, app.song), 700); },

  // ── selection ──
  select(s) {
    const n = { ...app.sel, master: false, auto: false, ...s };
    if (s.master) { n.track = null; n.section = null; }
    if ('track' in s && s.track !== app.sel.track) { n.pad = null; if (!('pattern' in s)) n.pattern = null; }
    if ('section' in s && s.section && n.track && !('pattern' in s)) n.pattern = app.song.sections.find((x) => x.id === s.section)?.play[n.track]?.split(' ')[0] || n.pattern;
    app.sel = n; app.fixSelection(); drawScore(app); drawDetail(app); app.drawPoint();
  },
  fixSelection() { const { song, sel } = app, t = song.tracks.find((x) => x.id === sel.track); if (!t) { sel.track = null; sel.pattern = null; sel.pad = null; } if (!song.sections.some((s) => s.id === sel.section)) sel.section = null; if (t && !t.patterns[sel.pattern]) sel.pattern = song.sections.find((s) => s.id === sel.section)?.play[t.id]?.split(' ')[0] || Object.keys(t.patterns)[0] || null; },
  drawPoint() {
    const { song } = app, sel = app.sel.auto ? {} : app.sel, t = song.tracks.find((x) => x.id === sel.track), s = song.sections.find((x) => x.id === sel.section), b = $('#point');
    b.textContent = sel.master ? 'Master' : [t?.name, s?.name].filter(Boolean).join(' in ') || 'Whole song'; b.className = 'point' + (t ? (isLight(t) ? ' dark' : '') : ' all'); b.style.setProperty('--c', t ? colorVar(t) : ''); b.title = t || s ? 'Claude takes "this" and "here" to mean this. Click to point at the whole song.' : 'Click a track, block or section to point at it';
  },

  // ── transport ──
  play() { const s = app.audio.state, end = timeline(app.song).beats; app.playedAt = performance.now(); app.audio.play(s.beat >= end - 0.01 ? 0 : undefined); app.setPlaying(true); },
  stop() { app.audio.stop(); app.setPlaying(false); },
  toggle() { app.playing ? app.stop() : app.play(); },
  setPlaying(p) { if (app.playing === p) return; app.playing = p; document.body.classList.toggle('playing', p); $('#play').setAttribute('aria-label', p ? 'Pause' : 'Play'); app.frame(true); if (p) requestAnimationFrame(app.tick); },
  seek(b) { app.audio.seek(b); if (app.looping) { const s = timeline(app.song).sections.find((x) => x.id === app.looping); if (s && (b < s.start || b >= s.end)) app.loop(null); } app.frame(true); },
  loop(id) { const s = id && timeline(app.song).sections.find((x) => x.id === id); app.looping = s ? id : null; app.audio.loop(s ? [s.start, s.end] : null); if (s && (app.audio.state.beat < s.start || app.audio.state.beat >= s.end)) app.audio.seek(s.start); $('#loop').setAttribute('aria-pressed', String(!!s)); if (s) toast(`Looping ${s.name}`); app.frame(true); },
  tick() { app.frame(); if (app.playing) requestAnimationFrame(app.tick); },
  frame(force) {
    if (!app.song) return;
    const s = app.audio.state, beat = app.audio.now(app.song.bpm * (app.song.speed || 1)), ph = $('#playhead'), bb = app.song.beats;
    if (ph) ph.style.transform = `translateX(${beat * app.px}px)`;
    const bar = `<b>${Math.floor(beat / bb + 1e-6) + 1}.${Math.floor((beat % bb) + 1e-6) + 1}</b>`, sec = (beat * 60) / app.song.bpm / (app.song.speed || 1), m = (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`, txt = `${bar} <span>${m(sec)}</span>`;
    if (txt !== app.clock) { $('#clock').innerHTML = app.clock = txt; }
    for (const [id, p] of Object.entries(s.peaks)) { const l = document.getElementById('row-' + id)?.querySelector('.lvl'); if (l) l.style.transform = `scaleX(${p < 0.002 ? 0 : Math.min(1, Math.pow(p, 0.55) * 1.1).toFixed(3)})`; }
    const ml = $('#mL'); if (ml) { ml.style.transform = `scaleX(${clamp(1 + (20 * Math.log10(Math.max(s.l, s.r) + 1e-6)) / 48, 0, 1)})`; const x = s.cut > 0.5 ? `Limiter ${s.cut.toFixed(0)} dB` : app.report ? `${app.report.lufs.toFixed(1)} LUFS` : ''; if ($('#mtext').textContent !== x) $('#mtext').textContent = x; }
    if (app.editor) { let x = null; if (app.playing) { const c = app.where(beat, app.editor); if (c !== null) x = c; } app.editor.move(x); }
    if (app.playing && ph && !force) { const box = $('#score'), px = beat * app.px, head = 148; if (box.scrollWidth > box.clientWidth + 4 && (px < box.scrollLeft || px > box.scrollLeft + box.clientWidth - 220) && !app.scrolled) box.scrollLeft = Math.max(0, px - head / 2); }
  },
  /** how far through the open pattern the music is, or null when that pattern is not playing */
  where(beat, { track, pattern }) {
    if (app.tlFor !== app.song) { app.tlFor = app.song; app.tl = timeline(app.song); }
    const s = app.tl.sections.find((x) => beat >= x.start && beat < x.end), chain = s?.sec.play[track]?.split(' '), t = app.song.tracks.find((x) => x.id === track); if (!chain || !t) return null;
    let at = s.start; for (let i = 0; i < 4000; i++) { const p = chain[i % chain.length], len = t.patterns[p].bars * app.song.beats; if (beat < at + len) return p === pattern ? (beat - at) / len : null; at += len; if (at >= s.end) return null; }
    return null;
  },

  // ── humming and beatboxing ──
  async record(tid, pid) {
    const t = app.song.tracks.find((x) => x.id === tid), kit = resolveSound(t.sound).kit, bpm = app.song.bpm * (app.song.speed || 1), spb = 60 / bpm, bars = Math.min(8, t.patterns[pid].bars), beats = bars * app.song.beats; let mic;
    if (app.recording) return;
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch (e) { toast(e.name === 'NotFoundError' ? 'No microphone was found' : 'The microphone is not available here. Allow it in the browser and try again.', 5000); return; }
    app.stop(); await app.audio.start(); const ctx = app.audio.ctx, chunks = [], src = ctx.createMediaStreamSource(mic), an = ctx.createAnalyser(); src.connect(an); app.recording = true;
    const rec = new MediaRecorder(mic), t0 = ctx.currentTime + 0.15 + app.song.beats * spb;
    for (let b = -app.song.beats; b < beats; b++) { const o = ctx.createOscillator(), g = ctx.createGain(), at = t0 + b * spb; o.frequency.value = b % app.song.beats ? 2100 : 2800; g.gain.setValueAtTime(b < 0 ? 0.25 : 0.07, at); g.gain.exponentialRampToValueAtTime(1e-4, at + 0.035); o.connect(g).connect(ctx.destination); o.start(at); o.stop(at + 0.05); }
    let startAt = 0; rec.ondataavailable = (e) => chunks.push(e.data); rec.onstart = () => { startAt = ctx.currentTime; };
    setTimeout(() => rec.start(), Math.max(0, (t0 - 0.12 - ctx.currentTime) * 1000));
    const show = setInterval(() => { const b = (ctx.currentTime - t0) / spb; toast(b < 0 ? `Get ready: ${Math.ceil(-b)}` : `${kit ? 'Beatbox' : 'Hum'} now: bar ${Math.min(bars, Math.floor(b / app.song.beats) + 1)} of ${bars}`, 1500); }, 90);
    await new Promise((r) => setTimeout(r, (t0 - ctx.currentTime + beats * spb + 0.35) * 1000)); clearInterval(show);
    await new Promise((r) => { rec.onstop = r; rec.stop(); }); mic.getTracks().forEach((x) => x.stop()); src.disconnect(); app.recording = false;
    try {
      const a = await ctx.decodeAudioData(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer()), skip = Math.max(0, Math.round((t0 - startAt) * a.sampleRate)), pcm = a.getChannelData(0).slice(skip), at = `tracks.${tid}.patterns.${pid}`;
      if (kit) { const hits = beatboxed(pcm, a.sampleRate, { bpm, beats, pads: Object.keys(kit) }); if (!Object.keys(hits).length) throw new Error('nothing heard'); app.edit([{ set: at, to: { bars, hits } }], 'Beatboxed'); } else { const bass = /bass|low|sub/i.test(t.name), notes = hummed(pcm, a.sampleRate, { bpm, key: app.song.key, beats, range: bass ? [30, 48] : [52, 82] }); if (!notes.length) throw new Error('nothing heard'); app.edit([{ set: at, to: { bars, notes: formatNotes(notes, useFlats(app.song.key)) } }], 'Hummed'); }
      toast('Got it. Undo brings the old part back.'); app.seek(timeline(app.song).sections.find((s) => s.sec.play[tid]?.split(' ').includes(pid))?.start ?? 0); app.play();
    } catch { toast('No clear sound was heard. Try again, closer to the microphone.', 5000); }
  },

  // ── ears ──
  hearSoon() { clearTimeout(app.earTimer); app.stale = true; if ((navigator.hardwareConcurrency || 2) < 4) return; app.earTimer = setTimeout(() => { if (!app.busy && !document.hidden) app.hear('all'); }, 5000); },
  async hear(part, loud) {
    if (app.hearing && !loud) return app.report?.text;
    const song = app.song, s = part !== 'all' && timeline(song).sections.find((x) => x.id === part), range = s ? { from: s.start, to: s.end } : {};
    app.hearing = true; if (loud && !app.sel.track) drawDetail(app);
    try { const r = await app.audio.listen(song, range); r.full = !s; app.stale = song !== app.song; if (r.full || loud) { app.report = r; drawShape(app); } return r.text; } catch (e) { if (loud) toast(`Could not listen: ${e.message}`); return null; } finally { app.hearing = false; if (!app.sel.track && !document.activeElement?.closest('#detail .knob')) drawDetail(app); app.frame(true); }
  },

  // ── Claude ──
  async ask(text) {
    text = text.trim(); if (!text || app.busy) return;
    const start = app.song, ctl = new AbortController(), turn = { ask: text, say: '', status: 'Thinking', live: true }; app.talk.push(turn); app.busy = ctl; app.drawReply(); app.drawTries(false);
    try {
      const out = await askClaude({ home: app.home, song: start, text, sel: app.sel.auto ? {} : app.sel, beat: app.audio.state.beat, history: app.talk.slice(0, -1).filter((t) => t.say), report: app.report?.text, samples: Object.keys(app.audio.samples), signal: ctl.signal,
        onStatus: (s) => { turn.status = s; app.drawReply(); }, onSay: (s) => { turn.say = s; app.drawReply(); },
        onSong: (s) => { clearTimeout(app.paint); const go = () => { app.song = s; app.audio.setSong(s); app.fixSelection(); app.drawTop(); drawScore(app); drawDetail(app); turn.changes = describeChanges(start, s); app.drawReply(); }; app.paint = setTimeout(go, 60); },
        listen: (song, part) => app.audio.listen(song, (() => { const s = part !== 'all' && timeline(song).sections.find((x) => x.id === part); return s ? { from: s.start, to: s.end } : {}; })()).then((r) => { if (part === 'all') { r.full = true; app.report = r; } return r.text; }) });
      clearTimeout(app.paint); turn.say = out.say; app.song = start;
      if (out.edited) { app.commit(out.song, text.length > 44 ? text.slice(0, 42) + '…' : text); turn.before = start; turn.after = JSON.stringify(app.song); turn.changes = describeChanges(start, app.song); if (!app.song.tracks.some((t) => t.id === app.sel.track) && !app.sel.section) app.select({}); }
    } catch (e) {
      clearTimeout(app.paint);
      const kept = app.song; app.song = start; if (kept !== start) { app.commit(kept, text); turn.before = start; turn.after = JSON.stringify(app.song); }
      const code = e?.code || e?.name; turn.say = turn.say || ''; turn.problem = code === 'cancelled' || code === 'AbortError' ? 'Stopped.' : code === 'not_granted' ? 'Claude is not allowed in this view yet. Reload and choose Allow to work together.' : code === 'rate_limited' ? 'You have reached a usage limit. Try again in a while.' : code === 'unavailable' ? app.noAsk() : code === 'refused' ? 'Claude declined that one. Try describing it differently.' : `Something went wrong: ${e?.message || code || 'unknown'}. Try again.`;
    }
    turn.live = false; app.busy = null; app.drawReply(); app.drawSend();
  },
  noAsk() { return app.home.kind === 'local' ? 'No AI is set up on this computer. Set ANTHROPIC_API_KEY or install Claude Code, then restart. Claude Code can also edit the song file directly and you will see it change here.' : app.home.kind === 'artifact' ? 'Claude cannot be reached from this view. Open the page in Claude while signed in, or ask Claude in the chat to change the song.' : 'This copy runs without AI. Open it in Claude, or run it on your computer with npm start.'; },
  compare() { const t = app.talk.at(-1); if (!t?.before) return; app.comparing = !app.comparing; app.audio.setSong(app.comparing ? t.before : app.song); app.drawReply(); },
  drawReply() {
    const t = app.talk.at(-1), box = $('#reply'); app.drawSend(); if (!t || t.hidden) { box.hidden = true; return; }
    box.hidden = false;
    box.replaceChildren(h('p', {}, t.say || (t.live ? '' : t.problem) || h('span.status', {}, t.status)), h('div.acts', {}, t.live && t.say ? h('span.status', {}, t.status) : null, !t.live && t.before && !t.undone ? h('button', { 'aria-pressed': String(!!app.comparing), onclick: app.compare, title: 'Switch between before and after while it plays' }, app.comparing ? 'Playing before' : 'Hear before') : null, !t.live && t.before && !t.undone && app.past.at(-1)?.song === t.before ? h('button', { onclick: app.undo }, 'Undo') : null, app.talk.length > 1 && !t.live ? h('button', { onclick: (e) => pop(e.currentTarget, () => app.talk.map((x) => [h('h4', {}, x.ask), h('p', { style: { color: 'var(--ink)' } }, x.say || x.problem || '')]).flat(), { width: 420 }) }, 'Earlier') : null, !t.live ? h('button', { 'aria-label': 'Close', onclick: () => { t.hidden = true; app.drawReply(); } }, 'Close') : null),
      t.changes?.length ? h('ul', {}, t.changes.slice(0, 9).map((c) => h('li', {}, h('b', {}, c.what), ' ', c.text)), t.changes.length > 9 ? h('li', {}, `and ${t.changes.length - 9} more`) : null) : '', t.say && t.problem ? h('p', { style: { color: 'var(--soft)' } }, t.problem) : '');
  },
  drawSend() { const b = $('#send'); b.textContent = app.busy ? 'Stop' : 'Send'; b.disabled = !app.busy && !$('#askbox').value.trim(); },
  drawTries(on) {
    $('.tries')?.remove(); if (!on || app.talk.length) return;
    const t = !app.sel.auto && app.song.tracks.find((x) => x.id === app.sel.track), list = !app.song.tracks.length ? ['A warm lo-fi beat with dusty drums and a sleepy piano', 'Dark techno, 132 bpm, hypnotic', 'An 80s film theme with big drums', 'Something nobody has heard before'] : t ? [`Make the ${t.name.toLowerCase()} dirtier`, `Write a better part for the ${t.name.toLowerCase()}`, 'Give this more movement'] : ['Add a short break before the biggest section', 'Make it darker and slower', 'What would make this better?', 'Turn this into drum and bass'];
    $('#ask').prepend(h('div.tries', {}, list.map((x) => h('button', { type: 'button', onpointerdown: (e) => e.preventDefault(), onclick: () => { $('#askbox').value = x; app.drawTries(false); app.drawSend(); $('#askbox').focus(); } }, x))));
  },

  // ── top bar ──
  drawTop() { const { song } = app; $('#title').textContent = song.title; const sp = song.speed || 1; $('#bpm').textContent = `${+(song.bpm * sp).toFixed(1)} bpm${sp < 1 ? ', slowed' : sp > 1 ? ', sped up' : ''}`; $('#key').textContent = song.key; $('#undo').disabled = !app.past.length; $('#redo').disabled = !app.future.length; $('#undo').title = app.past.length ? `Undo: ${app.past.at(-1).label}` : ''; if (app.looping) { const s = timeline(song).sections.find((x) => x.id === app.looping); s ? app.audio.loop([s.start, s.end]) : app.loop(null); } },

  async open(id) {
    app.stop(); app.unwatch?.(); let raw; try { raw = await app.home.load(id); } catch { toast('That song could not be opened'); return; }
    app.id = id; app.past = []; app.future = []; app.talk = []; app.report = null; app.looping = null; app.audio.loop(null); $('#loop').setAttribute('aria-pressed', 'false'); $('#reply').hidden = true;
    app.sel = { track: null, section: null, pattern: null, pad: null, master: false, auto: true };
    if (app.home.samples) try { const list = await app.home.samples(id); for (const n of list) app.audio.addSamples({ [n]: parseWav(await (await fetch(`/api/samples/${id}/${encodeURIComponent(n)}`)).arrayBuffer()) }); } catch { /* none */ }
    const { song } = normalise(raw); app.sel.track = song.tracks[0]?.id || null; app.sel.section = song.sections[Math.min(1, song.sections.length - 1)]?.id; if (!song.tracks.length) app.sel.section = null;
    app.audio.seek(0); app.show(song); try { localStorage.setItem('music-flow:last', id); } catch { /* blocked */ }
    app.unwatch = app.home.watch(id, (s) => { // someone else changed it: Claude in a chat, Claude Code, or another window
      const next = normalise(s).song; if (JSON.stringify(next) === JSON.stringify(app.song) || app.busy) return;
      const ch = describeChanges(app.song, next); if (!ch.length) return; const before = app.song;
      app.past.push({ song: before, label: 'Outside change' }); app.future = []; app.show(next); app.talk.push({ ask: 'Changed from outside', say: 'The song was changed from outside this window.', changes: ch, before, after: JSON.stringify(app.song) }); app.drawReply();
    });
  },
  async create() { const id = 'song-' + Date.now().toString(36); const { song } = normalise({ title: 'New song', bpm: 120, key: 'A minor', tracks: [], sections: [{ id: 'part-1', name: 'Part 1', bars: 8, play: {} }], master: { vol: 3, fx: [{ type: 'comp', threshold: -14, ratio: 1.8, attack: 30, release: 180, makeup: 1 }] } }); await app.home.save(id, song); await app.open(id); app.drawTries(true); $('#askbox').focus(); },
});

// ───────────────────────────── wiring ─────────────────────────────
$('#play').onclick = app.toggle; $('#rewind').onclick = () => { app.seek(app.looping ? timeline(app.song).sections.find((s) => s.id === app.looping).start : 0); };
$('#loop').onclick = () => app.loop(app.looping ? null : app.sel.section || timeline(app.song).sections.find((s) => app.audio.state.beat < s.end)?.id);
$('#undo').onclick = () => app.undo(); $('#redo').onclick = () => app.redo();
$('#point').onclick = () => app.select({ track: null, section: null });
app.audio.onState = (s) => { if (app.playing && !s.playing && performance.now() - app.playedAt > 250) app.setPlaying(false); /* reports sent before play may still arrive */ if (!app.playing) app.frame(true); };

$('#songs').onclick = async (e) => {
  const at = e.currentTarget, list = await app.home.list(), mine = list.filter((s) => !s.demo), demos = list.filter((s) => s.demo), go = (s) => item(s.title, () => { closePop(); app.open(s.id); }, '', s.id === app.id);
  pop(at, () => [item('New song', () => { closePop(); app.create(); }), field('Rename', h('input', { value: app.song.title, onchange: (ev) => app.edit([{ set: 'title', to: ev.target.value }], 'Renamed') })), item('Save a copy', async () => { closePop(); const id = 'song-' + Date.now().toString(36); await app.home.save(id, { ...app.song, title: app.song.title + ' copy' }); app.open(id); }), mine.length > 0 && [h('h4', {}, 'Your songs'), mine.map(go)], demos.length > 0 && [h('h4', {}, 'Examples'), demos.map(go)], mine.some((s) => s.id === app.id) && [h('hr'), item('Delete this song', async (ev) => { const b = ev.currentTarget; if (b.dataset.sure) { closePop(); clearTimeout(app.saving); await app.home.remove(app.id); const l = await app.home.list(); app.open(l[0].id); } else { b.dataset.sure = 1; b.firstChild.textContent = 'Click again to delete for good'; } })]].flat(4).filter(Boolean), { width: 290 });
};
$('#bpm').onclick = (e) => pop(e.currentTarget, () => [field('Tempo', h('input', { type: 'number', min: 30, max: 300, value: app.song.bpm, autofocus: true, oninput: (ev) => +ev.target.value >= 30 && app.live([{ set: 'bpm', to: +ev.target.value }]), onchange: (ev) => app.edit([{ set: 'bpm', to: clamp(+ev.target.value || 120, 30, 300) }], 'Tempo') })), field('Swing', h('input', { type: 'range', min: 0, max: 1, step: 0.02, value: app.song.swing, oninput: (ev) => app.live([{ set: 'swing', to: +ev.target.value }]), onchange: (ev) => app.edit([{ set: 'swing', to: +ev.target.value }], 'Swing') })), h('h4', {}, 'Tape speed, bends pitch and tempo together'), ...[['Normal', 1], ['Slowed', 0.84], ['Super slowed', 0.74], ['Sped up', 1.2]].map(([l, v]) => item(l, () => { closePop(); app.edit([v === 1 ? { del: 'speed' } : { set: 'speed', to: v }], l); }, `${Math.round(v * 100)}%`, (app.song.speed || 1) === v)), h('hr'), field('Beats per bar', h('input', { type: 'number', min: 1, max: 16, value: app.song.beats, onchange: (ev) => app.edit([{ set: 'beats', to: +ev.target.value }], 'Beats per bar') }))], { width: 280 });
$('#key').onclick = (e) => pop(e.currentTarget, () => [field('Key', h('input', { value: app.song.key, autofocus: true, onchange: (ev) => app.edit([{ set: 'key', to: ev.target.value }], 'Key') })), h('p', {}, 'Sets which notes are highlighted. Ask Claude to move the song to a new key.')], { width: 290 });
$('#export').onclick = (e) => {
  const name = app.song.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'song';
  const out = async (label, file, range, only, speed) => { closePop(); toast(`Rendering ${label}…`, 60000); try { const b = await app.audio.wav(speed ? { ...app.song, speed } : app.song, { ...range, only, bits: app.home.kind === 'artifact' ? 16 : 24 }, (p) => toast(`Rendering ${label}… ${Math.round(p * 100)}%`, 60000)); await app.home.download(file, new Blob([b], { type: 'audio/wav' })); toast('Saved'); } catch (err) { toast(`Could not save: ${err.message || err.code}`); } };
  const s = timeline(app.song).sections.find((x) => x.id === app.sel.section), t = app.song.tracks.find((x) => x.id === app.sel.track);
  pop(e.currentTarget, () => [item('Whole song', () => out('the song', `${name}.wav`), 'WAV'), s && item(s.name, () => out(s.name, `${name} ${s.name}.wav`, { from: s.start, to: s.end }), 'WAV'), t && item(`${t.name} alone`, () => out(t.name, `${name} ${t.name}.wav`, {}, [t.id]), 'WAV'), h('h4', {}, 'Versions'), ...[['Slowed', 0.84], ['Super slowed', 0.74], ['Sped up', 1.2]].map(([l, v]) => item(l, () => out(l.toLowerCase(), `${name} - ${l}.wav`, {}, undefined, v), 'WAV')), h('hr'), item('Song file', async () => { closePop(); try { await app.home.download(`${name}.json`, new Blob([JSON.stringify(app.song, null, 1)], { type: 'application/json' })); } catch (err) { toast(`Could not save: ${err.message || err.code}`); } }, 'JSON'), h('hr'), item('Open a song file', () => { closePop(); const f = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => { try { const { song } = normalise(JSON.parse(await f.files[0].text())); const id = 'song-' + Date.now().toString(36); await app.home.save(id, song); app.open(id); } catch { toast('That file is not a Music Flow song'); } } }); f.click(); }, 'JSON')].filter(Boolean), { width: 260 });
};

const askbox = $('#askbox'); if (innerWidth < 560) askbox.placeholder = 'Tell Claude';
$('#askform').onsubmit = (e) => { e.preventDefault(); if (app.busy) { app.busy.abort(); return; } const v = askbox.value; if (!v.trim()) return; askbox.value = ''; app.ask(v); };
askbox.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!app.busy) $('#askform').requestSubmit(); } if (e.key === 'Escape') askbox.blur(); });
askbox.addEventListener('input', () => { app.drawSend(); app.drawTries(!askbox.value); }); askbox.addEventListener('focus', () => app.drawTries(!askbox.value)); askbox.addEventListener('blur', () => app.drawTries(false));

addEventListener('keydown', (e) => {
  if (e.target.closest?.('input,textarea,select,[contenteditable]')) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? app.redo() : app.undo(); return; }
  if (mod || e.altKey) return;
  if (e.key === ' ') { e.preventDefault(); app.toggle(); return; }
  if (e.key === '/') { e.preventDefault(); askbox.focus(); return; }
  const k = 'awsedftgyhujkolp'.indexOf(e.key.toLowerCase()), t = app.song?.tracks.find((x) => x.id === app.sel.track);
  if (k >= 0 && t && !e.repeat && !held.has(e.code)) { const n = (/bass/i.test(t.name) ? 36 : 60) + k; held.set(e.code, [t.id, n]); app.audio.on(t.id, n); }
});
const held = new Map();
addEventListener('keyup', (e) => { const x = held.get(e.code); if (x) { held.delete(e.code); app.audio.off(...x); } });
addEventListener('keydown', (e) => { if (e.key === ' ' && e.target.tagName === 'BUTTON') e.stopImmediatePropagation(); }, true);
let rs; new ResizeObserver(() => { clearTimeout(rs); rs = setTimeout(() => { if (app.song) { drawScore(app); if (!$('#detail').contains(document.activeElement) || !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) drawDetail(app); } }, 80); }).observe($('#score'));
new MutationObserver(() => app.song && drawDetail(app)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => app.song && drawDetail(app));
let wheel; $('#score').addEventListener('wheel', () => { app.scrolled = true; clearTimeout(wheel); wheel = setTimeout(() => { app.scrolled = false; }, 2500); }, { passive: true });

/** Speaking works through Claude's dictation in the app, or the browser's own elsewhere. */
function wireMic() {
  const b = $('#mic'), d = app.home.late?.dictation, SR = window.SpeechRecognition || window.webkitSpeechRecognition; let on = false, base = '';
  const type = (t, final) => { askbox.value = (base + ' ' + t).trim(); if (final) base = askbox.value; app.drawSend(); }, state = (x) => { on = x; b.classList.toggle('live', x); b.setAttribute('aria-label', x ? 'Stop speaking' : 'Speak'); if (x) { base = askbox.value; } };
  if (d) { if (b.wired) return; b.wired = true; b.hidden = false; d.onPartial(({ text }) => type(text)); d.onFinal(({ text }) => type(text, true)); d.onState(({ state: s }) => { if (s === 'idle') state(false); }); b.onclick = () => { if (on) d.stop(); else { state(true); Promise.resolve(d.start()).catch(() => state(false)); } }; } else if (SR && app.home.kind !== 'artifact') { b.hidden = false; let r; b.onclick = () => { if (on) return r.stop(); r = new SR(); r.interimResults = true; r.continuous = true; r.onresult = (e) => { let f = '', p = ''; for (const x of e.results) x.isFinal ? (f += x[0].transcript) : (p += x[0].transcript); askbox.value = `${base} ${f}${p}`.trim(); app.drawSend(); }; r.onend = r.onerror = () => state(false); state(true); r.start(); }; }
}

app.home = await findHome();
app.home.onChange?.((n) => { if (n === 'dictation') wireMic(); });
wireMic(); app.home.onSaveError = () => toast('This change could not be saved. Export the song file to keep it.', 6000);
let last = null; try { last = localStorage.getItem('music-flow:last'); } catch { /* blocked */ }
const songs = await app.home.list(), wanted = location.hash.slice(1);
await app.open([wanted, last].find((x) => x && songs.some((s) => s.id === x)) || songs.find((s) => s.id === 'harbour-lights')?.id || songs[0].id);
document.body.dataset.ready = 'true';
