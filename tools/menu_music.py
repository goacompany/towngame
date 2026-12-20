# Original menu loop for "이 마을에서는..." — a calm, gentle lo-fi town tune, synthesized from scratch.
# Usage: python menu_music.py out.wav   (then: ffmpeg -i out.wav -b:a 128k menu.mp3)
import sys, wave
import numpy as np

SR = 44100
BPM = 84
BEAT = 60 / BPM
STEP = BEAT / 4            # 16th notes
BARS = 16
N = int(round(BARS * 16 * STEP * SR))
rng = np.random.default_rng(11)
L = np.zeros(N); R = np.zeros(N)


def add(sig, t, pan=0.0, gain=1.0):
    i = int(round(t * SR))
    if i >= N:
        return
    sig = sig[: N - i] * gain
    L[i:i + len(sig)] += sig * (1 - max(0, pan))
    R[i:i + len(sig)] += sig * (1 + min(0, pan))


def lowpass(x, cut):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1 / (1 + (f / cut) ** 4)
    return np.fft.irfft(X, len(x))


def bandpass(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    X[(f < lo) | (f > hi)] = 0
    return np.fft.irfft(X, len(x))


def hz(n):
    return 440 * 2 ** ((n - 69) / 12)


def t_of(bar, step):
    return (bar * 16 + step) * STEP


# ---------- soft instruments ----------
def kick():
    n = int(0.35 * SR); t = np.arange(n) / SR
    f = 50 + 60 * np.exp(-t * 30)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9) * 0.55


def snap():  # a soft rim / finger snap instead of a clap
    n = int(0.12 * SR); t = np.arange(n) / SR
    return bandpass(rng.standard_normal(n), 1500, 6000) * np.exp(-t * 45) * 0.12


def shaker():
    n = int(0.06 * SR); t = np.arange(n) / SR
    e = np.minimum(1, t / 0.012) * np.exp(-t * 60)
    return bandpass(rng.standard_normal(n), 5000, 11000) * e * 0.08


def bell(note, length=1.4):
    # soft music-box / marimba bell
    n = int(length * SR); t = np.arange(n) / SR
    f = hz(note)
    x = (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(2 * np.pi * f * 2 * t) * np.exp(-t * 3)
         + 0.12 * np.sin(2 * np.pi * f * 3.01 * t) * np.exp(-t * 6))
    e = np.minimum(1, t / 0.006) * np.exp(-t * 2.4)
    return x * e * 0.13


def keys(notes, length):
    # warm electric-piano chord, slow attack
    n = int(length * SR); t = np.arange(n) / SR
    x = np.zeros(n)
    for k, nt in enumerate(notes):
        f = hz(nt) * (1 + 0.0015 * (k - 1))
        x += np.sin(2 * np.pi * f * t + 0.6 * np.sin(2 * np.pi * f * t) * np.exp(-t * 4))
    e = np.minimum(1, t / 0.05) * np.exp(-t * 0.9)
    rel = int(0.15 * SR); e[-rel:] *= np.linspace(1, 0, rel)
    return lowpass(x * e, 2200) * 0.05


def bass(note, length):
    n = int(length * SR); t = np.arange(n) / SR
    x = np.sin(2 * np.pi * hz(note) * t) + 0.15 * np.sin(4 * np.pi * hz(note) * t)
    e = np.minimum(1, t / 0.02) * np.exp(-t * 1.2)
    rel = int(0.08 * SR); e[-rel:] *= np.linspace(1, 0, rel)
    return x * e * 0.26


# ---------- the tune (F major, gentle I-vi-IV-V style loop) ----------
# chords per bar (MIDI notes), two bars each
chords = [[65, 69, 72, 76], [62, 65, 69, 72], [58, 62, 65, 69], [60, 64, 67, 70]]   # Fmaj7, Dm7, Bbmaj7, C7
roots = [41, 38, 34, 36]
# melody over 2 bars (8th notes = 2 steps), None = rest
mel_a = [81, None, 79, 77, None, 76, 77, None,   79, None, None, 77, 74, None, None, None]
mel_b = [77, None, 76, 74, None, 72, 74, None,   76, None, 77, 79, None, None, None, None]
mel_c = [81, None, 84, 81, None, 79, 77, None,   76, None, 74, 72, None, None, None, None]
mel_d = [74, None, 76, 77, None, 79, 81, None,   79, None, None, None, 77, None, None, None]
melody = [mel_a, mel_b, mel_c, mel_d]

for bar in range(BARS):
    ci = (bar // 2) % 4
    drums = bar >= 2
    # chord on bar start (and a softer re-strike mid-bar)
    add(keys(chords[ci], BEAT * 4), t_of(bar, 0), pan=0.15)
    add(keys(chords[ci], BEAT * 2), t_of(bar, 8), pan=0.15, gain=0.5)
    # bass: root on 1, fifth on 3
    if drums:
        r = roots[ci]
        add(bass(r, BEAT * 2), t_of(bar, 0))
        add(bass(r + 7 if bar % 2 == 0 else r, BEAT * 1.6), t_of(bar, 8))
    # light lazy groove
    if drums:
        for s in (0, 10):
            add(kick(), t_of(bar, s), gain=0.8)
        for s in (4, 12):
            add(snap(), t_of(bar, s) + 0.012, pan=-0.2)
        for s in range(0, 16, 2):
            sw = 0.03 if s % 4 == 2 else 0      # swing
            add(shaker(), t_of(bar, s) + sw, pan=0.3, gain=1.0 if s % 4 == 0 else 0.6)
    # melody (music-box bell) — every bar but the very first two
    if bar >= 2:
        m = melody[ci]
        half = (bar % 2) * 8
        for k in range(8):
            nt = m[half + k]
            if nt is not None:
                add(bell(nt), t_of(bar, k * 2) + (0.02 if k % 2 else 0), pan=-0.25)

mix = np.stack([L, R], 1)
# a little room: two soft, offset echoes
for d, g in ((0.23, 0.22), (0.41, 0.12)):
    i = int(d * SR)
    echo = np.zeros_like(mix); echo[i:] = mix[:-i] * g
    mix += echo[:, ::-1]
# tape-ish warmth: roll off the very top
mix[:, 0] = lowpass(mix[:, 0], 9000); mix[:, 1] = lowpass(mix[:, 1], 9000)
mix /= np.max(np.abs(mix)) * 1.12
f = int(0.01 * SR); mix[:f] *= np.linspace(0, 1, f)[:, None]; mix[-f:] *= np.linspace(1, 0, f)[:, None]

out = sys.argv[1] if len(sys.argv) > 1 else 'menu.wav'
with wave.open(out, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((mix * 32767).astype('<i2').tobytes())
print(out, N / SR, 'sec')
