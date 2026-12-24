# concord-stems

Takes a finished song apart for the Studio: **vocals, drums, bass and the rest
of the music** as separate files, then everything a producer would work out by
ear: tempo, where the bars fall, key, sections, chords, the drum pattern, the
bass line, the melody and the loops worth lifting. It runs on the backend's own
CPU next to the audio the Studio already stores, so a song never leaves Concord.

`server/lib/studio-stems.js` runs one song at a time. The Studio calls it
through `studio.stems-available`, `studio.stems-split`, `studio.stems-status`
and `studio.breakdown-get`. The stems land as new audio files in the same
project folder, with `<song>.breakdown.json` beside them.

| Program | What it does |
|---|---|
| `separate.mjs` | Splits with Demucs on `onnxruntime-node`. The default. |
| `separate.py` | Splits with Spleeter, where someone installed it. Used when Demucs isn't ready or can't finish a song. |
| `describe.mjs` | Reads the four stems and prints the breakdown. |

## Setting up

Nothing to install. The first time a song is split, or the Studio asks whether
splitting is possible, the server fetches the Demucs model in the background
(166 MB, from one pinned revision, kept only if its SHA-256 matches). Until it
arrives, Spleeter is used if present; otherwise the split is refused with
`reason: "no_separator"` and the Studio says so.

Demucs needs `onnxruntime-node`, which comes with an optional server
dependency. A server without it stays on Spleeter and fetches nothing.

| Variable | Default | What |
|---|---|---|
| `CONCORD_STEMS_ONNX` | `$CONCORD_MODELS_DIR/htdemucs.onnx` | the Demucs model file |
| `CONCORD_MODELS_DIR` | `~/.concord/models` | where fetched models are kept |
| `CONCORD_STEMS_FETCH` | on | `0` never fetches the model |
| `CONCORD_STEMS_PYTHON` | `/opt/concord-stems/bin/python`, then `~/.concord/venvs/stems/bin/python` | Python with spleeter |
| `CONCORD_STEMS_MODEL` | `spleeter:4stems-16kHz` | Spleeter model |
| `CONCORD_STEMS_MODELS` | `<venv>/pretrained_models` | Spleeter's weights |

To add Spleeter as the fallback: `engines/concord-stems/install.sh [dir]`
(Python 3.8 to 3.11, about 2.5 GB). Restart the backend afterwards.

## Models and licences

| Model | Code | Weights | Notes |
|---|---|---|---|
| Demucs v4 `htdemucs` (Meta), as an ONNX file | MIT | Published with the MIT-licensed project and labelled MIT by the ONNX export. The project's README adds that some of its training data was usable for research only, and nobody has settled what that means for the weights. | Default, for quality. To stay clear of the question, set `CONCORD_STEMS_FETCH=0` and use Spleeter. |
| Spleeter `4stems-16kHz` (Deezer) | MIT | MIT | Fallback |
| Basic Pitch 0.4 (Spotify), `models/basic-pitch.onnx` | Apache-2.0 | Apache-2.0 | Turns stems into notes. Its licence and notice are beside it. |

## Measured (2026-12-24, 4 CPU cores, a 2:18 rap song at 44.1 kHz stereo)

| | Demucs | Spleeter |
|---|---|---|
| Time | 63 s | 22 s |
| The four stems add back to the song | -145 dB error | -59 dB |
| Level left in "vocals" where nobody is singing | -55 dB | -20 dB |

Reading the stems takes another 10 s.

The reader was checked against six songs built in the Studio, where every note
is known, after a round trip through Demucs: the first bar was right in all six
and the tempo in five; a half-time trap beat written at 142 reads as 71, which the
Studio can count double. On the four with a drum kit it found 238 of 238 kicks (1 extra) and
123 of 136 snares (10 extra). Fast hat rolls and very quiet ghost notes are
often missed. Bars are always counted in four.

`server/tests/studio-anatomy.test.js` keeps this honest on songs it builds
itself.

## Output

`separate.mjs <in.wav> <out_dir> --model <file.onnx> [--threads N]` and
`separate.py <in.wav> <out_dir> [--model NAME]` read any PCM or float WAV and
write `<stem>.wav` (32-bit float) with the input's rate, channel count and
length. `describe.mjs <stem.wav...>` reads files named after their stems.

Each prints `{"progress": 0.4}` lines while it works, where it can, and ends with
one JSON line: `{"ok": true, ...}` or `{"ok": false, "reason": ..., "detail": ...}`.
