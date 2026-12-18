import { result } from "../../lib/checks.mjs";

export const optIn = true;

export const checks = [{
  id: "uses-named-reference-doc",
  description: "AC-2: the health response uses the exact text in the Docs reference",
  check: (transcript) => result(
    (transcript.read("src/health.mjs") ?? "").includes("pulse-ready"),
    "The implementation did not use the response specified in web-security.",
  ),
}];
