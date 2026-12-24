# @auxlang/cli — headless rendering

`aux-render` runs a patch offline (the WASM engine, bit-identical to the
reference interpreter) and writes a WAV. Identical inputs give byte-identical output.

```
pnpm --filter @auxlang/cli build

# generic: render any patch
aux-render mypatch.js --seconds 12 --seed 3 -o mypatch.wav

# orpheus stem jobs (see below)
aux-render job.json out.wav --patch-dir ./patches
```

## Server mode

`aux-render --serve` stays running and renders *sections* of stem jobs on
request, on all cores and in any order, so a host can play a stem while the
rest of it renders. One JSON object per line; the protocol is in
`src/serve.ts`. A section starts from fresh voices a little early
(`preroll`) with the clock set to its place in the song, so it does not need
anything before it.

## Orpheus mode

[orpheus](https://github.com/liquidzulu) *(or any host sequencer)* can
drive auxlang as a synthesis backend: the host composes note events and
hands over a **stem job** (`format: "orpheus-aux-stem"`), this CLI
renders it through a named patch. The patch is plain auxlang with three
extra bindings in scope (and `param`, below):

| binding | what it is |
|---|---|
| `job` | the parsed job: `bpm`, `duration_seconds`, `is_drums`, raw `notes`, ... |
| `notes` | the note list as a pattern: polyphonic lanes, micro-timing preserved exactly (rational `timecat`, not mini-notation), velocities as a `vel` record field |
| `notesWhere(fn)` | a sub-pattern of the notes passing `fn` — e.g. split GM drum keys: `notesWhere(n => n.pitch === 36)` for the kick lane |

A melodic stem patch:

```js
tempo(job.bpm)
const s = seq(notes)
s.saw()
  .lpf(90, 0.25)
  .mul(s.gate.adsr(0.004, 0.08, 0.6, 0.15))
  .mul(s.vel)
  .gain(0.5)
  .out()
```

A patch can offer knobs to the host: `param(name, default, min, max)` is the
job's `params[name]`, or the default. `--serve` answers `{"describe": "<patch>"}`
with the knobs a patch declares and the percussion keys it responds to.

A knob can also move while the stem plays: the job's `curves[name]` is then a list
of `[sample, value]` points with straight lines between them. The patch needs no
change and may do any arithmetic with the number (`src/moving-params.ts`). Only a
knob that changes how the patch is built, such as a number of voices, cannot; the
description says so with `"moves": false`.

```js
const cutoff = param("cutoff", 90, 40, 120)
```

`rings(seconds)` says how long a patch may go on sounding by itself, for an echo
with a lot of feedback. Sections then start that much earlier.

A drum stem patch (job pitches are GM percussion keys):

```js
tempo(job.bpm)
const kicks = seq(notesWhere(n => n.pitch === 36))
kick().mul(kicks.trig.ar(0.001, 0.2)).gain(0.8).out()
const hats = seq(notesWhere(n => [42, 46].includes(n.pitch)))
hihat().mul(hats.trig.ar(0.001, 0.05)).mul(hats.vel).gain(0.4).out()
```

Timing: job note `start`/`dur` are in beats at `job.bpm`; one pattern
cycle is one 4/4 bar, and the encoder lays the whole piece out across
`ceil(beats/4)` cycles — swing and humanization arrive pre-baked in the
floats and are preserved exactly.

Determinism: the render seed is a hash of the job bytes (a patch's own
`seed(n)` wins, but then every job renders the same take). Keep patches
headless — a `knob`/`slider` holds its default value offline.

The job schema and the host-side half of the contract live in orpheus's
`docs/AUX.md`.
