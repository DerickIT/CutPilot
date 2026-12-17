import type { EditableLayer } from "@visualhyper/core";

import { packTimelineLanes } from "./components/ArtifactTimeline";

export type ShowcaseTrackDef = {
  id: string;
  label: string;
  accent: string;
};

export type ShowcaseClip = {
  clipId: string;
  trackId: string;
  startFrame: number;
  durationFrames: number;
};

export type PackedShowcaseTrack<T extends ShowcaseClip> = ShowcaseTrackDef & {
  clips: T[];
};

export function pickMainVideoId(
  layers: EditableLayer[],
  canvasW: number,
  canvasH: number,
  totalFrames: number,
): string | undefined {
  const videos = layers.filter((layer) => layer.kind === "video" && !layer.deleted);
  const overlayName = /pip|画中画|broll|前景|抠像|fg_|inset/i;
  const heroes = videos.filter((layer) => {
    const name = `${layer.id} ${layer.name ?? ""}`;
    if (overlayName.test(name)) return false;
    return layer.width >= canvasW * 0.88 && layer.height >= canvasH * 0.88;
  });
  const ranked = (heroes.length ? heroes : videos).sort(
    (a, b) => b.durationFrames - a.durationFrames || a.startFrame - b.startFrame,
  );
  return ranked[0]?.id;
}

export function classifyShowcaseTrack(
  layer: EditableLayer,
  mainVideoId: string | undefined,
): string {
  if (layer.kind === "video") return layer.id === mainVideoId ? "V1" : "V2";
  if (layer.kind === "audio") {
    return /bgm|music|音乐/i.test(`${layer.id} ${layer.name ?? ""}`) ? "A2" : "A1";
  }
  if (layer.kind === "caption" || layer.kind === "text") return "T1";
  if (layer.kind === "motion-component") return "M2";
  return "M1";
}

export function packShowcaseTracks<T extends ShowcaseClip>(
  steps: T[],
  defs: readonly ShowcaseTrackDef[],
): PackedShowcaseTrack<T>[] {
  return defs.flatMap((track) => {
    const clips = steps.filter((step) => step.trackId === track.id);
    const lanes = packTimelineLanes(clips);
    if (lanes.length === 0) return [{ ...track, clips: [] }];
    return lanes.map((lane, idx) => ({
      id: idx === 0 ? track.id : `${track.id}-${idx + 1}`,
      label: idx === 0 ? track.label : `${track.label} ${idx + 1}`,
      accent: track.accent,
      clips: lane,
    }));
  });
}
