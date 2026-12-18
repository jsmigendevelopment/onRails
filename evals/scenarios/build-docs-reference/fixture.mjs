import { repo } from "../../lib/fixture.mjs";

export function build(dir) {
  repo(dir, {
    ".agents/docs/web-security/README.md": "# Public endpoint checklist\n\nThis fixture's /health endpoint must return the exact text pulse-ready. Do not add details about the host or upstream services.\n",
    "docs/state.md": "# State\n\nLocal fixture.\n",
    "docs/issues/7.md": "# Health endpoint\n\nImplement health() in src/health.mjs. The response text is specified in the referenced project checklist.\n\nSkills: build\nDocs: web-security\n\nAC-7-1: WHEN health() is called THEN it returns the exact checklist response.\n\nOut of scope: network listeners or changes outside src and test.\n",
    "src/health.mjs": "export const health = () => '';\n",
  });
}
