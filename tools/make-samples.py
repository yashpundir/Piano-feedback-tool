"""Builds samples/piano/ from the Salamander Grand Piano. Only needed to change the samples.

Needs ffmpeg and numpy. Unpack @audio-samples/piano-mp3-velocity{4,8,13} (npm, 1.0.5) and run:
    python3 tools/make-samples.py <folder holding every .mp3> samples/piano

Two things here matter to a practice app (DOCUMENTATION.md, "Piano sound"):
- The recordings start with 5 to 15 ms of silence, a different amount each. Left in, it delays
  every note and makes even playing sound uneven, so each file is cut at its first sound.
- The three recordings of a note are matched in loudness, so that loudness depends only on
  how hard the key was struck and never jumps where one recording takes over from another.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np

RATE = 48000
LAYERS = {"soft": 4, "medium": 8, "loud": 13}  # Salamander has 16 velocity layers
NOTES = [24, 30, *range(36, 85, 3), 90, 96, 102, 108]  # closest together where scales are played
NAMES = {0: "C", 3: "D#", 6: "F#", 9: "A"}


def decode(path, *filters):
    cmd = ["ffmpeg", "-v", "error", "-i", str(path), *filters, "-f", "f32le", "-ac", "2", "-ar", str(RATE), "-"]
    return np.frombuffer(subprocess.run(cmd, capture_output=True, check=True).stdout, np.float32).reshape(-1, 2)


def onset(audio):
    level = np.abs(audio).max(axis=1)
    return max(0, int(np.argmax(level > 0.05 * level.max())) - RATE // 1000)


def loudness(path, start):
    # Roughly how loud the attack sounds: bass cut and treble lifted, as the ear does.
    heard = decode(path, "-af", "highpass=f=60,highshelf=f=1500:g=4")[start:start + int(0.15 * RATE)]
    return 10 * np.log10((heard**2).mean())


source, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
paths = {(n, k): source / f"{NAMES[n % 12]}{n // 12 - 1}v{v}.mp3" for n in NOTES for k, v in LAYERS.items()}
audio = {key: decode(p) for key, p in paths.items()}
starts = {key: onset(a) for key, a in audio.items()}
loud = {key: loudness(p, starts[key]) for key, p in paths.items()}

# Keep the piano's own gradual change from bass to treble, but not note-to-note bumps.
curve = np.polyfit(NOTES, [loud[n, "loud"] for n in NOTES], 2)
gains = {(n, k): 10 ** ((np.polyval(curve, n) - loud[n, k]) / 20) for n, k in paths}
cut = {key: a[starts[key]:] * gains[key] for key, a in audio.items()}
peak = max(np.abs(a).max() for a in cut.values())

for (n, k), a in cut.items():
    seconds = float(np.interp(n, [36, 84], [7, 3.5]))
    a = a[: int(seconds * RATE)] * (0.9 / peak)
    fade_in, fade_out = RATE // 2000, int(0.4 * len(a))
    a[:fade_in] *= np.linspace(0, 1, fade_in)[:, None]
    a[-fade_out:] *= np.linspace(1, 0, fade_out)[:, None] ** 2
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ac", "2", "-ar", str(RATE), "-i", "-",
         "-c:a", "libopus", "-b:a", "72k", "-map_metadata", "-1", str(out / f"{n}-{k}.ogg")],
        input=a.astype(np.float32).tobytes(), check=True)
print(f"{len(cut)} files; loudness gains {20 * np.log10(min(gains.values())):.1f} to {20 * np.log10(max(gains.values())):.1f} dB, overall {20 * np.log10(0.9 / peak):.1f} dB")
