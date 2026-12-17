export const KANVIS_HOMEPAGE_URL = "https://kanvis-chen.github.io/kanvis-site/";

function trackedWebsiteUrl(path: string, campaign: string, content: string, hash = ""): string {
  const url = new URL(path, KANVIS_HOMEPAGE_URL);
  url.searchParams.set("utm_source", "kanvis_studio");
  url.searchParams.set("utm_medium", "product");
  url.searchParams.set("utm_campaign", campaign);
  url.searchParams.set("utm_content", content);
  if (hash) url.hash = hash;
  return url.toString();
}

export const KANVIS_WORKFLOWS_URL = trackedWebsiteUrl("./", "workflow_services", "workflows", "skills");
export const KANVIS_COURSE_URL = trackedWebsiteUrl("./", "workflow_services", "courses", "courses");
export const KANVIS_PERSONAL_SYSTEM_URL = trackedWebsiteUrl("./", "workflow_services", "personal_system", "service/tier1980");
export const KANVIS_ENTERPRISE_URL = trackedWebsiteUrl("./", "workflow_services", "enterprise", "service/srv-b2b");
export const KANVIS_CONSULT_URL = trackedWebsiteUrl("./", "workflow_services", "consult", "service/srv-consult");
