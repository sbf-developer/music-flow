# Working in Music Flow

A music studio where songs are JSON documents. Two kinds of work happen here.

## Making music
- Songs live in `songs/<id>.json`; examples are in `studio/demos/` (copy one, do not edit it in place). If the studio is open (`npm start`), saved changes show and sound at once.
- Read `node cli/flow.js docs` once before writing: song format, edit commands, sounds, effects, patch language.
- Change songs with `node cli/flow.js edit songs/x.json < edits.jsonl` or `set`, which check the result and say what is wrong. Editing the file by hand is fine too; run `check` afterwards.
- After any real change run `node cli/flow.js listen songs/x.json [section]` and act on it. Use `look` for a picture you can view.
- Write original music. Style traits of an artist are fine, their melodies, riffs and lyrics are not.

## Changing the program
- Plain ES modules, no dependencies, no build step. Keep it that way.
- `studio/engine/` must stay free of browser and Node APIs: it runs in the audio thread, a worker and Node. No allocation in per-block code.
- Effects (`fx.js`), patch functions (`lang.js`) and sounds (`sounds.js`) are tables. Add an entry and the knobs, checks and Claude's reference follow.
- Never use eval or new Function. Songs are shared, so patches are parsed data.
- The person's interface stays minimal: colour belongs to the tracks, everything else is quiet. Plain words, sentence case.
- Run `npm test` before committing.
- Commit and push as the repository owner (their name and GitHub noreply address), never as Claude.
