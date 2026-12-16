import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { MarkerStore } from "../src/marker-store.js";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("MarkerStore", () => {
  it("persists, sorts, updates, and removes markers atomically", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "kanvis-markers-"));
    tempDirs.push(dir);
    const store = new MarkerStore(dir);

    expect(await store.load()).toEqual([]);

    await store.upsert({ id: "m2", frame: 150, color: "blue", name: "第二段", createdAt: "2026-12-04T00:00:00.000Z" });
    const list = await store.upsert({ id: "m1", frame: 30, color: "red", name: "开头钩子", createdAt: "2026-12-04T00:00:00.000Z" });
    expect(list.map((m) => m.id)).toEqual(["m1", "m2"]);

    const loaded = await store.load();
    expect(loaded).toHaveLength(2);
    expect(loaded[0]?.name).toBe("开头钩子");

    const afterRemove = await store.remove("m1");
    expect(afterRemove.map((m) => m.id)).toEqual(["m2"]);
  });
});
