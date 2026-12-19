import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { renderSegment } from '../src/render/index.mjs';

// Explicit local paths opt into the media integration test; no discovery,
// installation, network access or user footage is needed.
const { CUTPILOT_TEST_BROWSER: browserExecutable, CUTPILOT_TEST_FONT: fontPath } = process.env;
if (browserExecutable || fontPath) {
  test('offline Edge/Chromium: cancel, reuse the bundle, decode and inspect Chinese ProRes alpha', async (t) => {
    assert.ok(browserExecutable && fontPath, 'Set both CUTPILOT_TEST_BROWSER and CUTPILOT_TEST_FONT');
    const outputRoot = await mkdtemp(join(tmpdir(), 'cutpilot-离线-'));
    t.after(() => rm(outputRoot, { recursive: true, force: true }));
    const runtime = { browserExecutable, fontPath, outputRoot };
    const scene = { scene_id: 'scene_test', template_id: 'chapter-title@1', width: 1920, height: 1080,
      fps: 30, duration_frames: 150, props: { title: '降价 30% ≠ 降到原价的 30%' },
      output_path: join(outputRoot, '标题.mov') };
    const controller = new AbortController();
    await assert.rejects(renderSegment(scene, { ...runtime, signal: controller.signal,
      onProgress: (event) => { if (event.rendered_frames >= 2) controller.abort(); },
    }), { code: 'E_CANCELLED' });
    assert.deepEqual(await readdir(outputRoot), []);

    for (const [width, height, title] of [[1920, 1080, scene.props.title],
      [1080, 1920, '怎样讲清楚一个复杂问题？从听众已经知道的事情开始，再解释陌生的概念。']]) {
      const output_path = join(outputRoot, `标题-${width}.mov`);
      const events = [];
      const result = await renderSegment({ ...scene, width, height, output_path, props: { title } },
        { ...runtime, onProgress: (event) => events.push(event) });
      assert.equal(result.rendered_frames, 150);
      assert.equal(events.at(-1).rendered_frames, 150);
      assert.ok(events.some((e) => e.rendered_frames > 0 && e.rendered_frames < 150));
      assert.ok(events.every((e, i) => e.total_frames === 150 && (!i || e.rendered_frames >= events[i - 1].rendered_frames)));
      const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', output_path]));
      assert.equal(streams.length, 1);
      const [stream] = streams;
      assert.equal(stream.codec_name, 'prores');
      assert.equal(stream.profile, '4444');
      assert.match(stream.pix_fmt, /^yuva444p/);
      assert.equal(stream.width, width);
      assert.equal(stream.height, height);
      assert.equal(stream.r_frame_rate, '30/1');
      assert.equal(Number(stream.nb_frames), 150);
      assert.equal(Number(stream.duration), 5);
      const frames = [0, 4, 18, 75, 137, 145, 149];
      const select = frames.map((frame) => `eq(n,${frame})`).join('+');
      const size = width * height;
      const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', output_path, '-vf',
        `select='${select}',alphaextract,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'],
      { maxBuffer: size * frames.length + 1024 });
      assert.equal(pixels.length, size * frames.length);
      for (const [i, frame] of frames.entries()) {
        const alpha = pixels.subarray(i * size, (i + 1) * size);
        if (frame === 0 || frame === 149) assert.ok(alpha.every((a) => a === 0));
        else {
          assert.ok(alpha.some((a) => a > 0 && a < 255));
          const holding = frame >= 18 && frame <= 137;
          assert.equal(alpha.includes(255), holding);
          if (holding) {
            const middle = pixels.subarray(3 * size, 4 * size);
            assert.ok(alpha.equals(middle), `unstable hold at frame ${frame}`);
            // Fully opaque glyphs form one horizontal band per line, plus a
            // much thinner accent rule. A missing row cannot pass as a plate.
            const bands = [];
            for (let y = 0; y < height; y++) {
              if (!alpha.subarray(y * width, (y + 1) * width).includes(255)) continue;
              if (!bands.length || y - bands.at(-1).end > 8) bands.push({ start: y });
              bands.at(-1).end = y;
            }
            assert.equal(bands.filter(({ start, end }) => end - start > 30).length, width === 1920 ? 1 : 3);
          }
          assert.ok(alpha.every((a, p) => !a || (p % width >= 80 && p % width < width - 80 &&
            p >= 100 * width && p < 0.7 * size)));
        }
      }
      t.diagnostic(`${width}x${height}: ${events.length} callbacks, 150 frames, ${stream.pix_fmt}, alpha and safety margins checked`);
    }
  });
}
