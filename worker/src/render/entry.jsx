import React, { useEffect, useState } from 'react';
import { AbsoluteFill, Composition, registerRoot, staticFile, useCurrentFrame,
  useDelayRender, useVideoConfig } from 'remotion';
import { chapterLayout, chapterMotion, chapterRuns } from './chapter.mjs';

const family = 'CutPilotChapter';
const weight = 720;
const accentWeight = 820;

async function prepareLayout(title, width, height) {
  const face = new FontFace(family, `url("${staticFile('chapter.ttf')}")`, { weight: '100 900' });
  document.fonts.add(await face.load());
  const context = document.createElement('canvas').getContext('2d');
  return chapterLayout(title, width, height, (row, size) => chapterRuns(row).reduce((total, run) => {
    context.font = `${run.accent ? accentWeight : weight} ${size}px ${family}`;
    return total + context.measureText(run.value).width;
  }, 0));
}

function ChapterTitle({ title }) {
  const { width, height, fps, durationInFrames } = useVideoConfig();
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [handle] = useState(() => delayRender('Load local chapter typeface'));
  const [layout, setLayout] = useState(null);
  useEffect(() => {
    let current = true;
    prepareLayout(title, width, height).then((result) => {
      if (!current) return;
      setLayout(result);
      continueRender(handle);
    }).catch(() => cancelRender(new Error('Chapter font or layout unavailable')));
    return () => { current = false; };
  }, [title, width, height, handle, continueRender, cancelRender]);

  const frame = useCurrentFrame();
  if (!layout) return null;
  const { opacity, offset, rule } = chapterMotion(frame, durationInFrames, fps);
  const portrait = height > width;
  const ruleWidth = Math.min(layout.size * 1.7, layout.width - 2 * layout.padding);
  return (
    <AbsoluteFill style={{ backgroundColor: 'transparent' }}>
      <div lang="zh-CN" style={{
        position: 'absolute', left: layout.left, top: layout.top, opacity,
        translate: `0px ${offset}px`, width: layout.width, height: layout.height,
        padding: `${layout.insetY}px ${layout.padding}px`, boxSizing: 'border-box',
        borderRadius: portrait ? 28 : '8px 26px 26px 8px',
        background: 'linear-gradient(112deg, rgba(7, 34, 44, 0.94), rgba(12, 20, 39, 0.85))',
        boxShadow: 'inset 0 0 0 2px rgba(206, 246, 243, 0.18)',
        color: '#fafcff', textAlign: portrait ? 'center' : 'left',
        font: `${weight} ${layout.size}px/${layout.lineHeight}px ${family}`,
        whiteSpace: 'pre', fontSynthesis: 'none',
      }}>
        <div style={{ height: layout.header, display: 'flex', justifyContent: portrait ? 'center' : 'start' }}>
          <div style={{ width: ruleWidth, height: 7, borderRadius: 4,
            scale: `${rule} 1`, transformOrigin: portrait ? 'center' : 'left',
            background: 'linear-gradient(90deg, #85f6d1, #52cedc)' }} />
        </div>
        {layout.rows.map((line, i) => {
          const row = chapterMotion(frame, durationInFrames, fps, i);
          return <div key={i} style={{ opacity: row.opacity, translate: `0px ${row.offset}px` }}>
            {chapterRuns(line).map(({ value, accent }, j) => accent
              ? <span key={j} style={{ color: '#83f6d5', fontWeight: accentWeight }}>{value}</span>
              : value)}
          </div>;
        })}
      </div>
    </AbsoluteFill>
  );
}

function Root() {
  return <Composition id="ChapterTitle" component={ChapterTitle} fps={30}
    defaultProps={{ title: '章节标题', width: 1920, height: 1080, durationInFrames: 150 }}
    calculateMetadata={({ props }) => ({
      width: props.width, height: props.height, durationInFrames: props.durationInFrames,
    })} />;
}

registerRoot(Root);
