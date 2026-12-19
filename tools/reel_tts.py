# Makes the TTS narration for the "in this town" reel (Korean, Google voice), sped up a little.
# usage: python3 tools/reel_tts.py <out-dir>   -> <out-dir>/l<N>.wav and lines.json (durations)
import json, subprocess, sys, os
from gtts import gTTS
LINES = [
    '이 마을에서는...',
    '모두가 말끝에 줴줴이야를 붙여요.',
    '주민한테 오줌을 싸면, 발작하면서 도망가요.',
    '운전자한테 싸면... 차가 폭발해요.',
    '화단에 오줌을 주면, 꽃이 피어나요.',
    '그리고 이장님은... 오줌을 정말 좋아해요.',
    '이 마을의 이름은... 골든마을.',
]
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
durs = []
for i, t in enumerate(LINES):
    mp3, wav = f'{out}/l{i}.mp3', f'{out}/l{i}.wav'
    gTTS(t, lang='ko').save(mp3)
    # a touch faster, trimmed silence at both ends
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', mp3, '-af',
                    'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,atempo=1.18',
                    '-ar', '44100', '-ac', '2', wav], check=True)
    d = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]))
    durs.append({'text': t, 'dur': d})
json.dump(durs, open(f'{out}/lines.json', 'w'), ensure_ascii=False, indent=1)
print(json.dumps(durs, ensure_ascii=False))
