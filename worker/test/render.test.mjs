import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chapterLayout, chapterMotion, chapterRuns } from '../src/render/chapter.mjs';
import { checkGlyphs } from '../src/render/font.mjs';
import { renderSegment, segmentProgress, validateSegment } from '../src/render/index.mjs';

const scene = {
  scene_id: 'scene_intro', template_id: 'chapter-title@1', width: 1920, height: 1080,
  fps: 30, duration_frames: 150, output_path: join(tmpdir(), 'overlay.mov'),
  props: { title: '降价 30% ≠ 降到原价的 30%' },
};

test('chapter validates the approved Go segment, not arbitrary composition or props', () => {
  validateSegment(scene);
  validateSegment({ ...scene, width: 1080, height: 1920, props: { title: '章'.repeat(40) } });
  for (const patch of [{ scene_id: 'intro' }, { template_id: 'external' }, { fps: 24 }, { width: 1080 },
    { duration_frames: 8 }, { duration_frames: 451 }, { duration_frames: 60.5 }, { url: 'x' },
    { props: { title: '正文', src: 'x' } }, ...[' ', '字'.repeat(41), 'www.test', '\u200f正文', 'alert(1)',
      'file:x', '标题\n换行', 'C:\\movie.mp4', '<a>', 'https://invalid.test'].map((title) => ({ props: { title } }))]) {
    assert.throws(() => validateSegment({ ...scene, ...patch }), { code: 'E_SCHEMA_INVALID' });
  }
});

test('frame clock has transparent endpoints, a stable hold, and reversible seeking', () => {
  for (const count of [9, 10, 66, 150, 450]) {
    const states = Array.from({ length: count }, (_, n) => chapterMotion(n, count, 30));
    assert.equal(states[0].opacity, 0);
    assert.equal(states.at(-1).opacity, 0);
    assert.ok(states[1].opacity > 0 && states[1].opacity < 1);
    assert.ok(states.at(-2).opacity > 0 && states.at(-2).opacity < 1);
    assert.deepEqual(states[Math.floor(count / 2)], { opacity: 1, offset: 0, rule: 1 });
    for (let i = count - 1; i >= 0; i--) assert.deepEqual(chapterMotion(i, count, 30), states[i]);
  }
});

test('staggered rows settle together and every frame stays within the reserved motion inset', () => {
  for (const count of [9, 10, 28, 66, 150, 450]) {
    for (let i = 0; i < count; i++) {
      const plate = chapterMotion(i, count, 30);
      const rows = [0, 1, 2].map((row) => chapterMotion(i, count, 30, row));
      for (const row of rows) {
        assert.ok(plate.offset + row.offset >= -18 && plate.offset + row.offset <= 32);
        assert.ok(row.opacity >= 0 && row.opacity <= 1);
        if (i === 0 || i === count - 1) assert.equal(row.opacity, 0);
        if (i >= Math.floor(count / 3) && i < count - Math.floor(count / 3)) {
          assert.deepEqual(row, { opacity: 1, offset: 0 });
        }
      }
      if (i === 1) assert.ok(rows[0].opacity >= rows[2].opacity);
      if (count >= 66 && i === 5) assert.ok(rows[0].opacity > rows[1].opacity && rows[1].opacity > rows[2].opacity);
    }
  }
});

test('numeric emphasis preserves the approved text, comparison and signs', () => {
  const text = '从 −12.5% 到 +1,200.25％ ≠ 全部增长';
  const runs = chapterRuns(text);
  assert.equal(runs.map((r) => r.value).join(''), text);
  assert.deepEqual(runs.filter((r) => r.accent).map((r) => r.value), ['−12.5%', '+1,200.25％', '≠']);
  assert.deepEqual(chapterRuns('不要猜测重点'), [{ value: '不要猜测重点', accent: false }]);
});

test('clause-aware wrapping, compact near-fit titles and emergency grapheme breaks', () => {
  const measure = (text, size) => [...text].length * size;
  const compact = chapterLayout('章'.repeat(10), 1080, 1920, measure);
  assert.equal(compact.rows.length, 1);
  assert.equal(compact.size, 80);
  assert.ok(Math.abs(compact.left * 2 + compact.width - 1080) <= 1);
  const clause = chapterLayout('先提出一个问题，再试着让大家一起去思考', 1920, 1080, measure);
  assert.equal(clause.rows[0], '先提出一个问题，');
  for (const text of ['9'.repeat(40), '？'.repeat(40), '汉\u0301'.repeat(20)]) {
    const rows = chapterLayout(text, 1080, 1920, measure).rows;
    assert.equal(rows.join(''), text);
    assert.ok(rows.every((row) => !/^\p{M}/u.test(row)));
  }
});

test('measured Chinese rows preserve punctuation, numbers and subtitle clearance in both presets', () => {
  const measure = (text, size) => [...text].reduce((width, char) => width + (/^[ -~]$/.test(char) ? 0.6 : 1) * size, 0);
  for (const [w, h] of [[1080, 1920], [1920, 1080]]) {
    for (const title of ['章'.repeat(40), '《第一章》：降价 30.5% 并非降到原价的 30.5%，请注意区别！', '先想清楚，再动手']) {
      const layout = chapterLayout(title, w, h, measure);
      assert.equal(layout.rows.join('').replaceAll(' ', ''), title.replaceAll(' ', ''));
      assert.ok(layout.left >= 80 && layout.left + layout.width <= w - 80);
      assert.ok(layout.top - 18 >= 100 && layout.top + layout.height + 32 <= h * 0.7);
      for (const row of layout.rows) {
        assert.doesNotMatch(row, /^[，！。：》%]|《$/);
        assert.ok(measure(row, layout.size) <= layout.width - 2 * layout.padding);
      }
      if (title.includes('%')) assert.equal(layout.rows.filter((row) => row.includes('30.5%')).join('').match(/30\.5%/g).length, 2);
    }
  }
});

test('missing or unsupported font maps fail instead of using system fallback', () => {
  assert.throws(() => checkGlyphs(Buffer.alloc(64), '章'));
  const font = Buffer.alloc(68);
  font.writeUInt32BE(0x10000); font.writeUInt16BE(1, 4);
  font.write('cmap', 12); font.writeUInt32BE(28, 20);
  font.writeUInt16BE(1, 30); font.writeUInt32BE(12, 36);
  font.writeUInt16BE(12, 40); font.writeUInt32BE(1, 52);
  font.writeUInt32BE(0x7ae0, 56); font.writeUInt32BE(0x7ae0, 60); font.writeUInt32BE(1, 64);
  checkGlyphs(font, '章');
  assert.throws(() => checkGlyphs(font, '章节'), /glyphs/);
});

test('progress waits for onStart and keeps actual frames separate from SDK encoding progress', () => {
  const seen = [];
  const progress = segmentProgress(scene, (event) => seen.push(event));
  const update = (renderedFrames, encodedFrames, stitchStage = 'encoding') =>
    progress.onProgress({ renderedFrames, encodedFrames, stitchStage, progress: 1 });
  update(0, 0);
  assert.equal(seen.length, 0);
  assert.throws(() => progress.onStart({ frameCount: 149 }), /length/);
  progress.onStart({ frameCount: 150 });
  update(67, 20); update(67, 20); update(12, 10); update(151, 25);
  assert.throws(() => progress.result(), /Incomplete/);
  update(150, 120); update(150, 121, 'muxing');
  assert.deepEqual(seen.map((event) => event.rendered_frames), [0, 67, 150, 150]);
  assert.equal(seen.at(-1).stitch_stage, 'muxing');
  assert.equal(seen.at(-1).encoded_frames, 121);
  assert.equal(progress.result().total_frames, 150);
});

test('offline adapter refuses traversal, overwrite, missing browser and pre-cancelled jobs', async (t) => {
  const outputRoot = await mkdtemp(join(tmpdir(), 'render-test-'));
  t.after(() => rm(outputRoot, { recursive: true, force: true }));
  const output_path = join(outputRoot, '标题.mov');
  for (const path of ['relative.mov', join(outputRoot, 'sub', 'x.mov'), join(outputRoot, 'x.mp4'),
    join(outputRoot, 'foo:bar.mov'), `${outputRoot}/sub/../x.mov`]) {
    await assert.rejects(renderSegment({ ...scene, output_path: path }, { outputRoot }), { code: 'E_PATH_FORBIDDEN' });
  }
  await assert.rejects(renderSegment({ ...scene, output_path }, { outputRoot }), { code: 'E_RENDER_FAILED' });
  await assert.rejects(renderSegment(scene, { outputRoot, signal: AbortSignal.abort() }), { code: 'E_CANCELLED' });
  await writeFile(output_path, 'original');
  await assert.rejects(renderSegment({ ...scene, output_path }, { outputRoot }), { code: 'E_PATH_FORBIDDEN' });
  assert.equal(await readFile(output_path, 'utf8'), 'original');
});
