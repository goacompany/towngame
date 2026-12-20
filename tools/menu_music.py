# Original menu loop for "이 마을에서는..." — a dreamy, nostalgic "dreamcore" piece, synthesized from scratch:
# hazy detuned pads, a far-away music box, soft piano, a slow heartbeat kick, big reverb, tape wobble and vinyl dust.
# Usage: python menu_music.py out.wav   (then: ffmpeg -i out.wav -b:a 128k menu.mp3)
import sys, wave
import numpy as np

SR = 44100
BPM = 72
BEAT = 60 / BPM
BARS = 16
N = int(round(BARS * 4 * BEAT * SR))
rng = np.random.default_rng(23)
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
    X *= 1 / np.sqrt(1 + (f / cut) ** 4)
    return np.fft.irfft(X, len(x))


def hz(n):
    return 440 * 2 ** ((n - 69) / 12)


def tb(bar, beat=0.0):
    return (bar * 4 + beat) * BEAT


# ---------- instruments ----------
def pad(notes, length):
    # wide detuned saws, heavily filtered, slow swell in and out
    n = int(length * SR); t = np.arange(n) / SR
    x = np.zeros(n)
    for nt in notes:
        for d in (-0.11, 0.0, 0.13):
            f = hz(nt) * 2 ** (d / 12)
            ph = (f * t + rng.random()) % 1.0
            x += (2 * ph - 1)
    e = np.minimum(1, t / (length * 0.35)) * np.minimum(1, (length - t) / (length * 0.3))
    return lowpass(x * e, 1100) * 0.022


def musicbox(note, length=2.5):
    n = int(length * SR); t = np.arange(n) / SR
    f = hz(note)
    x = np.sin(2 * np.pi * f * t) + 0.45 * np.sin(2 * np.pi * f * 3.0 * t) * np.exp(-t * 5) + 0.2 * np.sin(2 * np.pi * f * 5.4 * t) * np.exp(-t * 9)
    return x * np.minimum(1, t / 0.003) * np.exp(-t * 1.8) * 0.09


def piano(note, length=3.0):
    n = int(length * SR); t = np.arange(n) / SR
    f = hz(note)
    x = sum(np.sin(2 * np.pi * f * k * t) * np.exp(-t * (0.9 + k * 0.7)) / k for k in (1, 2, 3, 4))
    return lowpass(x * np.minimum(1, t / 0.008), 2500) * 0.07


def kick():
    n = int(0.6 * SR); t = np.arange(n) / SR
    f = 42 + 40 * np.exp(-t * 25)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 6) * 0.45


def sub(note, length):
    n = int(length * SR); t = np.arange(n) / SR
    e = np.minimum(1, t / 0.08) * np.minimum(1, (length - t) / 0.3)
    return np.sin(2 * np.pi * hz(note) * t) * e * 0.18


# ---------- harmony: a hazy, nostalgic loop (D major-ish with borrowed colour) ----------
# Dmaj9, Bm9, Gmaj7(#11), Gm6 — the last one is the bittersweet "memory" chord
chords = [[62, 66, 69, 73, 76], [59, 62, 66, 69, 73], [55, 59, 62, 66, 73], [55, 58, 62, 64, 69]]
roots = [38, 35, 31, 31]
# music-box figure (8th-note steps across one bar, None = rest), one per chord
boxes = [
    [81, None, 78, 76, None, 74, 76, None],
    [78, None, 76, 74, None, 73, 71, None],
    [79, None, 78, 74, None, 71, 74, None],
    [77, None, 76, 74, None, 70, 69, None],
]

for bar in range(BARS):
    ci = (bar // 2) % 4
    if bar % 2 == 0:
        add(pad(chords[ci], BEAT * 8 + 1.5), tb(bar), pan=0.0)
        if bar >= 4:
            add(sub(roots[ci], BEAT * 8), tb(bar))
    # soft piano: chord tones rolled once per bar
    for k, nt in enumerate(sorted(chords[ci])[:4]):
        add(piano(nt - 12 if k == 0 else nt), tb(bar) + k * 0.06, pan=0.2 - k * 0.1, gain=0.8 if bar % 2 else 1.0)
    # music box from bar 2, sparse and a little uneven, like it's coming from another room
    if bar >= 2:
        fig = boxes[ci] if bar % 2 == 0 else boxes[ci][::-1]
        for k, nt in enumerate(fig):
            if nt is not None:
                add(musicbox(nt + 12), tb(bar, k * 0.5) + rng.uniform(0, 0.025), pan=-0.35)
    # slow heartbeat kick from bar 4
    if bar >= 4:
        add(kick(), tb(bar, 0)); add(kick(), tb(bar, 2.5), gain=0.6)

dry = np.stack([L, R], 1)

# big hall reverb: convolve with decaying noise
irn = int(3.2 * SR); ti = np.arange(irn) / SR
ir = rng.standard_normal((irn, 2)) * np.exp(-ti * 2.1)[:, None]
ir[:, 0] = lowpass(ir[:, 0], 5000); ir[:, 1] = lowpass(ir[:, 1], 5000)
M = 1 << int(np.ceil(np.log2(N + irn)))
wet = np.zeros_like(dry)
for c in range(2):
    y = np.fft.irfft(np.fft.rfft(dry[:, c], M) * np.fft.rfft(ir[:, c], M), M)
    full = y[: N + irn]
    w = full[:N].copy(); w[: irn] += full[N:N + irn]  # wrap the tail into the start so the loop is seamless
    wet[:, c] = w
wet /= np.max(np.abs(wet)) + 1e-9
mix = dry / (np.max(np.abs(dry)) + 1e-9) * 0.55 + wet * 0.75

# tape wobble: slow, slightly uneven pitch drift
t = np.arange(N) / SR
# (a time offset of A seconds wobbling at f Hz bends the pitch by about 2*pi*f*A, here ~0.3%)
offset = 0.0014 * np.sin(2 * np.pi * 0.35 * t) + 0.00025 * np.sin(2 * np.pi * 1.7 * t + 1.3)
src = np.clip(t + offset, 0, (N - 1) / SR) * SR
for c in range(2):
    mix[:, c] = np.interp(src, np.arange(N), mix[:, c])

# vinyl dust and a soft hiss
crack = np.zeros(N)
for i in rng.integers(0, N, 260):
    crack[i] = rng.uniform(-1, 1) * rng.uniform(0.2, 1)
crack = lowpass(crack, 6000) * 0.9 + lowpass(rng.standard_normal(N), 3000) * 0.004
mix += crack[:, None] * 0.35

# warm, slightly dull top like an old recording
mix[:, 0] = lowpass(mix[:, 0], 7000); mix[:, 1] = lowpass(mix[:, 1], 7000)
mix /= np.max(np.abs(mix)) * 1.1

out = sys.argv[1] if len(sys.argv) > 1 else 'menu.wav'
with wave.open(out, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((mix * 32767).astype('<i2').tobytes())
print(out, N / SR, 'sec')
