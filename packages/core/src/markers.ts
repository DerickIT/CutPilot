import { z } from "zod";

export const MARKER_COLORS = ["blue", "green", "yellow", "orange", "red", "purple"] as const;
export type MarkerColor = (typeof MARKER_COLORS)[number];

export const MARKER_PAINT: Record<MarkerColor, string> = {
  blue: "#4c8dff",
  green: "#3fbf6f",
  yellow: "#e8c547",
  orange: "#f08a3c",
  red: "#e5484d",
  purple: "#a57cf0",
};

export const MARKERS_MAX = 500;

export const timelineMarkerSchema = z.object({
  id: z.string().min(1).max(128),
  frame: z.number().int().nonnegative(),
  color: z.enum(MARKER_COLORS).default("yellow"),
  name: z.string().max(120).optional(),
  layerId: z.string().min(1).max(128).optional(),
  createdAt: z.string().datetime(),
}).strict();

export type TimelineMarker = z.infer<typeof timelineMarkerSchema>;

export const markerStoreFileSchema = z.object({
  schemaVersion: z.literal("1").default("1"),
  markers: z.array(timelineMarkerSchema).max(MARKERS_MAX).default([]),
}).strict();

export type MarkerStoreFile = z.infer<typeof markerStoreFileSchema>;

export function normalizeMarkers(markers: TimelineMarker[]): TimelineMarker[] {
  const seen = new Set<string>();
  const out: TimelineMarker[] = [];
  for (const marker of markers) {
    if (seen.has(marker.id)) continue;
    seen.add(marker.id);
    out.push(marker);
    if (out.length >= MARKERS_MAX) break;
  }
  return out.sort((a, b) => a.frame - b.frame || a.id.localeCompare(b.id));
}

export function upsertTimelineMarker(markers: TimelineMarker[], next: TimelineMarker): TimelineMarker[] {
  const filtered = markers.filter((m) => m.id !== next.id);
  return normalizeMarkers([...filtered, next]);
}

export function removeTimelineMarker(markers: TimelineMarker[], id: string): TimelineMarker[] {
  return markers.filter((m) => m.id !== id);
}
