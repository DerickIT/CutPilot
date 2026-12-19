"""Run `python -I spikes/media/verify.py` with trusted developer FFmpeg tools on PATH.

Synthetic 5 s media only. No Remotion, speech, cloud, UI or installer coverage.
Each run gets a fresh directory below evidence/foundation/media/.
"""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile


EVIDENCE = Path(__file__).resolve().parents[2] / 'evidence' / 'foundation' / 'media'


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def main():
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix='synthetic-', dir=EVIDENCE))
    print('Evidence:', work, flush=True)
    tools = {name: shutil.which(name) for name in ('ffmpeg', 'ffprobe')}
    check(all(tools.values()), f'Missing developer tools: {tools}')

    def run(name, *args):
        argv = [tools[name], *args]
        with (work / 'commands.log').open('a', encoding='utf-8') as log:
            print(json.dumps(argv), file=log, flush=True)
            proc = subprocess.run(argv, cwd=work, stdin=subprocess.DEVNULL,
                                  capture_output=True, timeout=60, encoding='utf-8', errors='replace')
            print(proc.stdout, proc.stderr, f'exit={proc.returncode}', sep='\n', file=log)
        proc.check_returncode()
        return proc.stdout

    def encode(*args):
        return run('ffmpeg', '-nostdin', '-n', '-hide_banner', '-nostats', *args)

    def probe(name, media):
        result = run('ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', media)
        (work / f'ffprobe-{name}.json').write_text(result, encoding='utf-8')
        return json.loads(result)['streams']

    for name in tools:
        run(name, '-version')
        run(name, '-hide_banner', '-L')
    encode('-f', 'lavfi', '-i', 'color=c=0x204060:s=640x360:r=30:d=5',
           '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=5',
           '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', 'synthetic.mp4')
    before = sha(work / 'synthetic.mp4')
    source = probe('input', 'synthetic.mp4')
    check([s['codec_name'] for s in source] == ['h264', 'aac'], 'Invalid generated input')
    encode('-i', 'synthetic.mp4', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'flac', 'mono.flac')
    audio = probe('mono', 'mono.flac')[0]
    check((audio['codec_name'], audio['channels'], audio['sample_rate']) == ('flac', 1, '16000'),
          'FLAC extraction failed')

    # A red rectangle with fully transparent padding. Not a Remotion composition.
    encode('-f', 'lavfi', '-i', 'color=c=red:s=100x60:r=30:d=2,format=rgba,pad=320:180:40:40:black@0',
           '-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le', 'alpha.mov')
    alpha = probe('alpha', 'alpha.mov')[0]
    check(alpha['codec_name'] == 'prores' and alpha['pix_fmt'].startswith('yuva444')
          and int(alpha['nb_frames']) == 60, 'Unexpected ProRes alpha format')
    (work / 'captions.ass').write_text('''[Script Info]
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,32,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,20,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:05.00,Default,,0,0,0,,合成测试 SYNTHETIC
''', encoding='utf-8')
    (work / 'compose.txt').write_text(
        "[0:v]ass=captions.ass[base];[1:v]setpts=PTS+1/TB[fg];"
        "[base][fg]overlay=eof_action=pass:enable='gte(t,1)*lt(t,3)'[out]", encoding='ascii')
    tmp = 'output.partial.mp4'
    progress = encode('-i', 'synthetic.mp4', '-i', 'alpha.mov', '-/filter_complex', 'compose.txt',
                      '-map', '[out]', '-map', '0:a:0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                      '-c:a', 'copy', '-progress', 'pipe:1', tmp)
    check('out_time_us=' in progress and 'progress=end' in progress, 'Missing progress')
    video, sound = probe('output', tmp)
    check((video['codec_name'], video['width'], video['height'], video['avg_frame_rate'],
           video['nb_frames'], sound['codec_name']) == ('h264', 640, 360, '30/1', '150', 'aac'),
          'Invalid output streams')
    check(abs(float(video['duration']) - float(sound['duration'])) <= 1 / 30, 'A/V duration drift')
    for media, pcm in [('synthetic.mp4', 'input.pcm'), (tmp, 'output.pcm')]:
        encode('-i', media, '-vn', '-f', 's16le', pcm)
    pcm_hash = sha(work / 'input.pcm')
    check(sha(work / 'output.pcm') == pcm_hash and any((work / 'input.pcm').read_bytes()),
          'Decoded audio changed or silent')

    for phase, seconds in [('before', '0.5'), ('during', '2'), ('after', '4')]:
        encode('-ss', seconds, '-i', tmp, '-frames:v', '1', '-update', '1', f'{phase}.ppm')
        header, size, peak, rgb = (work / f'{phase}.ppm').read_bytes().split(b'\n', 3)
        check((header, size, peak) == (b'P6', b'640 360', b'255'), 'Invalid sample frame')
        for x, y in [(20, 20), (80, 80)]:
            i = 3 * (y * 640 + x)
            expected = (255, 0, 0) if phase == 'during' and x == 80 else (32, 64, 96)
            check(all(abs(a - b) < 15 for a, b in zip(rgb[i:i+3], expected, strict=True)),
                  f'Alpha/timing mismatch at {phase} ({x},{y})')
        check(sum(v > 210 for v in rgb[280*640*3:]) > 500, f'Missing subtitle pixels at {phase}')
    check(sha(work / 'synthetic.mp4') == before, 'Source changed')
    (work / tmp).rename(work / 'output.mp4')
    result = {'scope': 'PASS synthetic FFmpeg only, developer PATH, system fonts',
              'tool_sha256': {k: sha(Path(v)) for k, v in tools.items()},
              'source_sha256_before': before, 'source_sha256_after': sha(work / 'synthetic.mp4'),
              'decoded_audio_sha256': pcm_hash, 'output_sha256': sha(work / 'output.mp4')}
    (work / 'result.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
