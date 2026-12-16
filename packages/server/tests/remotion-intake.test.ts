// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { inspectRemotionProject } from "../src/remotion-intake.js";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });

describe("Remotion import intake", () => {
  it("inspects pure compositions without executing source", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "kanvis-remotion-intake-"));
    directories.push(root);
    await writeFile(path.join(root, "package.json"), JSON.stringify({ dependencies: { remotion: "4.0.540" } }));
    await writeFile(path.join(root, "Root.tsx"), '<Composition id="Intro" component={Intro} durationInFrames={90} fps={30} width={1080} height={1920} />');
    const inspection = await inspectRemotionProject(root);
    expect(inspection).toMatchObject({ level: "native", canRegister: true, packageVersion: "4.0.540", components: [{ id: "Intro", durationInFrames: 90, fps: 30, width: 1080, height: 1920 }] });
  });

  it("routes stateful or timer-based sources away from native conversion", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "kanvis-remotion-intake-"));
    directories.push(root);
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src", "Video.tsx"), 'const Demo = () => { const [value, setValue] = useState(0); setInterval(() => setValue(1), 10); return value; };');
    const inspection = await inspectRemotionProject(root);
    expect(inspection.level).toBe("media");
    expect(inspection.blockers.join(" ")).toMatch(/状态钩子/);
  });

  it("extracts the MCS manifest and timeline without evaluating TSX", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "kanvis-remotion-protocol-"));
    directories.push(root);
    await writeFile(path.join(root, "motion.tsx"), `
      export const MOTION_COMPONENTS=[{id:"MetricFocus",name:"核心数字",component:MetricFocus,durationInFrames:100,bounds:{x:10,y:20,width:420,height:300},defaultPosition:{x:30,y:40,scale:1},defaultProps:{title:"指标",value:"87%"},propsSchema:{title:{type:"text",label:"标题"},value:{type:"text",label:"数值"}}}];
      export const MOTION_TIMELINE=[{componentId:"MetricFocus",startFrame:12,durationInFrames:88,position:{x:5,y:6,scale:.8},props:{value:"92%"}}];
    `);
    const inspection = await inspectRemotionProject(root);
    expect(inspection.protocolComponents[0]).toMatchObject({ id: "MetricFocus", durationInFrames: 100, bounds: { x: 10, y: 20, width: 420, height: 300 }, defaultProps: { title: "指标", value: "87%" } });
    expect(inspection.protocolTimeline[0]).toMatchObject({ componentId: "MetricFocus", startFrame: 12, durationInFrames: 88, position: { x: 5, y: 6, scale: .8 }, props: { value: "92%" } });
  });
});
