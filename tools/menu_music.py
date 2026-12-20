# Original menu loop for "이 마을에서는..." — a goofy cowbell-phonk beat, synthesized from scratch.
# Usage: python menu_music.py out.wav   (then: ffmpeg -i out.wav -b:a 128k menu.mp3)
import sys
import numpy as np

SR = 44100
BPM = 132
BEAT = 60 / BPM
STEP = BEAT / 4            # 16th notes
BARS = 16
N = int(round(BARS * 16 * STEP * SR))
rng = np.random.default_rng(7)

L = np.zeros(N); R = np.zeros(N)


def add(sig, t, pan=0.0, gain=1.0):
    i = int(round(t * SR))
    if i >= N:
        return
    sig = sig[: N - i] * gain
    L[i:i + len(sig)] += sig * (1 - max(0, pan))
    R[i:i + len(sig)] += sig * (1 + min(0, pan))


def env(n, a=0.002, d=0.2):
    t = np.arange(n) / SR
    e = np.exp(-t / d)
    na = max(1, int(a * SR))
    e[:na] *= np.linspace(0, 1, na)
    return e


def bandpass(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    X[(f < lo) | (f > hi)] = 0
    return np.fft.irfft(X, len(x))


def hz(note):  # MIDI note -> Hz
    return 440 * 2 ** ((note - 69) / 12)


# ---------- instruments ----------
def kick():
    n = int(0.45 * SR); t = np.arange(n) / SR
    f = 45 + 130 * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    click = rng.standard_normal(n) * np.exp(-t * 400) * 0.3
    return np.tanh(2.2 * np.sin(ph) * np.exp(-t * 7)) * 0.9 + click


def clap():
    n = int(0.3 * SR); t = np.arange(n) / SR
    noise = bandpass(rng.standard_normal(n), 900, 5200)
    e = np.exp(-t * 18)
    for k in (0.0, 0.011, 0.022):  # the little flam that makes it a clap
        e += np.exp(-np.clip(t - k, 0, None) * 140) * (t >= k) * 0.8
    return noise * e * 0.35


def hat(open_=False):
    n = int((0.22 if open_ else 0.05) * SR); t = np.arange(n) / SR
    x = bandpass(rng.standard_normal(n), 7000, 16000)
    return x * np.exp(-t * (14 if open_ else 90)) * 0.35


def cowbell(note, length=0.28):
    # the classic two-square cowbell, pitched so it can play the tune
    n = int(length * SR); t = np.arange(n) / SR
    f1 = hz(note); f2 = f1 * 1.48
    sq = np.sign(np.sin(2 * np.pi * f1 * t)) + np.sign(np.sin(2 * np.pi * f2 * t)) * 0.8
    x = bandpass(sq, 300, 6000)
    return x * (np.exp(-t * 9) * 0.75 + np.exp(-t * 45) * 0.25) * 0.22


def bass808(note, length, glide_from=None):
    n = int(length * SR); t = np.arange(n) / SR
    f = np.full(n, hz(note))
    if glide_from is not None:
        g = np.exp(-t * 18)
        f = hz(note) + (hz(glide_from) - hz(note)) * g
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = np.sin(ph)
    x = np.tanh(x * 2.6) * 0.55             # gritty phonk distortion
    e = np.minimum(1, t / 0.004) * np.exp(-t * 1.6)
    rel = int(0.03 * SR); e[-rel:] *= np.linspace(1, 0, rel)
    return x * e


def pluck(note, length=0.18):
    # a bouncy marimba-ish blip for the silly answer phrase
    n = int(length * SR); t = np.arange(n) / SR
    f = hz(note)
    x = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * f * 4 * t) * np.exp(-t * 40)
    return x * np.exp(-t * 14) * 0.18


# ---------- the song ----------
# key of F minor. bass roots per 2-bar chunk (MIDI)
roots = [41, 41, 37, 37, 39, 39, 36, 36]   # F, F, Db, Db, Eb, Eb, C, C
# cowbell hook (16th steps over 2 bars, None = rest), notes in F minor
hook = [77, None, 77, 80, None, 77, None, 75, 77, None, 72, None, 75, None, 77, None,
        80, None, 80, 82, None, 80, None, 77, 75, None, 77, None, 72, None, None, None]
hook2 = [77, None, 77, 80, None, 77, None, 75, 77, None, 72, None, 75, None, 77, None,
         84, None, 82, 80, None, 77, None, 75, 77, None, None, None, 72, 72, 72, None]
answer = [None] * 24 + [72, None, 75, None, 77, 80, 84, None]  # "줴-줴-이-야" blips at the end of a phrase

def t_of(bar, step):
    return (bar * 16 + step) * STEP

for bar in range(BARS):
    full = bar >= 4
    # drums
    for s in range(16):
        tt = t_of(bar, s)
        if full:
            if s in (0, 10) or (bar % 4 == 3 and s == 13):
                add(kick(), tt, gain=0.95)
            if s in (4, 12):
                add(clap(), tt, gain=1.0)
            if bar % 2 == 1 and s == 15:
                add(clap(), tt, gain=0.4)
        # hats: 16ths with accents, little triplet roll at phrase ends
        if s % 2 == 0 or full:
            acc = 1.0 if s % 4 == 0 else 0.6
            add(hat(), tt, pan=0.25, gain=acc * (1 if full else 0.7))
        if full and s == 14 and bar % 2 == 0:
            add(hat(True), tt, pan=0.25, gain=0.6)
    if full and bar % 4 == 3:
        for k in range(6):  # roll into the next phrase
            add(hat(), t_of(bar, 12) + k * STEP * 2 / 3, pan=0.25, gain=0.5)

    # 808: follows the root, with a glide on the last hit of each 2-bar chunk
    if full:
        r = roots[(bar // 2) % len(roots)] - 12
        pat = [(0, 6), (6, 4), (10, 6)] if bar % 2 == 0 else [(0, 6), (6, 2), (8, 4), (12, 4)]
        for k, (s, ln) in enumerate(pat):
            gl = r + 12 if (bar % 2 == 1 and k == len(pat) - 1) else None
            add(bass808(r if gl is None else r, ln * STEP, glide_from=gl), t_of(bar, s), gain=1.0)

    # cowbell hook: every bar, two-bar phrase; second half of the song uses the variation
    phrase = hook2 if (bar // 2) % 4 == 3 else hook
    half = (bar % 2) * 16
    for s in range(16):
        nt = phrase[half + s]
        if nt is not None:
            add(cowbell(nt), t_of(bar, s), pan=-0.2, gain=1.0 if full else 0.8)
    # silly blip answer every 4 bars once the beat is in
    if full and bar % 4 == 1:
        for s in range(16):
            nt = answer[half + s]
            if nt is not None:
                add(pluck(nt), t_of(bar, s), pan=0.35)

# light sidechain pump from the kick so it breathes like the real thing
pump = np.ones(N)
for bar in range(4, BARS):
    for s in (0, 10):
        i = int(t_of(bar, s) * SR); n = int(0.22 * SR)
        seg = 1 - 0.35 * np.exp(-np.arange(n) / SR * 14)
        pump[i:i + n] = np.minimum(pump[i:i + n], seg[: max(0, N - i)])

mix = np.stack([L, R], 1)
mix[:, 0] *= pump; mix[:, 1] *= pump
mix = np.tanh(mix * 1.3) / np.tanh(1.3)       # glue
mix /= np.max(np.abs(mix)) * 1.05
# tiny fades so the loop point doesn't click
f = int(0.004 * SR); mix[:f] *= np.linspace(0, 1, f)[:, None]; mix[-f:] *= np.linspace(1, 0, f)[:, None]

out = sys.argv[1] if len(sys.argv) > 1 else 'menu.wav'
pcm = (mix * 32767).astype('<i2')
import wave
with wave.open(out, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print(out, N / SR, 'sec')
