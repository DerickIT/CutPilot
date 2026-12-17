import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  markerStoreFileSchema,
  normalizeMarkers,
  removeTimelineMarker,
  timelineMarkerSchema,
  upsertTimelineMarker,
  type TimelineMarker,
} from "@visualhyper/core";

import { assertPathInside } from "./paths.js";

export class MarkerStore {
  readonly projectDir: string;
  readonly markersFile: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(projectDir: string) {
    this.projectDir = path.resolve(projectDir);
    this.markersFile = assertPathInside(this.projectDir, path.join(this.projectDir, ".visualhyper", "markers.json"));
  }

  private enqueue<T>(op: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.catch(() => undefined).then(op);
    this.writeQueue = next;
    return next;
  }

  async load(): Promise<TimelineMarker[]> {
    try {
      const raw = await readFile(this.markersFile, "utf8");
      return normalizeMarkers(markerStoreFileSchema.parse(JSON.parse(raw)).markers);
    } catch {
      return [];
    }
  }

  private async writeNow(markers: TimelineMarker[]): Promise<TimelineMarker[]> {
    const normalized = normalizeMarkers(markers);
    const payload = markerStoreFileSchema.parse({ schemaVersion: "1", markers: normalized });
    await mkdir(path.dirname(this.markersFile), { recursive: true });
    const temp = `${this.markersFile}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    try {
      await rename(temp, this.markersFile);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
    return normalized;
  }

  async upsert(markerInput: TimelineMarker): Promise<TimelineMarker[]> {
    const marker = timelineMarkerSchema.parse(markerInput);
    return this.enqueue(async () => this.writeNow(upsertTimelineMarker(await this.load(), marker)));
  }

  async remove(id: string): Promise<TimelineMarker[]> {
    return this.enqueue(async () => this.writeNow(removeTimelineMarker(await this.load(), id)));
  }

  async replaceAll(markersInput: TimelineMarker[]): Promise<TimelineMarker[]> {
    const validated = markersInput.map((item) => timelineMarkerSchema.parse(item));
    return this.enqueue(async () => this.writeNow(validated));
  }
}
