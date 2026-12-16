import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { motionSvgRuntimeSource, renderMotionComponentSvg } from '../src/motion-svg-renderer.js';

describe('offline motion runtime', () => {
  it('matches preview on forward and backward seeks, including caption gaps', () => {
    const ids = ['ChapterMarker', 'CaptionHighlight', 'ProgressRing'];
    const runtime = motionSvgRuntimeSource(ids);
    for (const frame of [0, 15, 30, 90, 150, 15]) {
      for (const componentId of ids) {
        const input = { componentId, frame, width: 1200, height: 200,
          props: { fps: 30, chapters: '开始;0;2|结束;2;5', lines: '0|1|第一句\n2|4|第二句', value: '75%' } };
        expect(runInNewContext(`${runtime};renderMotionComponentSvg(input)`, { input })).toBe(renderMotionComponentSvg(input));
      }
    }
    const caption = (frame: number) => renderMotionComponentSvg({componentId: 'CaptionHighlight', frame, props: {lines: '0|1|第一句\n2|4|第二句'}});
    expect(caption(15)).toContain('第一句');
    expect(caption(30)).not.toContain('第一句');
    expect(caption(90)).toContain('第二句');
    expect(caption(150)).not.toContain('第二句');
  });

  it('renders changing geometry rather than a fixed SVG frame', () => {
    const input = { componentId: 'ProgressRing', props: {value: '75%'} };
    expect(renderMotionComponentSvg({...input, frame: 1})).not.toBe(renderMotionComponentSvg({...input, frame: 30}));
  });
});
