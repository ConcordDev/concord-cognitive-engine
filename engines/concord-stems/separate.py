#!/usr/bin/env python3
"""Split one song into vocals, drums, bass and other with Spleeter.

Concord's studio calls this per job (server/lib/studio-stems.js):

    python separate.py <input.wav> <out_dir> [--model spleeter:4stems-16kHz]

The input is the WAV the studio already stored for the clip (any PCM or float
WAV, mono or stereo, any sample rate). Spleeter's models run at 44.1 kHz
stereo, so the audio is resampled in and back out again: every stem comes back
at the input's own sample rate, channel count and exact length, so the stems
line up sample for sample with the clip they came from.

Output: <out_dir>/<stem>.wav as 32-bit float, and one JSON line on stdout:
    {"ok": true, "model": ..., "stems": {"vocals": "<path>", ...}, "seconds": ...}
Failures are one JSON line too: {"ok": false, "reason": ..., "detail": ...}.

No ffmpeg is needed: WAV is read and written here with numpy.
"""
import json
import os
import struct
import sys
import time

MODEL_STEMS = {
    "spleeter:2stems": ["vocals", "accompaniment"],
    "spleeter:4stems": ["vocals", "drums", "bass", "other"],
    "spleeter:4stems-16kHz": ["vocals", "drums", "bass", "other"],
    "spleeter:5stems": ["vocals", "drums", "bass", "piano", "other"],
    "spleeter:5stems-16kHz": ["vocals", "drums", "bass", "piano", "other"],
}
DEFAULT_MODEL = "spleeter:4stems-16kHz"
MODEL_RATE = 44100


def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def read_wav(path):
    import numpy as np

    with open(path, "rb") as f:
        data = f.read()
    if len(data) < 12 or data[0:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError("not a WAV file")
    pos = 12
    fmt = None
    pcm = None
    while pos + 8 <= len(data):
        cid = data[pos:pos + 4]
        size = struct.unpack("<I", data[pos + 4:pos + 8])[0]
        body = data[pos + 8:pos + 8 + size]
        if cid == b"fmt ":
            tag, channels, rate, _br, _align, bits = struct.unpack("<HHIIHH", body[:16])
            if tag == 0xFFFE and len(body) >= 26:  # WAVE_FORMAT_EXTENSIBLE
                tag = struct.unpack("<H", body[24:26])[0]
            fmt = (tag, channels, rate, bits)
        elif cid == b"data":
            pcm = body
        pos += 8 + size + (size & 1)
    if fmt is None or pcm is None:
        raise ValueError("WAV has no fmt or data chunk")
    tag, channels, rate, bits = fmt
    if channels < 1:
        raise ValueError("WAV has no channels")
    if tag == 3 and bits == 32:
        x = np.frombuffer(pcm, dtype="<f4").astype(np.float32)
    elif tag == 3 and bits == 64:
        x = np.frombuffer(pcm, dtype="<f8").astype(np.float32)
    elif tag == 1 and bits == 16:
        x = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
    elif tag == 1 and bits == 32:
        x = np.frombuffer(pcm, dtype="<i4").astype(np.float32) / 2147483648.0
    elif tag == 1 and bits == 24:
        b = np.frombuffer(pcm[: len(pcm) // 3 * 3], dtype=np.uint8).reshape(-1, 3)
        v = (b[:, 0].astype(np.int32) | (b[:, 1].astype(np.int32) << 8) | (b[:, 2].astype(np.int32) << 16))
        v = np.where(v & 0x800000, v - 0x1000000, v)
        x = v.astype(np.float32) / 8388608.0
    elif tag == 1 and bits == 8:
        x = (np.frombuffer(pcm, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"unsupported WAV format tag={tag} bits={bits}")
    frames = len(x) // channels
    return x[: frames * channels].reshape(frames, channels), rate


def write_wav(path, x, rate):
    import numpy as np

    x = np.ascontiguousarray(x, dtype="<f4")
    frames, channels = x.shape
    payload = x.tobytes()
    header = b"RIFF" + struct.pack("<I", 36 + len(payload)) + b"WAVE"
    header += b"fmt " + struct.pack("<IHHIIHH", 16, 3, channels, rate, rate * channels * 4, channels * 4, 32)
    header += b"data" + struct.pack("<I", len(payload))
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(header)
        f.write(payload)
    os.replace(tmp, path)


def resample(x, src, dst):
    if src == dst:
        return x
    from math import gcd
    from scipy.signal import resample_poly

    g = gcd(src, dst)
    return resample_poly(x, dst // g, src // g, axis=0).astype("float32")


def fit_length(x, frames):
    import numpy as np

    if len(x) >= frames:
        return x[:frames]
    pad = np.zeros((frames - len(x), x.shape[1]), dtype=x.dtype)
    return np.concatenate([x, pad], axis=0)


def main(argv):
    import argparse

    ap = argparse.ArgumentParser(description="Split a WAV into stems with Spleeter.")
    ap.add_argument("input")
    ap.add_argument("out_dir")
    ap.add_argument("--model", default=DEFAULT_MODEL)
    try:
        ns = ap.parse_args(argv)
    except SystemExit:
        emit({"ok": False, "reason": "usage", "detail": "separate.py <input.wav> <out_dir> [--model NAME]"})
        return 2
    src, out_dir, model = ns.input, ns.out_dir, ns.model
    if model not in MODEL_STEMS:
        emit({"ok": False, "reason": "unknown_model", "detail": model})
        return 2
    t0 = time.time()
    try:
        import numpy as np
        audio, rate = read_wav(src)
    except Exception as e:  # noqa: BLE001
        emit({"ok": False, "reason": "bad_input", "detail": str(e)})
        return 1
    frames, channels = audio.shape
    if frames == 0:
        emit({"ok": False, "reason": "bad_input", "detail": "WAV is empty"})
        return 1
    try:
        os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
        from spleeter.separator import Separator
    except Exception as e:  # noqa: BLE001
        emit({"ok": False, "reason": "spleeter_missing", "detail": str(e)})
        return 1
    stereo = audio if channels == 2 else (np.repeat(audio[:, :1], 2, axis=1) if channels == 1 else audio[:, :2])
    stereo = resample(stereo, rate, MODEL_RATE)
    try:
        separator = Separator(model, multiprocess=False)
        result = separator.separate(stereo)
    except Exception as e:  # noqa: BLE001
        emit({"ok": False, "reason": "separation_error", "detail": str(e)[:500]})
        return 1
    os.makedirs(out_dir, exist_ok=True)
    paths = {}
    for name in MODEL_STEMS[model]:
        stem = np.asarray(result[name], dtype=np.float32)
        stem = fit_length(resample(stem, MODEL_RATE, rate), frames)
        if channels == 1:
            stem = stem.mean(axis=1, keepdims=True)
        out = os.path.join(out_dir, f"{name}.wav")
        write_wav(out, stem, rate)
        paths[name] = out
    emit({"ok": True, "model": model, "stems": paths, "sampleRate": rate, "channels": 1 if channels == 1 else 2,
          "frames": frames, "seconds": round(time.time() - t0, 2)})
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
