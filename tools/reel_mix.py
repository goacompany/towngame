# Stitches the reel: frames + TTS narration at its timeline positions + a soft, slightly eerie pad underneath.
# usage: python3 tools/reel_mix.py <tts-dir> <frames-dir> <out.mp4>
import json, subprocess, sys
tts, frames, out = sys.argv[1:4]
tl = json.load(open(f'{frames}/timeline.json'))
fps, dur = tl['fps'], tl['frames'] / tl['fps']
# pad: A minor -> F major, two bars each, slow swell, with a gentle tremolo
pad = ('0.05*(sin(2*PI*110*t)+0.7*sin(2*PI*164.81*t)+0.5*sin(2*PI*220*t)+0.35*sin(2*PI*261.63*t))*(1+0.25*sin(2*PI*0.5*t))*lt(mod(t,8),4)'
       '+0.05*(sin(2*PI*87.31*t)+0.7*sin(2*PI*130.81*t)+0.5*sin(2*PI*174.61*t)+0.35*sin(2*PI*220*t))*(1+0.25*sin(2*PI*0.5*t))*gte(mod(t,8),4)')
cmd = ['ffmpeg', '-loglevel', 'error', '-y', '-framerate', str(fps), '-i', f'{frames}/%05d.jpg',
       '-f', 'lavfi', '-i', f"aevalsrc='{pad}':s=44100:d={dur:.2f}"]
filt, labels = [], []
for k, l in enumerate(tl['lines']):
    cmd += ['-i', f"{tts}/l{l['line']}.wav"]
    ms = int(l['at'] * 1000)
    filt.append(f"[{k + 2}:a]adelay={ms}|{ms},volume=1.6[n{k}]"); labels.append(f'[n{k}]')
filt.append(f"[1:a]lowpass=f=900,afade=t=in:d=1.5,afade=t=out:st={dur - 1.2:.2f}:d=1.2,volume=0.55[m]")
filt.append(f"[m]{''.join(labels)}amix=inputs={len(labels) + 1}:normalize=0:duration=first,alimiter=limit=0.95[a]")
filt.append(f"[0:v]fade=t=in:d=0.25,fade=t=out:st={dur - 0.6:.2f}:d=0.6[v]")
cmd += ['-filter_complex', ';'.join(filt), '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-t', f'{dur:.2f}', out]
subprocess.run(cmd, check=True)
print('ok', out, round(dur, 2))
