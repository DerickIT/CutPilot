import { Call } from '@wailsio/runtime';

export type Project = {
  id: string;
  name: string;
  source_path: string;
  source_hash: string;
  duration_ms: number;
  width: number;
  height: number;
  created_at: string;
  missing_source: boolean;
};
export type Media = Pick<Project, 'duration_ms' | 'width' | 'height'> & {
  token: string;
  filename: string;
  warnings: string[];
};
export type RuntimeItem = { name: string; available: boolean; detail: string };

// Only fixed Go service names are visible here. A web page cannot supply a source path.
export async function listProjects(): Promise<Project[]> {
  return Call.ByName('cutpilot/internal/app.ProjectService.List');
}
export async function pickVideo(): Promise<Media | null> {
  return Call.ByName('cutpilot/internal/app.ProjectService.PickVideo');
}
export async function createProject(token: string, name: string): Promise<Project> {
  return Call.ByName('cutpilot/internal/app.ProjectService.CreateFromVideo', token, name);
}
export async function openPreview(projectID: string): Promise<string> {
  return Call.ByName('cutpilot/internal/app.PreviewService.Open', projectID);
}
export async function closePreview(url: string): Promise<void> {
  return Call.ByName('cutpilot/internal/app.PreviewService.Close', url);
}
export async function openOutputPreview(projectID: string, runID: string): Promise<string> {
  return Call.ByName('cutpilot/internal/app.PreviewService.OpenOutput', projectID, runID);
}
export async function runtimeStatus(): Promise<RuntimeItem[]> {
  return Call.ByName('cutpilot/internal/app.SettingsService.RuntimeStatus');
}
