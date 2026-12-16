import { describe, expect, it } from "vitest";

import {
  KANVIS_CONSULT_URL,
  KANVIS_COURSE_URL,
  KANVIS_ENTERPRISE_URL,
  KANVIS_HOMEPAGE_URL,
  KANVIS_PERSONAL_SYSTEM_URL,
  KANVIS_WORKFLOWS_URL,
} from "./website";

describe("Kanvis website integration", () => {
  it("uses the current public site", () => {
    const home = new URL(KANVIS_HOMEPAGE_URL);
    expect(home.origin).toBe("https://kanvis-chen.github.io");
    expect(home.pathname).toBe("/kanvis-site/");
  });

  it("opens each workbench path on the matching official page", () => {
    const routed = [
      [KANVIS_WORKFLOWS_URL, "#skills", "workflows"],
      [KANVIS_COURSE_URL, "#courses", "courses"],
      [KANVIS_PERSONAL_SYSTEM_URL, "#service/tier1980", "personal_system"],
      [KANVIS_ENTERPRISE_URL, "#service/srv-b2b", "enterprise"],
      [KANVIS_CONSULT_URL, "#service/srv-consult", "consult"],
    ] as const;

    for (const [value, hash, content] of routed) {
      const url = new URL(value);
      expect(url.pathname).toBe("/kanvis-site/");
      expect(url.hash).toBe(hash);
      expect(url.searchParams.get("utm_source")).toBe("kanvis_studio");
      expect(url.searchParams.get("utm_content")).toBe(content);
    }
  });
});
