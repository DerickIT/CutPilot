import { Easing, interpolate } from 'remotion';

const rise = Easing.bezier(0.2, 0.65, 0.25, 1);
const draw = Easing.bezier(0.45, 0, 0.2, 1);
const ramp = (frame, start, end, easing) => interpolate(frame, [start, end], [0, 1], {
  extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing,
});

// All layers settle within the first third, including in a nine-frame scene.
// Rows follow the plate in reading order, then lift away before the plate exits.
export function chapterMotion(frame, frames, fps, row = null) {
  const budget = Math.floor((frames - 1) / 3);
  const enterFrames = Math.min(Math.round(fps * 0.55), budget);
  const exitFrames = Math.min(Math.round(fps * 0.36), budget);
  const remaining = frames - 1 - frame;
  if (row !== null) {
    const delay = (row + 1) * 0.12;
    const enter = ramp(frame, delay * enterFrames, enterFrames, rise);
    const exit = ramp(remaining, 0, exitFrames * (1 - delay / 2), draw);
    return { opacity: enter * exit, offset: 14 * (1 - enter) - 8 * (1 - exit) };
  }
  const enter = ramp(frame, 0, enterFrames, rise);
  const exit = ramp(remaining, 0, exitFrames, rise);
  return {
    opacity: enter * exit,
    offset: 18 * (1 - enter) - 10 * (1 - exit),
    rule: ramp(frame, 0, enterFrames, draw) * exit,
  };
}

// Emphasize the actual comparison and quantities, not an inferred keyword.
// Keep the literal approved text (including signs, separators and spaces).
export function chapterRuns(text) {
  return text.split(/([+−-]?\d+(?:[.,]\d+)*[%％]?\p{M}*|[≠≈≤≥=]\p{M}*)/u)
    .map((value, i) => ({ value, accent: i % 2 === 1 })).filter(({ value }) => value);
}

const closing = /^[、。，：；！？）》」』】”’…,.!?;:%％)\]]/u;
const opening = /[（《「『【“‘(\[￥¥$+−-]$/u;
const clause = /[、。，：；！？,!?;:]$/u;

// Prefer complete clauses and words. If a single token exceeds the entire
// safe width even at the smallest size, only then allow a grapheme break.
function breakpoints(text) {
  const words = new Set(Array.from(new Intl.Segmenter('zh-CN', { granularity: 'word' })
    .segment(text), ({ index }) => index));
  const points = [];
  for (const { index } of new Intl.Segmenter('zh-CN').segment(text)) {
    if (!index) continue;
    const before = text.slice(0, index).trimEnd();
    const after = text.slice(index).trimStart();
    const emergency = opening.test(before) || closing.test(after) ||
      (/\d[.,]?$/u.test(before) && /^\d/u.test(after));
    const penalty = emergency ? 10 : clause.test(before) ? -0.18 : words.has(index) ? 0 : 0.18;
    points.push({ index, penalty, emergency });
  }
  return [...points, { index: text.length, penalty: 0 }];
}

function fitRows(text, points, maxLines, maxWidth, measure) {
  let candidates = new Map([[0, { rows: [], cost: 0, widest: 0 }]]);
  const widths = new Map();
  for (let line = 1; line <= maxLines; line++) {
    const next = new Map();
    for (const [start, prev] of candidates) {
      for (const { index, penalty } of points) {
        if (index <= start) continue;
        const row = text.slice(start, index).trim();
        if (!row) continue;
        if (!widths.has(row)) widths.set(row, measure(row));
        const length = widths.get(row);
        if (length > maxWidth) break;
        const cost = prev.cost + (1 - length / maxWidth) ** 2 + penalty;
        if (cost < (next.get(index)?.cost ?? Infinity)) {
          next.set(index, { rows: [...prev.rows, row], cost, widest: Math.max(prev.widest, length) });
        }
      }
    }
    if (next.has(text.length)) return next.get(text.length);
    candidates = next;
  }
}

export function chapterLayout(title, width, height, measure) {
  const portrait = height > width;
  const margin = Math.ceil(width * 0.08);
  const top = Math.ceil(height * (portrait ? 0.12 : 0.13));
  const padding = portrait ? 36 : 42;
  const insetY = portrait ? 26 : 30;
  const header = portrait ? 26 : 30;
  const maxWidth = width - 2 * (margin + padding) - 4;
  const maxLines = portrait ? 3 : 2;
  const text = title.trim();
  const points = breakpoints(text);
  for (const breaks of [points.filter((p) => !p.emergency), points]) {
    let best;
    for (let size = portrait ? 84 : 96; size >= 44; size -= 4) {
      const fit = fitRows(text, breaks, maxLines, maxWidth, (row) => measure(row, size));
      if (!fit) continue;
      // Trade at most one size step for fewer lines or a natural clause break.
      if (best && best.layout.rows.length <= fit.rows.length && best.cost <= fit.cost + 0.08) break;
      const lineHeight = Math.ceil(size * (portrait ? 1.36 : 1.29));
      const plateWidth = Math.ceil(fit.widest) + 2 * padding + 4;
      const layout = { left: portrait ? Math.round((width - plateWidth) / 2) : margin,
        top, padding, insetY, header, size, lineHeight, rows: fit.rows, width: plateWidth,
        height: fit.rows.length * lineHeight + 2 * insetY + header };
      if (best || fit.rows.length === 1) return layout;
      best = { layout, cost: fit.cost };
    }
    if (best) return best.layout;
  }
  throw new Error('Chapter title does not fit the safe area');
}
