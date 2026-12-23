# All the sound effects of "이 마을에서는...", synthesized from scratch (no recordings, no samples).
# Voices are a small vocal tract: a glottal pulse train with jitter and roughness, through moving formants.
# Usage: python tools/sfx.py <work-dir>   (needs numpy, scipy, ffmpeg)
#   -> sfx.mp3 (every sound one after another) and sfx.js (name: [start, length] in seconds), next to game.js
import sys, os, json, wave, subprocess
import numpy as np
from scipy.signal import lfilter, butter, sosfilt, resample_poly

SR = 44100
rng = np.random.default_rng(11)
OUT = sys.argv[1] if len(sys.argv) > 1 else '.'
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


# ---------- helpers ----------
def T(d): return np.arange(int(d * SR)) / SR
def noise(d): return rng.standard_normal(int(d * SR))
def curve(pts, n):  # [(time 0..1, value)...] -> n samples, smooth between the points
    x = np.linspace(0, 1, n); px, py = zip(*pts); y = np.interp(x, px, py)
    k = max(3, n // 60) | 1; w = np.hanning(k + 2)[1:-1]; w /= w.sum()
    return np.convolve(np.pad(y, k // 2, mode='edge'), w, 'valid')[:n]
def bp(x, lo, hi, o=2): return sosfilt(butter(o, [lo, min(hi, SR * 0.49)], 'band', fs=SR, output='sos'), x)
def lp(x, f, o=2): return sosfilt(butter(o, f, 'low', fs=SR, output='sos'), x)
def hp(x, f, o=2): return sosfilt(butter(o, f, 'high', fs=SR, output='sos'), x)
def eq(x, bass=1.0, mid=1.0, air=1.0): # below 160 Hz / 160-2500 Hz / above
    a = lp(x, 160); c = hp(x, 2500); return a * bass + (x - a - c) * mid + c * air
def norm(x, peak=0.9): return x * peak / (np.abs(x).max() + 1e-9)
def fade(x, a=0.003, b=0.01):
    x = x.copy(); na, nb = int(a * SR), int(b * SR)
    if na: x[:na] *= np.linspace(0, 1, na)
    if nb: x[-nb:] *= np.linspace(1, 0, nb) ** 1.5
    return x
def mix(d, *parts):  # parts: (signal, start, gain)
    o = np.zeros(int(d * SR))
    for s, at, g in parts:
        i = int(at * SR); n = min(len(s), len(o) - i)
        if n > 0: o[i:i + n] += s[:n] * g
    return o
def slow(n, hz):  # a wandering random curve, about -1..1
    k = max(4, int(n / SR * hz) + 4); return np.interp(np.linspace(0, k - 1, n), np.arange(k), rng.standard_normal(k)) * 0.7


# ---------- the voice ----------
# formants (Hz) of an adult man; other people scale them
V = {'a': (800, 1250, 2650, 3600, 4600), 'eo': (600, 1000, 2600, 3500, 4500), 'eu': (380, 1300, 2400, 3450, 4400), 'o': (450, 820, 2600, 3400, 4400),
     'u': (340, 850, 2350, 3300, 4300), 'i': (290, 2250, 3000, 3650, 4600), 'e': (520, 1850, 2600, 3600, 4600), 'm': (260, 1050, 2200, 3200, 4300), 'A': (1000, 1500, 2900, 3800, 4800)}
BW = (90, 110, 160, 230, 320)

def voice(d, f0, vow, amp, who=1.0, rough=0.0, breath=0.05, press=0.5, vib=(5.5, 0.0), drive=1.0, jitter=0.008, wide=1.0):
    """f0, amp, rough, breath: numbers or curves; vow: [(time, vowel)...]; who: vocal tract size (man 1, woman 1.17, kid 1.35)"""
    OS = 4; n = int(d * SR); N = n * OS; sr = SR * OS
    c = lambda v, m: curve(v, m) if isinstance(v, list) else np.full(m, float(v))
    F = c(f0, n); tt = np.arange(n) / SR
    F = F * (1 + vib[1] * np.sin(2 * np.pi * vib[0] * tt + slow(n, 3)) + 0.012 * slow(n, 9))
    R = c(rough, n); Br = c(breath, n); Am = c(amp, n)
    # one glottal cycle after another
    src = np.zeros(N + sr // 20); opn = np.zeros_like(src); i = 0.0; k = 0
    while i < N:
        j = min(n - 1, int(i / OS)); f = F[j] * (1 + rng.standard_normal() * (jitter + 0.05 * R[j])); P = sr / f
        a = 1 + rng.standard_normal() * (0.03 + 0.25 * R[j]); a *= 1 - 0.55 * R[j] * (k % 2)   # rough voices alternate strong and weak cycles
        oq = 0.62 - 0.22 * press; m = max(4, int(P * oq)); x = np.arange(m) / m; s = int(i)
        g = 2 * x - 3 * x * x; g[int(m * 0.93):] *= np.linspace(1, 0.2, m - int(m * 0.93))     # derivative glottal flow: slow opening, sudden closing
        src[s:s + m] += g * a; opn[s:s + m] += (x * (1 - x) * 4) * 1.0
        i += P; k += 1
    src = resample_poly(src[:N], 1, OS); opn = resample_poly(opn[:N], 1, OS)
    tilt = 1400 + 5200 * press; src = lfilter([1 - np.exp(-2 * np.pi * tilt / SR)], [1, -np.exp(-2 * np.pi * tilt / SR)], src)
    ns = lp(hp(rng.standard_normal(n), 500), 9000); src = src * (1 - 0.5 * Br) + ns * Br * (0.35 + 0.65 * opn)
    src *= 1 + R * 0.5 * np.sin(2 * np.pi * np.cumsum(55 + 25 * slow(n, 12)) / SR)
    # moving formants, a few milliseconds at a time
    FM = [curve([(t, V[v][q] * who) for t, v in vow], n) if len(vow) > 1 else np.full(n, V[vow[0][1]][q] * who) for q in range(5)]
    FM[0] = np.maximum(FM[0], np.minimum(F * 1.02, 1500)) # the mouth opens to follow a high pitch
    y = src; H = 96
    for q in range(5):
        o = np.empty(n); zi = np.zeros(2)
        for s in range(0, n, H):
            f = min(FM[q][s], 9000); bw = BW[q] * wide * (1 + 0.6 * (who - 1)) * (1 + f / 9000); r = np.exp(-np.pi * bw / SR); a1 = -2 * r * np.cos(2 * np.pi * f / SR); a2 = r * r
            o[s:s + H], zi = lfilter([1 + a1 + a2], [1, a1, a2], y[s:s + H], zi=zi)
        y = o
    y = np.diff(y, prepend=0) * 6 + y * 0.35  # radiation from the lips
    y = y / (np.sqrt(np.mean(y ** 2)) + 1e-9) * 0.25
    y = y * Am; y = np.tanh(y * 2.2 * drive) / np.tanh(2.2 * drive)
    return hp(y, 110)

def burst(d, lo, hi, g=1.0): # a consonant's puff of noise
    x = bp(noise(d), lo, hi); return norm(x * np.exp(-T(d) / (d * 0.35)), g)


# ---------- people ----------
S = {}
# every scream, yelp and 야!!!: found by a search that kept whatever a sound classifier (YAMNet) was surest is "Screaming",
# on its own and with the town's traffic and footsteps on top
#  vocal tract, first vowel, then: hi, d, s0, s1, s2, s3, t1, t2, yo, A, r, b, pr, vr, vd, dr, j, air, wide, sat, bias
CRY = {
    'scrM1': (1.077, 'eu', 603, 1.11, 0.849, 0.922, 1.1, 0.48, 0.0385, 0.151, 0.00139, 0.922, 0.47, 0.224, 0.806, 4.54, 0.0056, 1.73, 0.00564, 1.92, 1, 1.02, 0.0348),
    'scrM2': (1.068, 'eu', 682, 1.18, 0.688, 0.918, 1.08, 0.741, 0.0593, 0.153, 0.00211, 0.589, 0.354, 0.121, 0.781, 4.21, 0.00747, 1.28, 0.00784, 2.15, 1.08, 0.91, 0.044),
    'scrM3': (1.08, 'eu', 629, 1.33, 0.551, 1.03, 1.05, 0.615, 0.0905, 0.35, 0.00189, 0.781, 0.473, 0.0859, 0.744, 4.72, 0.00735, 1.18, 0.011, 1.2, 1.06, 0.854, 0.0207),
    'scrF1': (1.157, 'i', 1.01e+03, 1.68, 0.778, 0.923, 1.09, 0.662, 0.03, 0.135, 0.00397, 1, 0.178, 0.35, 1, 6.77, 0.0144, 0.911, 0.0133, 3.51, 1, 1.36, 0.102),
    'scrF2': (1.191, 'eu', 1.07e+03, 1.37, 0.78, 0.93, 1.07, 0.629, 0.0447, 0.204, 0.00411, 0.713, 0.133, 0.302, 0.987, 4.97, 0.00893, 0.89, 0.00994, 2.91, 1, 0.92, 0.0189),
    'scrF3': (1.193, 'i', 933, 1.54, 0.612, 0.934, 1.03, 0.636, 0.0489, 0.151, 0.0134, 0.51, 0.175, 0.277, 1, 4.23, 0.0085, 0.85, 0.0045, 2.65, 1.05, 0.8, 0.02),
    'scrK1': (1.453, 'i', 1.01e+03, 1.31, 0.368, 0.818, 0.805, 0.35, 0.113, 0.217, 0.00844, 0.483, 0.281, 0.35, 0.676, 7.98, 0.00843, 1.78, 0.0287, 1.36, 1, 0.948, 0.01),
    'scrK2': (1.443, 'eu', 1.06e+03, 1.06, 0.444, 0.811, 0.831, 0.35, 0.12, 0.221, 0.0156, 0.393, 0.36, 0.35, 0.736, 6.54, 0.00631, 1.54, 0.04, 1.78, 1, 0.648, 0.0124),
    'scrK3': (1.427, 'i', 993, 1.17, 0.369, 0.876, 0.771, 0.361, 0.106, 0.21, 0.0642, 0.45, 0.24, 0.35, 0.68, 7.98, 0.00731, 1.65, 0.0394, 1.97, 1, 0.705, 0.017),
    'yelM1': (1.08, 'eu', 576, 0.5, 0.846, 1.01, 1, 0.446, 0.0396, 0.13, 0.00153, 0.284, 0.105, 0.216, 0.698, 7.18, 0.005, 1.81, 0.0248, 2.32, 1.23, 0.674, 0.0173),
    'yelM2': (1.051, 'eu', 625, 0.5, 0.9, 1.05, 1.01, 0.541, 0.0332, 0.14, 0.00342, 0.401, 0.1, 0.237, 0.6, 5.81, 0.00659, 2, 0.0275, 2, 1.24, 0.656, 0.019),
    'yelF1': (1.146, 'eo', 763, 0.493, 0.878, 0.749, 0.921, 0.507, 0.0483, 0.144, 0.019, 0.236, 0.157, 0.328, 1, 5.71, 0.0149, 1.58, 0.0152, 2.68, 1.35, 1.65, 0.0326),
    'yelF2': (1.108, 'eo', 750, 0.5, 0.713, 0.768, 1.06, 0.426, 0.0442, 0.157, 0.0285, 0.299, 0.147, 0.325, 1, 4.8, 0.0161, 1.55, 0.0147, 2.26, 1.05, 0.8, 0.02),
    'yelK1': (1.331, 'eu', 1.01e+03, 0.5, 0.726, 0.876, 1, 0.35, 0.0329, 0.229, 0.0068, 0.249, 0.212, 0.227, 1, 4.77, 0.00672, 0.872, 0.004, 2.07, 1, 0.518, 0.0189),
    'flyM': (1.068, 'eu', 674, 1.58, 0.638, 1.05, 0.827, 0.409, 0.0893, 0.13, 0.0207, 1, 0.23, 0.306, 0.662, 4.24, 0.00784, 1.01, 0.00695, 1.5, 1.14, 0.688, 0.0133),
    'flyF': (1.222, 'eu', 1.05e+03, 1.33, 0.6, 1.01, 1.02, 0.51, 0.0456, 0.144, 0.00331, 0.699, 0.429, 0.126, 0.977, 4.1, 0.005, 1.85, 0.0195, 0.926, 1.04, 0.717, 0.0112),
    'heyM': (1.08, 'i', 691, 0.7, 0.78, 1.03, 1.1, 0.506, 0.0482, 0.13, 0.0031, 0.535, 0.224, 0.228, 0.806, 4, 0.00713, 1.04, 0.004, 2.36, 1.02, 1.76, 0.01),
    'heyF': (1.228, 'i', 899, 0.588, 0.9, 1.05, 1.09, 0.523, 0.0522, 0.189, 0.00714, 0.431, 0.375, 0.316, 0.674, 5.96, 0.00708, 1.03, 0.0284, 2.56, 1.01, 1.08, 0.0175),
}
for name, (who, first, hi, d, s0, s1, s2, s3, t1, t2, yo, A, r, b, pr, vr, vd, dr, j, air, wide, sat, bias) in CRY.items():
    f0 = [(0, hi * s0), (t1, hi * s1), (t2, hi), (.45, hi * (1 - yo)), (.62, hi * .98), (.8, hi * s2 * (1 - yo * .5)), (1, hi * s3)]
    vow = [(0, first), (t1, 'e' if first == 'i' else 'eo'), (t2, 'a'), (.6, 'A' if A > .5 else 'a'), (1, 'a' if A < .8 else 'eo')]
    y = eq(voice(d, f0, vow, [(0, 0), (.05, .8), (.2, 1), (.8, .95), (.95, .6), (1, 0)], who, [(0, r * .2), (.2, r * .7), (.5, r), (1, r * 1.2)], [(0, .25), (.15, b), (.8, b * 1.3), (1, .4)], pr, (vr, vd), dr, j, wide), .5, 1, air)
    S[name] = fade(hp(norm(np.tanh(norm(y, 1) * sat + bias) - np.tanh(bias), 1), 150), .004, .03)
# out of breath while running: 헉 헉 헉 (in - out - in - out), loops
def pant(who, f, rate, beats=4):
    d = beats / rate; o = np.zeros(int(d * SR)); step = 1 / rate
    for b in range(beats):
        L = step * 0.42; n = int(L * SR); env = np.sin(np.linspace(0, np.pi, n)) ** 0.7
        inn = bp(rng.standard_normal(n), 700 * who, 6500) * env; inn += bp(rng.standard_normal(n), 1300 * who, 2300 * who) * env * 0.7
        out = voice(L, [(0, f * 1.25), (0.3, f), (1, f * 0.7)], [(0, 'eo'), (1, 'a')], [(0, 0), (0.12, 1), (0.5, 0.6), (1, 0)], who, 0.1, 0.86, 0.3)
        i = int(b * step * SR); o[i:i + n] += norm(inn, 0.42 + 0.06 * rng.standard_normal()); i = int((b + 0.5) * step * SR); m = min(len(out), len(o) - i); o[i:i + m] += norm(out, 0.75) [:m]
    return o
S['panM'] = pant(1.0, 210, 2.6); S['panF'] = pant(1.17, 330, 2.9)
# knocked over: 으어어억... and lying there groaning
S['ughM'] = fade(voice(0.95, [(0, 360), (0.2, 330), (0.6, 210), (1, 110)], [(0, 'eu'), (0.3, 'eo'), (0.7, 'eo'), (1, 'eu')], [(0, 0), (0.08, 1), (0.6, 0.8), (1, 0)], 1.0, [(0, 0.2), (1, 0.8)], [(0, 0.1), (1, 0.35)], 0.6), 0.003, 0.05)
S['ughF'] = fade(voice(0.9, [(0, 640), (0.2, 590), (0.6, 400), (1, 230)], [(0, 'eu'), (0.3, 'eo'), (0.7, 'eo'), (1, 'eu')], [(0, 0), (0.08, 1), (0.6, 0.8), (1, 0)], 1.17, [(0, 0.1), (1, 0.5)], [(0, 0.1), (1, 0.35)], 0.6), 0.003, 0.05)
S['groM'] = fade(voice(1.2, [(0, 130), (0.3, 165), (1, 105)], [(0, 'm'), (0.3, 'eu'), (1, 'eu')], [(0, 0), (0.2, 0.9), (0.6, 0.7), (1, 0)], 1.0, 0.45, 0.2, 0.3), 0.01, 0.1)
S['groF'] = fade(voice(1.1, [(0, 250), (0.3, 300), (1, 215)], [(0, 'm'), (0.3, 'eu'), (1, 'eu')], [(0, 0), (0.2, 0.9), (0.6, 0.7), (1, 0)], 1.17, 0.25, 0.2, 0.3), 0.01, 0.1)
# the way everybody here starts a sentence: 예? / 엄... / 요이!
for tag, who, f in (('M', 1.0, 135), ('F', 1.17, 235), ('K', 1.36, 330)):
    S['ye' + tag] = fade(voice(0.34, [(0, f * 1.0), (0.35, f * 1.05), (1, f * 1.95)], [(0, 'i'), (0.3, 'e'), (1, 'e')], [(0, 0), (0.15, 1), (0.8, 0.9), (1, 0)], who, 0.03, 0.08, 0.5), 0.004, 0.03)
    S['um' + tag] = fade(voice(0.62, [(0, f * 1.08), (0.3, f * 1.0), (1, f * 0.8)], [(0, 'eo'), (0.4, 'eo'), (0.55, 'm'), (1, 'm')], [(0, 0), (0.1, 1), (0.42, 0.95), (0.58, 0.45), (0.85, 0.35), (1, 0)], who, 0.08, 0.06, 0.4), 0.004, 0.05)
    S['yo' + tag] = fade(voice(0.44, [(0, f * 1.35), (0.3, f * 1.9), (0.6, f * 1.6), (1, f * 2.1)], [(0, 'i'), (0.2, 'o'), (0.5, 'o'), (0.7, 'i'), (1, 'i')], [(0, 0), (0.12, 1), (0.85, 0.9), (1, 0)], who, 0.03, 0.06, 0.6), 0.004, 0.03)


# ---------- feet and bodies ----------
def grains(d, count, lo, hi, dl=(0.001, 0.006), env=None):
    o = np.zeros(int(d * SR) + 2000)
    for _ in range(count):
        n = int(rng.uniform(*dl) * SR); at = rng.random()
        if env is not None: at = env(at)
        i = int(at * d * SR); o[i:i + n] += rng.standard_normal(n) * np.exp(-np.arange(n) / (n * 0.3)) * rng.random() ** 1.5
    return bp(o[:int(d * SR)], lo, hi)
def step(kind): # one footfall: heel, slap, ball of the foot, grit (levels tuned until a sound classifier hears "Walk, footsteps")
    d = 0.3; t = T(d); r = lambda v: v * rng.uniform(0.88, 1.12)
    def tap(at, dec, lo, hi, g, att): # noise in a band, quick but not instant
        u = np.maximum(t - at, 0); return norm(bp(noise(d), lo, hi) * np.where(t > at, np.exp(-u / dec) * (1 - np.exp(-u / att)), 0), g)
    if kind == 'hard': x = tap(0, r(.016), 108, 276, r(.46), .0013) + tap(.001, r(.0078), 1200, 1800, r(.24), .0013) + tap(r(.04), r(.021), 338, 3270, r(.125), .0024) + norm(grains(d, 60, 910, 9000), r(.165)) * np.exp(-t / .067)
    elif kind == 'grass': x = tap(0, r(.0275), 69, 280, r(.78), .001) + tap(.001, r(.0216), 519, 2420, r(.35), .001) + tap(r(.04), r(.018), 828, 2670, r(.27), .0011) + norm(grains(d, 120, 1500, 9000), r(.42)) * np.exp(-t / .088)
    elif kind == 'wood': x = tap(0, r(.026), 88, 240, r(.8), .0013) + tap(0, r(.016), 240, 560, r(.5), .0013) + tap(.001, r(.0078), 1000, 1800, r(.2), .0013) + tap(r(.045), r(.02), 300, 2400, r(.16), .0024)
    else: x = tap(0, r(.018), 110, 346, r(.175), .0043) + tap(.004, r(.02), 539, 2600, 1, .007) + tap(r(.07), r(.02), 739, 9000, r(.2), .0062) + norm(grains(d, 200, 900, 8000, (.002, .01)), r(.12)) * np.exp(-t / .1) + bubbles(d, 9, 500, 2600) * .11 * np.exp(-t / .12)
    return fade(norm(x, 0.85), 0.001, 0.08)
def bubbles(d, count, lo, hi, env=lambda u: u):
    o = np.zeros(int(d * SR) + SR)
    for _ in range(count):
        f = lo * (hi / lo) ** rng.random(); tau = (0.003 + 9 / f) * rng.uniform(0.6, 1.4); n = int(tau * 5 * SR); t = np.arange(n) / SR
        i = int(env(rng.random()) * d * SR); o[i:i + n] += np.sin(2 * np.pi * f * (t + 0.2 * t * t / tau)) * np.exp(-t / tau) * np.minimum(1, t / 0.0006) * rng.uniform(0.2, 1)
    return norm(o[:int(d * SR)], 1)
for kind in ('hard', 'grass', 'wood', 'wet'):
    for k in range(3): S[f'st_{kind}{k}'] = step(kind)
def thud(d=0.4, f=70, rattle=0.3):
    t = T(d); return fade(norm(np.sin(2 * np.pi * (f * t + 90 * 0.02 * (1 - np.exp(-t / 0.02)))) * np.exp(-t / 0.07) + norm(lp(noise(d), 700) * np.exp(-t / 0.03), 0.7) + norm(grains(d, 200, 900, 6000), rattle) * np.exp(-t / 0.09), 0.95), 0.001, 0.06)
S['thud1'] = thud(); S['thud2'] = mix(0.55, (thud(0.4, 82, 0.4), 0, 1), (thud(0.3, 95, 0.4), 0.17, 0.55))
S['stomp'] = fade(norm(mix(1.1, (thud(0.9, 36, 0.25), 0, 1), (norm(lp(noise(1.0), 260) * np.exp(-T(1.0) / 0.28), 0.8), 0.01, 1), (norm(grains(1.0, 500, 600, 5000, (0.002, 0.01), lambda u: u ** 2), 0.3), 0.05, 1)), 0.95), 0.001, 0.2)
def whoosh(d, f0, f1, q=0.6, peak=0.45):
    n = int(d * SR); x = rng.standard_normal(n); f = curve([(0, f0), (peak, f1), (1, f0 * 0.8)], n); o = np.zeros(n); z = np.zeros(2)
    for s in range(0, n, 64):
        w = 2 * np.pi * f[s] / SR; al = np.sin(w) / (2 * q * 2); b = np.array([al, 0, -al]) / (1 + al); a = np.array([1, -2 * np.cos(w) / (1 + al), (1 - al) / (1 + al)]); o[s:s + 64], z = lfilter(b, a, x[s:s + 64], zi=z)
    return fade(norm(o * curve([(0, 0), (peak, 1), (1, 0)], n) ** 1.3, 0.8), 0.005, 0.02)
S['jump'] = mix(0.26, (whoosh(0.24, 500, 1700), 0, 0.6), (step('hard'), 0, 0.5))
S['whoosh'] = whoosh(0.5, 400, 1900)
t = T(0.42); S['boing'] = fade(norm(np.sin(2 * np.pi * np.cumsum(130 + 260 * t / 0.42 + 70 * np.exp(-t / 0.2) * np.sin(2 * np.pi * 21 * t)) / SR) * np.exp(-t / 0.13) + 0.35 * np.sin(4 * np.pi * np.cumsum(130 + 260 * t / 0.42 + 70 * np.exp(-t / 0.2) * np.sin(2 * np.pi * 21 * t)) / SR) * np.exp(-t / 0.08), 0.8), 0.002, 0.05)

# ---------- cars ----------
def metal(d, base, count, decay):
    t = T(d); return norm(sum(np.sin(2 * np.pi * base * r * t + rng.random() * 6) * np.exp(-t / (decay * rng.uniform(0.4, 1.3) / r ** 0.5)) * rng.uniform(0.3, 1) for r in rng.uniform(1, 9, count)), 1)
def glass(d, count): # shards tinkling down
    o = np.zeros(int(d * SR) + SR)
    for _ in range(count):
        f = rng.uniform(2800, 8500); n = int(0.05 * SR); tt = np.arange(n) / SR; i = int(rng.random() ** 1.6 * d * SR); o[i:i + n] += np.sin(2 * np.pi * f * tt) * np.exp(-tt / rng.uniform(0.004, 0.014)) * rng.random()
    return norm(o[:int(d * SR)], 1)
S['bump'] = fade(norm(mix(0.5, (thud(0.4, 85, 0.2), 0, 1), (metal(0.4, 210, 14, 0.05), 0, 0.42), (norm(bp(noise(0.12), 500, 3500) * np.exp(-T(0.12) / 0.018), 1), 0, 0.55)), 0.95), 0.001, 0.06)
def boom(d, sub, cut):
    n = int(d * SR); t = T(d); x = rng.standard_normal(n); o = np.zeros(n); z = 0.0; y = np.zeros(1); c = cut * np.exp(-t / (d * 0.16)) + 130
    for s in range(0, n, 128):
        a = np.exp(-2 * np.pi * c[s] / SR); o[s:s + 128], y = lfilter([1 - a], [1, -a], x[s:s + 128], zi=y)
    body = norm(o * np.exp(-t / (d * 0.2)), 1) * (1 + 0.35 * slow(n, 14)); crack = norm(x * np.exp(-t / 0.012), 1)
    low = np.sin(2 * np.pi * np.cumsum(sub * (0.45 + 1.4 * np.exp(-t / 0.07))) / SR) * np.exp(-t / (d * 0.15))
    return np.tanh((body * 1.5 + low * 1.1 + crack * 0.8) * 1.6)
S['boom'] = fade(norm(mix(2.3, (boom(2.2, 46, 4600), 0, 1.15), (metal(1.0, 160, 26, 0.12), 0.02, 0.22), (glass(1.1, 45), 0.2, 0.1), (norm(grains(1.7, 420, 400, 5000, (0.002, 0.02), lambda u: u ** 1.5), 1), 0.25, 0.4), (thud(0.4, 90, 0.4), 0.62, 0.35), (metal(0.5, 340, 10, 0.07), 0.8, 0.16)), 0.95), 0.001, 0.4)
S['blast'] = fade(norm(mix(2.6, (boom(2.5, 40, 4200), 0, 1), (boom(1.6, 60, 3000), 0.13, 0.7), (norm(grains(2.2, 700, 250, 3800, (0.003, 0.03), lambda u: u ** 1.3), 1), 0.2, 0.5), (thud(0.4, 80, 0.4), 0.7, 0.4), (thud(0.4, 66, 0.4), 1.05, 0.35)), 0.95), 0.001, 0.5)
def horn(d):
    t = T(d); x = np.zeros(len(t))
    for f in (398, 401.5, 502, 505):
        for h in range(1, 18): x += np.sin(2 * np.pi * f * h * t + h * h * 0.7) / h ** 0.55
    x = np.tanh(norm(x, 1) * 1.8); return fade(norm(bp(x, 420, 5200, 1), 0.8), 0.012, 0.05)
def street(x, d, g=0.22): # a few slaps off the houses
    o = np.zeros(int(d * SR)); o[:len(x)] += x[:len(o)]
    for k in range(26):
        at = int((0.02 + 0.32 * rng.random() ** 1.2) * SR); y = lp(x, 3200) * g * np.exp(-at / SR / 0.13) * rng.choice([-1, 1]); n = min(len(y), len(o) - at); o[at:at + n] += y[:n]
    return o
S['horn'] = fade(street(mix(0.74, (horn(0.18), 0, 1), (horn(0.46), 0.27, 1)), 1.15), 0.004, 0.2)
def skid(d): # rubber catching and slipping: rough squeals over a rush of grit
    n = int(d * SR); o = np.zeros(n)
    for m, g in ((1, 1), (1.6, 0.9), (2.29, 0.6)):
        ph = 2 * np.pi * np.cumsum(1220 * m * curve([(0, 1.14), (0.3, 1), (1, 0.8)], n) * (1 + 0.08 * slow(n, 198))) / SR
        for h in range(1, 7): o += g * np.sin(h * ph + rng.random() * 6) / h ** 0.83 * (1 + 0.69 * slow(n, 164))
    return fade(norm((norm(o, 1) + norm(bp(noise(d), 912, 7000), 0.46)) * curve([(0, 0), (0.1, 1), (0.6, 0.85), (1, 0)], n), 0.8), 0.004, 0.08)
S['skid'] = fade(street(skid(0.95), 1.3, 0.15), 0.004, 0.2)

# ---------- water, flowers, steam ----------
def splash(d, size, plops):
    n = int(d * SR); t = T(d); o = np.zeros(n)
    for lo, hi, at, dec, g in ((300, 1270, 0, 0.16, 0.84), (400, 2500, 0.033, 0.22, 1), (2500, 11000, 0.036, 0.28, 0.7), (900, 7000, 0.346, 0.2, 0.3)): # thump of the water, the crown going up, the spray, then it falling back
        u = np.maximum(t - at * size, 0); o += norm(bp(noise(d), lo, hi) * (1 - np.exp(-u / (0.0065 * size))) * np.exp(-u / (dec * size)) * (1 + 0.17 * slow(n, 20)), g)
    o += norm(grains(d, int(564 * size), 1200, 9000, (0.002, 0.012), lambda u: 0.1 + 0.9 * u ** 1.2), 0.1) * np.exp(-t / (0.45 * size)); o += bubbles(d, plops, 332, 1660, lambda u: 0.08 + 0.8 * u) * np.exp(-t / (0.5 * size)) * 0.27
    return fade(norm(o, 0.92), 0.001, 0.25)
S['splash1'] = splash(0.95, 0.8, 16); S['splash2'] = splash(1.7, 1.5, 30)
t = T(0.7); S['bloom'] = fade(norm(sum(mix(0.7, (np.sin(2 * np.pi * f * t) * np.exp(-t / 0.13) + 0.25 * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t / 0.04), at, 1)) for f, at in ((1046.5, 0), (1318.5, 0.05), (1568, 0.1), (2093, 0.15))), 0.6) + norm(whoosh(0.7, 2500, 6000), 0.06), 0.001, 0.2)
S['pop'] = fade(norm(np.sin(2 * np.pi * np.cumsum(420 + 900 * np.exp(-(T(0.09) - 0.09) ** 2 / 0.0025)) / SR) * np.exp(-T(0.09) / 0.022), 0.7), 0.001, 0.02)
S['sizzle'] = fade(norm(bp(noise(0.9), 2500, 12000) * (0.8 + 0.2 * np.abs(slow(int(0.9 * SR), 60))) * curve([(0, 0), (0.06, 1), (0.4, 0.55), (1, 0)], int(0.9 * SR)) + norm(grains(0.9, 900, 2000, 12000, (0.0005, 0.003)), 0.25), 0.7), 0.004, 0.2)
# marimba / glockenspiel notes for the little fanfares (C5, played faster or slower)
t = T(0.9); S['note'] = fade(norm(np.sin(2 * np.pi * 523.25 * t) * np.exp(-t / 0.22) + 0.35 * np.sin(2 * np.pi * 523.25 * 3.93 * t) * np.exp(-t / 0.05) + 0.12 * np.sin(2 * np.pi * 523.25 * 9.2 * t) * np.exp(-t / 0.02) + 0.3 * np.sin(2 * np.pi * 1046.5 * t) * np.exp(-t / 0.12), 0.8), 0.001, 0.2)
# birds
def chirp(notes):
    d = max(a + l for a, l, *_ in notes) + 0.05; o = np.zeros(int(d * SR))
    for a, l, f0, f1, w in notes:
        n = int(l * SR); u = np.linspace(0, 1, n); f = f0 + (f1 - f0) * u + w * np.sin(2 * np.pi * 38 * u * l); x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * u) ** 0.8; o[int(a * SR):int(a * SR) + n] += x
    return norm(o, 0.6)
S['bird1'] = chirp([(0, .07, 4200, 3300, 0), (.11, .07, 4300, 3300, 0), (.22, .07, 4200, 3200, 0), (.36, .16, 3000, 4600, 250)])
S['bird2'] = chirp([(0, .05, 5200, 6100, 0), (.08, .05, 5200, 6100, 0), (.16, .05, 5200, 6100, 0), (.24, .05, 5100, 6000, 0), (.32, .05, 5000, 5900, 0)])
S['bird3'] = chirp([(0, .22, 2400, 2900, 60), (.3, .3, 2900, 2200, 90)])

# ---------- loops (exact lengths, seam already blended) ----------
def seamless(x, d, over=0.5): # x is d+over long
    n, m = int(d * SR), int(over * SR); o = x[:n].copy(); u = np.linspace(0, 1, m); o[:m] = o[:m] * np.sqrt(u) + x[n:n + m] * np.sqrt(1 - u); return o
def engine(): # a small car at town speed; levels tuned until a sound classifier hears "Engine", not "Machine gun"
    n = SR; t = np.arange(n) / SR; f = 67; o = np.zeros(n); r = np.random.default_rng(480) # whole cycles per loop
    for h in range(1, 50):
        o += np.sin(2 * np.pi * f * h * t + r.random() * 1.25) / h ** 1.45 * (1 + 0.224 * np.sin(2 * np.pi * 10 * t + h * 1.7))
        if h % 2: o += 0.011 * np.sin(2 * np.pi * f * h * t + r.random() * 6) / h ** 1.45
    x = np.tile(np.tanh(norm(o, 1) * 1.66), 3); x = hp(lp(x, 835, 1), 150) + 0.36 * bp(x, 500, 3200, 1); tyres = seamless(bp(noise(3.6), 350, 1500, 1) + 0.25 * bp(noise(3.6), 1500, 6000, 1), 3.0) # what you mostly hear of a passing car
    return norm(norm(np.tile(x[n:2 * n], 3), 0.42) + norm(tyres, 1) * np.tile(1 + 0.15 * np.sin(2 * np.pi * f * t), 3), 0.8)
LOOP = {'engine': engine(), 'panM': S.pop('panM'), 'panF': S.pop('panF')}
def sea():
    d, ov = 9.0, 1.5; n = int((d + ov) * SR); t = np.arange(n) / SR; o = np.zeros(n)
    for at, per, g in ((0, 9.0, 1), (4.1, 9.0, 0.75)): # two overlapping breakers per loop: swell, crash, long hissing run-out
        u = ((t - at) % per) / per; env = np.where(u < 0.28, (u / 0.28) ** 2.2, np.exp(-(u - 0.28) / 0.17)); br = np.where(u < 0.28, u / 0.28, np.exp(-(u - 0.28) / 0.35))
        o += g * env * (lp(rng.standard_normal(n), 500) * 2.2 + bp(rng.standard_normal(n), 500, 2500) * 0.9 * br + hp(rng.standard_normal(n), 2500) * 0.35 * br)
    return norm(seamless(o + lp(rng.standard_normal(n), 220) * 0.6, d, ov), 0.8)
LOOP['sea'] = sea()

# ---------- one long file ----------
# last touch: phones have tiny speakers, so the thuds and booms get their weight from the middle, and voices some edge
EQ = {**{k: (0.35, 1, 1.5) for k in ('bump', 'thud1', 'thud2')}, 'boom': (0.4, 2.6, 1.3), 'blast': (0.45, 2.4, 1.2), 'stomp': (0.6, 1.6, 1), **{k: (0.55, 1, 1.5) for k in S if k.startswith('st_')},
      **{k: (0.5, 1, 2.2) for k in S if k not in CRY and (k[:3] in ('ugh', 'gro') or k[:2] in ('ye', 'um', 'yo'))}}
def finish(name, x):
    if name in EQ: x = eq(x, *EQ[name])
    return np.tanh(norm(x, 1.5)) if name in ('boom', 'blast', 'stomp', 'thud1', 'thud2', 'bump') else x
gap, at, out, table = 0.12, 0.35, [], {}
click = np.zeros(int(at * SR)); i = int(0.1 * SR); click[i:i + 20] = 0.95; out.append(click)  # a tick at exactly 0.1 s: shows how far the mp3 decoder shifted things
for name, x in [*S.items(), *LOOP.items()]:
    x = norm(np.nan_to_num(finish(name, x)), 0.92); loop = name in LOOP; d = len(x) / SR
    if loop: x = np.concatenate([x[-int(0.06 * SR):], x, x[:int(0.06 * SR)]]); at += 0.06   # run on past both ends so the coder sees no edge
    table[name] = [round(at, 5), round(d, 5)]
    out.append(x); out.append(np.zeros(int(gap * SR))); at += len(x) / SR - (0.06 if loop else 0) + int(gap * SR) / SR
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2'); w = wave.open(f'{OUT}/{name}.wav', 'wb'); w.setparams((1, 2, SR, 0, 'NONE', '')); w.writeframes(pcm.tobytes()); w.close()
pcm = (np.clip(np.concatenate(out), -1, 1) * 32767).astype('<i2'); w = wave.open(f'{OUT}/_all.wav', 'wb'); w.setparams((1, 2, SR, 0, 'NONE', '')); w.writeframes(pcm.tobytes()); w.close()
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', f'{OUT}/_all.wav', '-c:a', 'libmp3lame', '-b:a', '96k', '-map_metadata', '-1', f'{ROOT}/sfx.mp3'], check=True)
open(f'{ROOT}/sfx.js', 'w').write('// made by tools/sfx.py: where each sound sits in sfx.mp3 (start, length in seconds)\nexport default ' + json.dumps(table, separators=(',', ':')).replace('],', '],\n') + ';\n')
print(len(table), 'sounds', round(len(pcm) / SR, 1), 's', os.path.getsize(f'{ROOT}/sfx.mp3') // 1024, 'KB')
