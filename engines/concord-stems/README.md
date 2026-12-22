# concord-stems

Splits a finished song into **vocals, drums, bass and other** for the studio
lens, so someone can bring in a mixed track and work on its parts. It runs on
the backend's own CPU, next to the audio the studio already stores, so a song
never leaves Concord to be split.

`server/lib/studio-stems.js` queues the jobs (one at a time) and calls
`separate.py` once per job. The studio calls it through the lens actions
`studio.stems-available`, `studio.stems-split` and `studio.stems-status`; the
stems come back as new audio files in the same project folder, served by the
existing `GET /api/studio/audio/:projectId/:assetId`.

## Install

```bash
engines/concord-stems/install.sh                 # → ~/.concord/venvs/stems (found automatically)
engines/concord-stems/install.sh /opt/concord-stems   # also found automatically
engines/concord-stems/install.sh /elsewhere      # then set CONCORD_STEMS_PYTHON=/elsewhere/bin/python
```

Needs Python 3.8 to 3.11 (TensorFlow 2.12, which Spleeter pins, has no wheels
for 3.12+). About 2.5 GB on disk including the weights; no GPU, no ffmpeg.
Restart the backend afterwards. Until it's installed, a split is refused with
`reason: "no_separator"` and the studio says so.

| Variable | Default | What |
|---|---|---|
| `CONCORD_STEMS_PYTHON` | `/opt/concord-stems/bin/python`, then `~/.concord/venvs/stems/bin/python` | Python with spleeter |
| `CONCORD_STEMS_MODEL` | `spleeter:4stems-16kHz` | Spleeter model |
| `CONCORD_STEMS_MODELS` | `<venv>/pretrained_models` | where the weights live |

## Model and license

| Model | Code | Weights | Why |
|---|---|---|---|
| Spleeter `4stems-16kHz` (Deezer) | MIT | MIT (trained on Deezer's own catalogue) | default: commercial use is clear, runs on CPU |
| Spleeter `4stems` | MIT | MIT | **not used:** cuts everything above 11 kHz, so the stems don't add back to the song (measured −46.7 dB vs the mix's −25.4 dB above 11 kHz) |
| Demucs `htdemucs` (Meta) | MIT | unclear: the README says the training data "contains some data that were only usable for research purpose" | not used: better separation, but the weights' license is unsettled and it wants a GPU |

## Measured (2026-12-17, 4 CPU cores, a 2:17 rap track at 48 kHz stereo)

- About 22 s per split, model load included (roughly 1 s of CPU per 6 s of song).
- The four stems add back to the original 63 dB below the mix, at the song's
  own sample rate and exact length, so they line up with the original clip.

Separation quality is Spleeter's: clean enough for remixing, practice and
re-balancing a mix, with some bleed between stems on dense passages.

## Output

`separate.py <in.wav> <out_dir> [--model NAME]` reads any PCM or float WAV,
mono or stereo, at any sample rate, resamples to 44.1 kHz for the model and
back, and writes `<stem>.wav` (32-bit float) with the input's rate, channel
count and length. It prints one JSON line: `{"ok": true, "stems": {...}}` or
`{"ok": false, "reason": ..., "detail": ...}`.
