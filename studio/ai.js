// Turning what the person says into edits, live. Claude answers with one JSON object per line;
// each one is applied the moment it is complete, so the song changes while it is being written.
import { applyEdit, normalise, clone, timeline } from './engine/song.js';
import { reference, CRAFT, REPLY_DOC } from './engine/guide.js';

/** Pulls complete {...} objects out of streaming text, whatever surrounds them. */
export function objectStream() {
  let at = 0, start = -1, depth = 0, str = false, esc = false;
  return (text) => {
    const out = [];
    for (; at < text.length; at++) {
      const c = text[at];
      if (start < 0) { if (c === '{') { start = at; depth = 1; str = false; } continue; }
      if (esc) { esc = false; continue; }
      if (str) { if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
      if (c === '"') str = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { const raw = text.slice(start, at + 1); start = -1; try { out.push(JSON.parse(raw)); } catch { try { out.push(JSON.parse(raw.replace(/\n/g, '\\n').replace(/\\n(\s*)(["}{\]])/g, '$1$2'))); } catch { out.push({ broken: raw.slice(0, 200) }); } } }
    }
    return out;
  };
}

/** The song as Claude reads it: drum rows get a | after every bar so steps can be counted. */
export function readable(song) {
  return JSON.stringify(song, (k, v) => (k === 'patterns' && v ? Object.fromEntries(Object.entries(v).map(([id, p]) => [id, p?.hits ? { ...p, hits: Object.fromEntries(Object.entries(p.hits).map(([d, h]) => { const c = h.replace(/[\s|]/g, ''), n = c.length / p.bars; return [d, n > 1 && Number.isInteger(n) ? c.match(new RegExp(`.{${n}}`, 'g')).join('|') : c]; })) } : p])) : v));
}

/** What the person is pointing at, in words Claude can use. */
export function pointing(song, sel, beat) {
  const tl = timeline(song), out = [], t = song.tracks.find((x) => x.id === sel.track), s = tl.sections.find((x) => x.id === sel.section);
  if (sel.master) out.push('the master channel');
  if (t) out.push(`track "${t.name}" (tracks.${t.id})${sel.pattern && t.patterns[sel.pattern] ? `, pattern ${sel.pattern}` : ''}${sel.pad ? `, the ${sel.pad} drum` : ''}`);
  if (s) out.push(`section "${s.name}" (sections.${s.id}, bars ${s.start / song.beats + 1}–${s.end / song.beats})`);
  const here = tl.sections.find((x) => beat >= x.start && beat < x.end) || tl.sections[0];
  return `Pointing at: ${out.join(' in ') || 'nothing in particular'}. Playhead: bar ${Math.floor(beat / song.beats) + 1}, in ${here?.name}.`;
}

export async function askClaude({ home, song, text, sel, beat, history, report, samples = [], signal, onStatus, onSay, onSong, listen }) {
  const rules = `${CRAFT}\n\n${REPLY_DOC}\n\n${reference()}`;
  let draft = clone(song), view = song, say = '', heard = report || null;
  const said = [];
  let message = `The song now:\n${readable(song)}\n\n${pointing(song, sel, beat)}\nImported samples: ${samples.join(', ') || 'none, so do not use sample()'}.\n${heard ? `\nHow it sounded last time you listened (may be slightly out of date):\n${heard}\n` : ''}${history.length ? `\nEarlier in this session:\n${history.slice(-8).map((h) => `Person: ${h.ask}\nYou: ${h.say}${h.undone ? ' (the person undid this)' : ''}`).join('\n')}\n` : ''}\nThe person says: ${text}`;
  const turns = [{ role: 'user', content: rules }];
  let edited = 0;
  for (let round = 0; round < 3; round++) {
    turns.push({ role: 'user', content: message });
    const feed = objectStream(), errors = [];
    let want = null, n = 0;
    onStatus(round ? 'Refining' : 'Thinking');
    const take = (full) => {
      let touched = false;
      for (const o of feed(full)) {
        if (o.broken) { errors.push(`This line was not valid JSON: ${o.broken}`); continue; }
        if (typeof o.say === 'string') { say = round ? (o.say || say) : o.say; onSay(say); continue; }
        if (o.listen) { want = o.listen; continue; }
        try { const before = clone(draft); try { applyEdit(draft, o); } catch (e) { draft = before; throw e; } touched = true; n++; onStatus(statusFor(o, view)); } catch (e) { errors.push(`${JSON.stringify(o).slice(0, 160)}: ${e.message}`); }
      }
      if (touched) { view = normalise(draft).song; onSong(view); }
    };
    const full = await home.ask(turns, { onText: take, signal });
    take(full);
    edited += n;
    if (!say && !n) { say = full.replace(/[{}[\]"]/g, ' ').trim().slice(0, 600) || 'Nothing came back. Try saying it another way.'; onSay(say); }
    const res = normalise(draft); view = res.song; draft = clone(view);
    if (n) onSong(view);
    errors.push(...res.problems);
    turns.push({ role: 'assistant', content: full || '{"say":""}' });
    said.push(say);
    if (signal?.aborted || round === 2 || (!errors.length && !want)) break;
    const parts = [];
    if (errors.length) parts.push(`Some of that could not be used:\n${errors.slice(0, 8).join('\n')}\nSend corrected edits for those parts only.`);
    if (want && listen && round < 2) { onStatus('Listening'); try { heard = await listen(view, want); parts.push(`This is how it sounds now:\n${heard}\nIf something is clearly wrong or could be better, send edits. Otherwise reply with only a say line. Do not mention numbers unless they matter to the person.`); } catch { /* carry on without ears */ } }
    if (!parts.length) break;
    message = parts.join('\n\n');
  }
  return { song: view, say, edited, report: heard };
}

function statusFor(o, song) {
  const p = String(o.set ?? o.merge ?? o.del ?? o.order ?? '').split('.');
  if (p[0] === 'tracks' && p[1]) { const name = o.to?.name || song.tracks.find((t) => t.id === p[1])?.name || p[1]; return `Working on ${name}`; }
  if (p[0] === 'sections') { const name = o.to?.name || song.sections.find((t) => t.id === p[1])?.name; return name ? `Arranging ${name}` : 'Arranging'; }
  return p[0] === 'master' || p[0] === 'buses' ? 'Mixing' : 'Writing';
}
