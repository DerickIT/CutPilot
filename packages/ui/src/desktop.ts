import { CreateProject, OpenDemo, OpenProject } from "../../../frontend/bindings/main/example.com/cutpilot/desktop.js";

export function isWailsDesktop(): boolean {
  return typeof window !== "undefined" && (window.location.hostname === "wails.localhost" || new URLSearchParams(window.location.search).get("desktop") === "1");
}


export async function openDesktopProject(): Promise<void> {
  if (!isWailsDesktop()) throw new Error("系统目录选择器仅可在 Windows 桌面客户端中使用。");
  await OpenProject();
}

export async function createDesktopProject(): Promise<void> {
  if (!isWailsDesktop()) throw new Error("系统目录选择器仅可在 Windows 桌面客户端中使用。");
  await CreateProject();
}

export async function openDesktopDemo(): Promise<void> {
  if (!isWailsDesktop()) throw new Error("内置演示只能在 Windows 桌面客户端中使用。");
  await OpenDemo();
}
