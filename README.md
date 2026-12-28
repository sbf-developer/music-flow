# Music Flow

A music studio where the song is a document that you and Claude edit together. You say "make the bass dirtier" or "add a break before the drop", the song changes while it plays, and every knob, note and block stays yours to move.

![The studio with a song playing: tracks and sections on top, the notes and knobs of the selected part below, and the bar for talking to Claude at the bottom](docs/screenshot.png)

## Run it

Needs Node 20 or newer. There is nothing to install.

    npm start

Open http://localhost:4321. For the text bar to answer, either set `ANTHROPIC_API_KEY` or have Claude Code installed and signed in. Without either, everything except the text bar works.

    ANTHROPIC_API_KEY=... MUSIC_FLOW_MODEL=claude-opus-5-6 npm start

## Three ways Claude works on a song

1. **In the studio.** Type or speak in the bar at the bottom. Click a track, block or section first and "this" and "here" mean that. Edits land one by one as Claude writes them. Afterwards you see what changed, can switch between before and after while it plays, and can undo.
2. **From Claude Code.** Songs are JSON files in `songs/`. Edit one and the open studio follows. `CLAUDE.md` tells Claude Code how.
3. **From any Claude with tools.** `claude mcp add music-flow -- node /full/path/to/cli/mcp.js` gives it `read_song`, `edit_song`, `listen`, `look` and `render`.

## What makes it work for an AI

- **Songs are short text.** A full arrangement is 7–10 KB: `"0 C3+Eb3+G3 4 .7"` is a chord, `"x...x...x...x..."` is a kick.
- **Sounds are text too.** Every instrument is a few lines in a small patch language, so any sound can be written, not only picked. The knobs an instrument defines appear on screen.

      env = adsr(.005, .3, .4, .2)
      osc = saw(f, voices=5, detune=14) + square(f/2)*.4
      out = ladder(osc, 200 + env*3000*Bite, .3) * env

- **Plenty to choose from.** Over 100 sounds, from pianos and basses to singing voices, bowed strings, grain clouds and tape-worn murk, with a search box in the picker, and 28 effects.
- **It has ears.** `listen` renders the song and reports loudness, tonal balance, energy per bar, level of each track, which parts mask each other, and the chords. `look` draws a spectrogram.
- **One engine everywhere.** The same code makes the sound in the browser, on the command line and for the report, so Claude judges exactly what you hear.
- **Loudness is matched.** Every patch is measured once, so 0 dB is equally loud for a sub bass and a bell Claude just invented.
- **Mistakes explain themselves.** A bad edit is skipped with a sentence saying what was wrong, and Claude gets that sentence back.

## By hand

| | |
|---|---|
| Space | play and pause |
| Click a block | open its notes, sound and effects |
| Double-click a block or section | patterns, length, duplicate, loop |
| Drum grid | click to toggle, Shift for accent, right-click for soft |
| Piano roll | click to add, drag to move or stretch, double-click to remove, Alt for finer steps |
| Hum it, Beatbox it | sing a melody or rhythm and it becomes notes |
| A W S E D F … | play the selected instrument |
| / | jump to the text bar |
| Knobs | drag up and down, Shift for fine, double-click to reset |

Slowed, super slowed and sped up versions are under the tempo (to hear them live) and under Export.

To use recordings, put WAV files in `songs/<song name>/` and use `sample(f/261.6, name='file')` in a patch.

## Command line

    node cli/flow.js listen songs/mysong.json drop
    node cli/flow.js look   songs/mysong.json -o picture.png
    node cli/flow.js render songs/mysong.json -o out.wav       (--stems folder, --only drums,bass)
    node cli/flow.js set    songs/mysong.json tracks.bass.vol -4
    node cli/flow.js docs

## Where things are

    studio/            the app, plain JavaScript, no build step
      engine/          sound engine: lang (patches), fx, sounds, song (format and edits), engine, ears
      demos/           example songs
      app, ai, host    state, talking to Claude, and where it runs
    cli/               server, command line, MCP server
    tests/             npm test
