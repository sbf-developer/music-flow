// WAV files in a folder named like the song ("songs/night.json" → "songs/night/") become samples.
import fs from 'node:fs';
import path from 'node:path';
import { parseWav } from '../studio/engine/wav.js';
export function loadSamples(songFile) {
  const dir = songFile.replace(/\.json$/, ''), out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) if (/\.wav$/i.test(f)) { const b = fs.readFileSync(path.join(dir, f)); try { out[f.replace(/\.wav$/i, '')] = parseWav(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); } catch (e) { console.error(`${f}: ${e.message}`); } }
  return out;
}
