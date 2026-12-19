import { Easing, interpolate } from 'remotion';

// The frame clock is local to one scene; even the shortest (9-frame) scene
// has a readable hold and fully transparent first and last frames.
export function chapterMotion(frame, frames, fps) {
  const edge = Math.min(Math.round(fps * 0.5), Math.floor((frames - 1) / 3));
  const remaining = frames - 1 - frame;
  const ramp = (n) => interpolate(n, [0, edge], [0, 1], {
    extrapolateLeft: 'clamp', extrapolateRight: 'clamp',
    easing: Easing.bezier(0.22, 0.7, 0.23, 1),
  });
  const enter = ramp(frame);
  const exit = ramp(remaining);
  return {
    opacity: enter * exit,
    offset: 32 * (1 - enter) - 18 * (1 - exit),
    rule: ramp(frame * 0.8) * exit,
  };
}

const closing = /^[、。，：；！？）》」』】”’…,.!?;:%％)\]]/u;
const opening = /[（《「『【“‘(\[]$/u;

// Prefer word boundaries. Keep decimal numbers, percentages and closing marks
// together; a long unbroken word may be split only between graphemes.
function breakpoints(text) {
  const words = new Set(Array.from(new Intl.Segmenter('zh-CN', { granularity: 'word' })
    .segment(text), ({ index }) => index));
  const points = [];
  for (const { index } of new Intl.Segmenter('zh-CN').segment(text)) {
    const before = text.slice(0, index);
    const after = text.slice(index);
    if (opening.test(before.trimEnd()) || closing.test(after.trimStart()) ||
        (/\d[.,]?$/u.test(before) && /^\d/u.test(after))) continue;
    points.push({ index, penalty: words.has(index) ? 0 : 0.12 });
  }
  return [...points, { index: text.length, penalty: 0 }];
}

export function chapterLayout(title, width, height, measure) {
  const portrait = height > width;
  const left = Math.ceil(width * 0.08);
  const top = Math.ceil(height * (portrait ? 0.16 : 0.13));
  const padding = 36;
  const maxWidth = width - 2 * (left + padding) - 4;
  const maxLines = portrait ? 3 : 2;
  const text = title.trim();
  const points = breakpoints(text);
  for (let size = portrait ? 84 : 96; size >= 44; size -= 4) {
    // Minimize line count first, then raggedness and broken words. Measure
    // complete runs with the same font and weight used for browser painting.
    let candidates = new Map([[0, { rows: [], cost: 0, widest: 0 }]]);
    for (let line = 1; line <= maxLines; line++) {
      const next = new Map();
      for (const [start, prev] of candidates) {
        for (const { index, penalty } of points) {
          if (index <= start) continue;
          const row = text.slice(start, index).trim();
          if (!row) continue;
          const length = measure(row, size);
          if (length > maxWidth) break;
          const cost = prev.cost + (1 - length / maxWidth) ** 2 + penalty;
          if (cost < (next.get(index)?.cost ?? Infinity)) {
            next.set(index, { rows: [...prev.rows, row], cost, widest: Math.max(prev.widest, length) });
          }
        }
      }
      const fit = next.get(text.length);
      if (fit) {
        const lineHeight = Math.ceil(size * 1.32);
        return { left, top, padding, size, lineHeight, rows: fit.rows,
          width: Math.ceil(fit.widest) + 2 * padding + 4,
          height: fit.rows.length * lineHeight + 2 * padding };
      }
      candidates = next;
    }
  }
  throw new Error('Chapter title does not fit the safe area');
}
