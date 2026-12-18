// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { ArtifactStore } from "../packages/server/src/artifact-store.js";
import { ProjectStore, type PanelHandle } from "../packages/server/src/project-store.js";
import { startDesktopProject } from "../bin/cutpilot-runtime/server/desktop-entry.mjs";

const roots: string[] = [];
const handles: Array<{ close: () => Promise<void> }> = [];
const uiDir = path.resolve("packages/ui/dist");
const packagedDemoDir = path.resolve("bin/cutpilot-runtime/demo/50fx-showcase");

async function temporaryProjectDir(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "cutpilot-desktop-"));
  roots.push(root);
  return path.join(root, "project");
}

async function assertHealthyProject(handle: PanelHandle, expectedDir: string): Promise<void> {
  const healthResponse = await fetch(new URL("/healthz", handle.runtime.url));
  assert.equal(healthResponse.status, 200);
  const healthBody = await healthResponse.text();
  assert.ok(healthResponse.headers.get("content-type")?.startsWith("application/json"), `health returned ${healthResponse.status}: ${healthBody.slice(0, 120)}`);
  const health = JSON.parse(healthBody) as { projectDir: string };
  assert.equal(path.resolve(health.projectDir), path.resolve(expectedDir));
  const [projectResponse, artifactResponse] = await Promise.all([
    fetch(new URL("/api/project", handle.runtime.url)),
    fetch(new URL("/api/artifact", handle.runtime.url)),
  ]);
  assert.equal(projectResponse.headers.get("content-type")?.startsWith("application/json"), true, `project endpoint returned ${projectResponse.status} ${projectResponse.headers.get("content-type")}`);
  assert.equal(artifactResponse.headers.get("content-type")?.startsWith("application/json"), true, `artifact endpoint returned ${artifactResponse.status} ${artifactResponse.headers.get("content-type")}`);
}

afterEach(async () => {
  await Promise.all(handles.splice(0).map(async (handle) => handle.close()));
  await Promise.all(roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })));
});

test("desktop create makes a blank, loadable Kanvis project and artifact", async () => {
  const projectDir = await temporaryProjectDir();
  await mkdir(projectDir);
  const handle = await startDesktopProject(projectDir, "create", uiDir);
  handles.push(handle);

  const project = await ProjectStore.open(projectDir).then((store) => store.load());
  const resolved = await new ArtifactStore(projectDir).load();
  assert.ok(resolved);
  assert.equal(project.scenes.length, 0);
  assert.equal(project.captions.length, 0);
  assert.equal(project.tracks.length, 0);
  assert.equal(project.audio.length, 0);
  assert.equal(resolved.artifact.editableLayers.length, 0);
  assert.equal(resolved.artifact.canvas?.durationFrames, 900);
  await assertHealthyProject(handle, projectDir);
});

test("desktop create refuses to modify a non-empty directory", async () => {
  const projectDir = await temporaryProjectDir();
  await mkdir(projectDir);
  const existingFile = path.join(projectDir, "keep.txt");
  await writeFile(existingFile, "keep me", { flag: "wx" });
  await assert.rejects(startDesktopProject(projectDir, "create", uiDir), /空文件夹/);
  assert.equal(await readFile(existingFile, "utf8"), "keep me");
  await assert.rejects(readFile(path.join(projectDir, "visualhyper.project.json")));
  await assert.rejects(readFile(path.join(projectDir, "visualhyper.artifact.json")));
});

test("desktop open loads an existing Kanvis project without changing its project JSON", async () => {
  const projectDir = await temporaryProjectDir();
  await mkdir(projectDir);
  const store = await ProjectStore.open(projectDir);
  await store.create({ title: "Existing project" });
  const projectFile = path.join(projectDir, "visualhyper.project.json");
  const before = await readFile(projectFile, "utf8");
  const handle = await startDesktopProject(projectDir, "open", uiDir);
  handles.push(handle);
  const reused = await startDesktopProject(projectDir, "open", uiDir);
  assert.equal(reused.reused, true);
  assert.equal(reused.runtime.instanceId, handle.runtime.instanceId);
  await assertHealthyProject(handle, projectDir);
  assert.equal(await readFile(projectFile, "utf8"), before);
});

test("desktop open launches the packaged original 50FX demo project", async () => {
  const projectDir = await temporaryProjectDir();
  await cp(packagedDemoDir, projectDir, { recursive: true });
  const projectFile = path.join(projectDir, "visualhyper.project.json");
  const artifactFile = path.join(projectDir, "visualhyper.artifact.json");
  const projectBefore = await readFile(projectFile, "utf8");
  const artifactBefore = await readFile(artifactFile, "utf8");
  const handle = await startDesktopProject(projectDir, "open", uiDir);
  handles.push(handle);
  await assertHealthyProject(handle, projectDir);
  const project = await fetch(new URL("/api/project", handle.runtime.url)).then((response) => response.json()) as { projectId: string };
  assert.equal(project.projectId, "project-kanvis-50fx-showcase-20261202");
  const artifact = await new ArtifactStore(projectDir).load();
  assert.ok(artifact);
  assert.ok(artifact.artifact.editableLayers.length > 0);
  assert.equal(await readFile(projectFile, "utf8"), projectBefore);
  assert.equal(await readFile(artifactFile, "utf8"), artifactBefore);
});

test("desktop open rejects an invalid folder without creating project files", async () => {
  const projectDir = await temporaryProjectDir();
  await mkdir(projectDir);
  const existingFile = path.join(projectDir, "keep.txt");
  await writeFile(existingFile, "keep me", { flag: "wx" });
  await assert.rejects(startDesktopProject(projectDir, "open", uiDir), /visualhyper\.project\.json/);
  assert.equal(await readFile(existingFile, "utf8"), "keep me");
  await assert.rejects(readFile(path.join(projectDir, "visualhyper.project.json")));
});
