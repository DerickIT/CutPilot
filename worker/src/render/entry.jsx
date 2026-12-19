import React, { useEffect, useState } from 'react';
import { AbsoluteFill, Composition, registerRoot, staticFile, useCurrentFrame,
  useDelayRender, useVideoConfig } from 'remotion';
import { chapterLayout, chapterMotion } from './chapter.mjs';

const family = 'CutPilotChapter';
const weight = 750;

async function prepareLayout(title, width, height) {
  const face = new FontFace(family, `url("${staticFile('chapter.ttf')}")`, { weight: '100 900' });
  document.fonts.add(await face.load());
  const context = document.createElement('canvas').getContext('2d');
  return chapterLayout(title, width, height, (row, size) => {
    context.font = `${weight} ${size}px ${family}`;
    return context.measureText(row).width;
  });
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
  return (
    <AbsoluteFill style={{ backgroundColor: 'transparent' }}>
      <div lang="zh-CN" style={{
        position: 'absolute', left: layout.left, top: layout.top, opacity,
        translate: `0px ${offset}px`, width: layout.width, height: layout.height,
        padding: layout.padding, boxSizing: 'border-box', borderRadius: '0 18px 18px 18px',
        backgroundColor: 'rgba(13, 23, 40, 0.88)', color: '#fbfcff',
        font: `${weight} ${layout.size}px/${layout.lineHeight}px ${family}`,
        whiteSpace: 'pre', fontSynthesis: 'none',
      }}>
        <div style={{ position: 'absolute', top: 0, left: 0, height: 9,
          width: Math.min(168, layout.width * 0.4) * rule, backgroundColor: '#65efd1' }} />
        {layout.rows.map((line, i) => <div key={i}>{line}</div>)}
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
