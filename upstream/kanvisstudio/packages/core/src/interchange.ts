import type { EditableLayer, VisualArtifact } from "./artifact.js";
import type { TimelineMarker } from "./markers.js";
import type { VisualHyperProject } from "./model.js";

function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtmlAttr(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function fcpxmlTime(frames: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps));
  const safeFrames = Math.max(0, Math.round(frames));
  if (safeFrames === 0) return "0s";
  return `${safeFrames * 100}/${safeFps * 100}s`;
}

function toPosixFileUri(projectDir: string, relativePath: string): string {
  const base = projectDir.replaceAll("\\", "/").replace(/\/+$/, "");
  const rel = relativePath.replaceAll("\\", "/").replace(/^\/+/, "");
  const joined = `${base}/${rel}`;
  const normalized = joined.startsWith("/") ? joined : `/${joined}`;
  return `file://${encodeURI(normalized)}`;
}

function sec(frames: number, fps: number): string {
  const safeFps = Math.max(1, fps);
  return Number((Math.max(0, frames) / safeFps).toFixed(3)).toString();
}

/**
 * Export Kanvis Studio artifact + project to Final Cut Pro XML (FCPXML 1.9),
 * compatible with Final Cut Pro, DaVinci Resolve, Premiere Pro, and JianYing Pro.
 */
export function exportArtifactToFcpxml(input: {
  artifact: VisualArtifact;
  project: VisualHyperProject;
  projectDir: string;
  markers?: TimelineMarker[] | undefined;
}): string {
  const { artifact, project, projectDir, markers = [] } = input;
  const canvas = artifact.canvas ?? {
    width: project.settings.width ?? 1920,
    height: project.settings.height ?? 1080,
    fps: project.settings.fps ?? 30,
    durationFrames: Math.max(30, Math.round((project.settings.durationMs ?? 10_000) / 1000 * (project.settings.fps ?? 30))),
  };
  const fps = Math.max(1, Math.round(canvas.fps));
  const totalFrames = Math.max(1, Math.round(canvas.durationFrames));
  const formatId = "r1";
  const activeLayers = artifact.editableLayers.filter((l) => !l.deleted);

  const assetResources: string[] = [];
  const assetIdMap = new Map<string, string>();
  project.assets.forEach((asset, index) => {
    const resId = `r${index + 2}`;
    assetIdMap.set(asset.id, resId);
    const assetFrames = asset.durationMs ? Math.max(1, Math.round((asset.durationMs / 1000) * fps)) : totalFrames;
    const hasVideo = asset.kind === "video" || asset.kind === "image" ? "1" : "0";
    const hasAudio = asset.kind === "audio" || asset.kind === "video" ? "1" : "0";
    const srcUri = toPosixFileUri(projectDir, asset.relativePath);
    assetResources.push(
      `    <asset id="${resId}" name="${escapeXml(asset.name)}" start="0s" duration="${fcpxmlTime(assetFrames, fps)}" hasVideo="${hasVideo}" hasAudio="${hasAudio}" format="${formatId}">\n` +
      `      <media-rep kind="original-media" src="${escapeXml(srcUri)}"/>\n` +
      `    </asset>`,
    );
  });

  const effectResId = `r${project.assets.length + 2}`;
  const titleEffectResource = `    <effect id="${effectResId}" name="Basic Title" uid=".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti"/>`;

  const connectedClips: string[] = [];
  activeLayers.forEach((layer, idx) => {
    const lane = idx + 1;
    const offset = fcpxmlTime(layer.startFrame, fps);
    const duration = fcpxmlTime(layer.durationFrames, fps);
    const start = fcpxmlTime(layer.mediaStartFrame ?? 0, fps);
    const disabledAttr = layer.visible ? "" : ' enabled="0"';
    const layerName = escapeXml(layer.name ?? layer.id);

    if (layer.assetId && assetIdMap.has(layer.assetId)) {
      const ref = assetIdMap.get(layer.assetId)!;
      const audioRole = layer.kind === "audio" ? ' role="dialogue"' : "";
      connectedClips.push(
        `            <asset-clip ref="${ref}" lane="${lane}" offset="${offset}" name="${layerName}" start="${start}" duration="${duration}"${audioRole}${disabledAttr}/>`,
      );
      return;
    }

    if (layer.kind === "text" || layer.kind === "motion-component" || layer.kind === "motion-graphic") {
      const displayText = layer.text ?? layer.name ?? layer.id;
      connectedClips.push(
        `            <title ref="${effectResId}" lane="${lane}" offset="${offset}" name="${layerName}" start="0s" duration="${duration}"${disabledAttr}>\n` +
        `              <text><text-style ref="ts${idx + 1}">${escapeXml(displayText)}</text-style></text>\n` +
        `              <text-style-def id="ts${idx + 1}"><text-style font="Helvetica" fontSize="${Math.round(layer.textStyle?.fontSize ?? 48)}" fontColor="1 1 1 1"/></text-style-def>\n` +
        `            </title>`,
      );
    }
  });

  const captionNodes = project.captions.map((caption, idx) => {
    const startFrame = Math.max(0, Math.round((caption.startMs / 1000) * fps));
    const durFrames = Math.max(1, Math.round(((caption.endMs - caption.startMs) / 1000) * fps));
    return (
      `            <title ref="${effectResId}" lane="-1" offset="${fcpxmlTime(startFrame, fps)}" name="${escapeXml(`Caption ${idx + 1}`)}" start="0s" duration="${fcpxmlTime(durFrames, fps)}">\n` +
      `              <text><text-style ref="cap${idx + 1}">${escapeXml(caption.text)}</text-style></text>\n` +
      `              <text-style-def id="cap${idx + 1}"><text-style font="Helvetica" fontSize="42" fontColor="1 1 1 1" alignment="center"/></text-style-def>\n` +
      `            </title>`
    );
  });

  const markerNodes = markers.map((marker) =>
    `            <marker start="${fcpxmlTime(marker.frame, fps)}" duration="${fcpxmlTime(1, fps)}" value="${escapeXml(marker.name || `Marker (${sec(marker.frame, fps)}s)`)}" note="${escapeXml(marker.color)}"/>`,
  );

  const projectTitle = escapeXml(project.metadata.title || artifact.artifactId);
  const frameDur = `100/${fps * 100}s`;

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE fcpxml>`,
    `<fcpxml version="1.9">`,
    `  <resources>`,
    `    <format id="${formatId}" name="FFVideoFormat${canvas.width}x${canvas.height}p${fps}" frameDuration="${frameDur}" width="${canvas.width}" height="${canvas.height}"/>`,
    ...assetResources,
    titleEffectResource,
    `  </resources>`,
    `  <library>`,
    `    <event name="Kanvis Studio Export">`,
    `      <project name="${projectTitle}">`,
    `        <sequence format="${formatId}" duration="${fcpxmlTime(totalFrames, fps)}" tcStart="0s" tcFormat="NDF">`,
    `          <spine>`,
    `            <gap name="Kanvis Timeline" offset="0s" start="0s" duration="${fcpxmlTime(totalFrames, fps)}">`,
    ...connectedClips,
    ...captionNodes,
    ...markerNodes,
    `            </gap>`,
    `          </spine>`,
    `        </sequence>`,
    `      </project>`,
    `    </event>`,
    `  </library>`,
    `</fcpxml>`,
    ``,
  ].join("\n");
}

function buildInlineOverrides(layer: EditableLayer): string {
  const entries: Array<Record<string, unknown>> = [];
  const style: Record<string, string | number> = {};
  if (layer.opacity !== 1) style.opacity = layer.opacity;
  if (layer.borderRadius) style.borderRadius = layer.borderRadius;
  if (layer.textStyle?.color) style.color = layer.textStyle.color;
  if (layer.textStyle?.fontFamily) style.fontFamily = layer.textStyle.fontFamily;
  if (layer.textStyle?.fontSize) style.fontSize = `${layer.textStyle.fontSize}px`;
  if (layer.textStyle?.fontWeight) style.fontWeight = layer.textStyle.fontWeight;
  if (layer.textStyle?.textAlign) style.textAlign = layer.textStyle.textAlign;

  if (layer.text !== undefined || Object.keys(style).length > 0) {
    entries.push({
      at: `#${layer.id}`,
      ...(layer.text !== undefined ? { text: layer.text } : {}),
      ...(Object.keys(style).length > 0 ? { style } : {}),
    });
  }
  return entries.length ? ` overrides='${escapeHtmlAttr(JSON.stringify(entries))}'` : "";
}

/**
 * Export Kanvis Studio timeline to an OpenFilm-protocol compatible film.html document
 * so external AI coding agents and OpenFilm-compatible tools can inspect and continue editing.
 */
export function exportArtifactToOpenFilmHtml(input: {
  artifact: VisualArtifact;
  project: VisualHyperProject;
}): string {
  const { artifact, project } = input;
  const canvas = artifact.canvas ?? { width: 1920, height: 1080, fps: 30, durationFrames: 300 };
  const fps = Math.max(1, canvas.fps);
  const assetMap = new Map(project.assets.map((a) => [a.id, a]));
  const activeLayers = artifact.editableLayers
    .filter((l) => !l.deleted)
    .sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id));

  // Pack non-overlapping layers into <section> tracks (matching OpenFilm SPEC §1)
  const tracks: EditableLayer[][] = [];
  for (const layer of activeLayers) {
    const lane = tracks.find((candidate) => {
      const last = candidate[candidate.length - 1];
      return !last || last.startFrame + last.durationFrames <= layer.startFrame;
    });
    if (lane) lane.push(layer);
    else tracks.push([layer]);
  }

  const sections = tracks.map((trackLayers) => {
    const items = trackLayers.map((layer) => {
      const atSec = sec(layer.startFrame, fps);
      const inSec = sec(layer.mediaStartFrame ?? 0, fps);
      const outSec = sec((layer.mediaStartFrame ?? 0) + layer.durationFrames, fps);
      const disabledAttr = layer.visible ? "" : " disabled";
      const posStyle = `left: ${Math.round(layer.x)}px; top: ${Math.round(layer.y)}px; width: ${Math.round(layer.width)}px; height: ${Math.round(layer.height)}px${Math.abs(layer.rotation) > 0.001 ? `; rotate: ${layer.rotation}deg` : ""}${layer.borderRadius ? `; border-radius: ${layer.borderRadius}` : ""}`;
      const asset = layer.assetId ? assetMap.get(layer.assetId) : undefined;

      if (asset?.kind === "audio" || layer.kind === "audio") {
        const src = asset?.relativePath ?? `assets/${layer.id}.mp3`;
        return `  <audio id="${escapeHtmlAttr(layer.id)}" src="${escapeHtmlAttr(src)}#t=${inSec},${outSec}" at="${atSec}"${disabledAttr}></audio>`;
      }
      if (asset?.kind === "video" || layer.kind === "video") {
        const src = asset?.relativePath ?? `assets/${layer.id}.mp4`;
        return `  <video id="${escapeHtmlAttr(layer.id)}" src="${escapeHtmlAttr(src)}#t=${inSec},${outSec}" at="${atSec}" style="${escapeHtmlAttr(posStyle)}"${disabledAttr}></video>`;
      }
      if (asset?.kind === "image" || layer.kind === "image") {
        const src = asset?.relativePath ?? `assets/${layer.id}.png`;
        return `  <img id="${escapeHtmlAttr(layer.id)}" src="${escapeHtmlAttr(src)}#t=0,${sec(layer.durationFrames, fps)}" at="${atSec}" style="${escapeHtmlAttr(posStyle)}"${disabledAttr}>`;
      }
      const sceneSrc = `${artifact.projectDir}/index.html#t=0,${sec(layer.durationFrames, fps)}`;
      return `  <iframe id="${escapeHtmlAttr(layer.id)}" src="${escapeHtmlAttr(sceneSrc)}" at="${atSec}" style="${escapeHtmlAttr(posStyle)}"${buildInlineOverrides(layer)}${disabledAttr}></iframe>`;
    });
    return `<section>\n${items.join("\n")}\n</section>`;
  });

  if (project.captions.length > 0) {
    sections.push(`<section>\n  <track kind="captions" src="captions.vtt" srclang="zh-CN" label="Captions" default>\n</section>`);
  }

  return [
    `<!doctype html>`,
    `<html>`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=${canvas.width}, height=${canvas.height}">`,
    `<title>${escapeXml(project.metadata.title || artifact.artifactId)}</title>`,
    `</head>`,
    `<body>`,
    ...sections,
    `</body>`,
    `</html>`,
    ``,
  ].join("\n");
}
