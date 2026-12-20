# Original in-game loop for "이 마을에서는..." — a bouncy, a-little-silly town walk theme, synthesized from scratch:
# marimba hook, ukulele strums, a staccato hopping bass, a whistle melody on the B part, glockenspiel sparkles,
# light kick / clap / shaker, and a small room reverb whose tail wraps so the loop is seamless.
# Usage: python game_music.py out.wav   (then: ffmpeg -i out.wav -b:a 128k game.mp3)
import sys, wave
import numpy as np

SR = 44100
BPM = 116
BEAT = 60 / BPM
BARS = 32
N = int(round(BARS * 4 * BEAT * SR))
rng = np.random.default_rng(7)
L = np.zeros(N); R = np.zeros(N)
SWING = 0.16  # off-beat 8ths land a little late: a lazy, happy bounce


def add(sig, t, pan=0.0, gain=1.0):
    i = int(round(t * SR)) % N
    sig = sig * gain
    # anything running past the loop end wraps to the start, so the loop point is seamless
    while len(sig):
        k = min(len(sig), N - i)
        L[i:i + k] += sig[:k] * (1 - max(0, pan))
        R[i:i + k] += sig[:k] * (1 + min(0, pan))
        sig = sig[k:]; i = 0


def lowpass(x, cut):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1 / np.sqrt(1 + (f / cut) ** 4)
    return np.fft.irfft(X, len(x))


def highpass(x, cut):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1 / np.sqrt(1 + (cut / np.maximum(f, 1)) ** 4)
    return np.fft.irfft(X, len(x))


def hz(n):
    return 440 * 2 ** ((n - 69) / 12)


def tb(bar, beat=0.0):
    whole, frac = divmod(beat, 1.0)
    if abs(frac - 0.5) < 1e-6:
        frac += SWING / 2
    return (bar * 4 + whole + frac) * BEAT


def env_t(length):
    n = int(length * SR); return np.arange(n) / SR


# ---------- instruments ----------
def marimba(note, length=0.7):
    t = env_t(length); f = hz(note)
    x = np.sin(2 * np.pi * f * t) * np.exp(-t * 7) + 0.35 * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-t * 28) \
        + 0.12 * np.sin(2 * np.pi * f * 9.2 * t) * np.exp(-t * 60)
    return x * np.minimum(1, t / 0.002) * 0.16


def glock(note, length=1.4):
    t = env_t(length); f = hz(note)
    x = np.sin(2 * np.pi * f * t) + 0.3 * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t * 6) + 0.15 * np.sin(2 * np.pi * f * 5.4 * t) * np.exp(-t * 12)
    return x * np.minimum(1, t / 0.001) * np.exp(-t * 3.2) * 0.05


def uke(notes, length=0.5, down=True):
    # plucked strings (Karplus-Strong-ish: decaying harmonics), strummed 12 ms apart
    out = np.zeros(int((length + 0.08) * SR))
    order = notes if down else notes[::-1]
    for k, nt in enumerate(order):
        t = env_t(length); f = hz(nt) * 2 ** (rng.uniform(-0.04, 0.04) / 12)
        x = sum(np.sin(2 * np.pi * f * h * t) * np.exp(-t * (4 + h * 3.5)) / h ** 1.2 for h in range(1, 7))
        x *= np.minimum(1, t / 0.003)
        i = int(k * 0.012 * SR); out[i:i + len(x)] += x
    return lowpass(out, 3800) * 0.05


def bass(note, length=0.22):
    # round, slightly plucky upright-ish bass, short so it hops
    t = env_t(length); f = hz(note)
    x = np.sin(2 * np.pi * f * t) + 0.3 * np.sin(2 * np.pi * f * 2 * t) * np.exp(-t * 18)
    e = np.minimum(1, t / 0.004) * np.exp(-t * 6) * np.minimum(1, (length - t) / 0.03)
    return x * e * 0.3


def whistle(note, length):
    # breathy sine with a late vibrato and a little scoop up into the note
    t = env_t(length); f0 = hz(note)
    vib = 1 + 0.006 * np.sin(2 * np.pi * 5.5 * t) * np.minimum(1, t / 0.25)
    scoop = 2 ** (-0.6 * np.exp(-t * 30) / 12)
    ph = 2 * np.pi * np.cumsum(f0 * vib * scoop) / SR
    x = np.sin(ph) + 0.08 * np.sin(2 * ph)
    breath = highpass(rng.standard_normal(len(t)), 2500) * 0.04
    e = np.minimum(1, t / 0.03) * np.minimum(1, (length - t) / 0.06)
    return (x + breath) * e * 0.085


def kick():
    t = env_t(0.3); f = 50 + 90 * np.exp(-t * 35)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 14) * 0.5


def clap():
    t = env_t(0.25); n = rng.standard_normal(len(t))
    e = np.exp(-t * 22) + 0.6 * np.exp(-np.maximum(0, t - 0.012) * 40) * (t > 0.012) + 0.4 * np.exp(-np.maximum(0, t - 0.024) * 40) * (t > 0.024)
    return lowpass(highpass(n * e, 900), 5000) * 0.13


def shaker(acc=1.0):
    t = env_t(0.07); n = rng.standard_normal(len(t))
    return highpass(n * np.exp(-t * 60) * np.minimum(1, t / 0.006), 6000) * 0.022 * acc


def boing(note):
    # the silly bit: a little pitch-dropping "boing" at the end of phrases
    t = env_t(0.35); f = hz(note) * (1 + 0.5 * np.exp(-t * 9))
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 7) * 0.08


# ---------- song: F major, I - vi - IV - V with a cheeky borrowed chord ----------
F, Dm, Bb, C, Gm, A7 = [65, 69, 72, 77], [62, 65, 69, 74], [62, 65, 70, 74], [64, 67, 72, 76], [62, 67, 70, 74], [61, 64, 67, 73]
A_prog = [F, Dm, Bb, C, F, Dm, Gm, C]           # 8 bars
B_prog = [Bb, C, A7, Dm, Bb, C, F, C]            # 8 bars
roots = {id(F): 41, id(Dm): 38, id(Bb): 46, id(C): 36, id(Gm): 43, id(A7): 45}

# marimba hook: (beat, note) pairs per bar, two-bar phrase repeated with a twist
hook = [
    [(0, 77), (0.5, 76), (1, 77), (1.5, 81), (2.5, 79), (3, 77)],
    [(0, 74), (1, 77), (1.5, 74), (2, 72), (3, 69), (3.5, 72)],
    [(0, 74), (0.5, 72), (1, 74), (1.5, 77), (2.5, 74), (3, 70)],
    [(0, 72), (1, 76), (1.5, 79), (2, 76), (3, 72)],
]
# whistle tune for the B part: (bar, beat, note, beats)
tune = [(0, 0, 74, 1.5), (0, 1.5, 77, 0.5), (0, 2, 74, 1), (0, 3, 72, 1),
        (1, 0, 72, 1.5), (1, 1.5, 76, 0.5), (1, 2, 79, 2),
        (2, 0, 76, 1), (2, 1, 73, 1), (2, 2, 76, 1), (2, 3, 79, 1),
        (3, 0, 77, 3), (3, 3, 74, 1),
        (4, 0, 74, 1.5), (4, 1.5, 77, 0.5), (4, 2, 82, 1), (4, 3, 81, 1),
        (5, 0, 79, 1.5), (5, 1.5, 77, 0.5), (5, 2, 76, 2),
        (6, 0, 77, 1), (6, 1, 76, 0.5), (6, 1.5, 77, 0.5), (6, 2, 81, 2),
        (7, 0, 79, 2), (7, 2, 76, 1), (7, 3, 72, 1)]

for bar in range(BARS):
    part = 'A' if (bar // 8) % 2 == 0 else 'B'
    prog = A_prog if part == 'A' else B_prog
    ch = prog[bar % 8]; root = roots[id(ch)]
    intro = bar < 2  # marimba waits two bars, everything else plays straight through so the loop never drops out

    # ukulele: down-up "boom-chick" strum pattern
    for beat, dn, g in ((0, True, 1.0), (1, True, 0.7), (1.5, False, 0.55), (2.5, False, 0.6), (3, True, 0.75), (3.5, False, 0.5)):
        add(uke(ch, 0.45, dn), tb(bar, beat), pan=0.35, gain=g)

    if True:
        # hopping bass: root, fifth, octave walk-up into the next bar
        for beat, n in ((0, root), (1.5, root + 7), (2, root + 12), (3, root + 7), (3.5, root + 9 if bar % 2 else root + 4)):
            add(bass(n - 12 if n > 50 else n), tb(bar, beat))
        # drums: kick on 1 and 3 (plus a skip), clap on 2 and 4, swung shaker
        for beat in (0, 2):
            add(kick(), tb(bar, beat))
        if bar % 2:
            add(kick(), tb(bar, 2.5), gain=0.6)
        for beat in (1, 3):
            add(clap(), tb(bar, beat), pan=-0.1)
        for k in range(8):
            add(shaker(1.0 if k % 2 else 0.6), tb(bar, k * 0.5), pan=-0.4)

    if part == 'A' and not intro:
        phrase = hook[(bar - 2) % 4] if bar < 8 else hook[bar % 4]
        for beat, n in phrase:
            add(marimba(n), tb(bar, beat), pan=-0.2)
            add(marimba(n - 12), tb(bar, beat), pan=-0.2, gain=0.35)
    if part == 'B':
        for b, beat, n, ln in tune:
            if b == bar % 8:
                add(whistle(n, ln * BEAT * 0.95), tb(bar, beat), pan=0.1)
        # marimba drops to soft off-beat chord stabs under the whistle
        for beat in (0.5, 1.5, 2.5, 3.5):
            for n in ch[1:]:
                add(marimba(n, 0.3), tb(bar, beat), pan=-0.3, gain=0.35)
    # glockenspiel sparkle at the top of every 4 bars, and a "boing" at the end of every 8
    if bar % 4 == 0 and not intro:
        for k, n in enumerate(sorted(ch)[1:]):
            add(glock(n + 12), tb(bar, k * 0.25), pan=0.45)
    if bar % 8 == 7:
        add(boing(84), tb(bar, 3.5), pan=0.3)

dry = np.stack([L, R], 1)

# small bright room, tail wrapped into the start for a seamless loop
irn = int(0.9 * SR); ti = np.arange(irn) / SR
ir = rng.standard_normal((irn, 2)) * np.exp(-ti * 7)[:, None]
ir[:, 0] = lowpass(ir[:, 0], 6500); ir[:, 1] = lowpass(ir[:, 1], 6500)
M = 1 << int(np.ceil(np.log2(N + irn)))
wet = np.zeros_like(dry)
for c in range(2):
    y = np.fft.irfft(np.fft.rfft(dry[:, c], M) * np.fft.rfft(ir[:, c], M), M)
    w = y[:N].copy(); w[:irn] += y[N:N + irn]
    wet[:, c] = w
wet /= np.max(np.abs(wet)) + 1e-9
mix = dry / (np.max(np.abs(dry)) + 1e-9) * 0.85 + wet * 0.22

# gentle glue: soft-clip then normalise
mix = np.tanh(mix * 1.3) / np.tanh(1.3)
mix /= np.max(np.abs(mix)) * 1.12

out = sys.argv[1] if len(sys.argv) > 1 else 'game.wav'
with wave.open(out, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((mix * 32767).astype('<i2').tobytes())
print(out, N / SR, 'sec')
