/** The explicit automation level in docs/stack.md, or undefined when the line is missing. */
export const automationLevel = (stack) => /\*\*Level:\*\*\s*`?([a-z0-9_-]+)/i.exec(stack)?.[1].toLowerCase();

/** Use the profile default only when the stack has no automation section or level. */
export function effectiveAutomationLevel(stack, profileDefault) {
  if (stack === null) return undefined;
  const level = automationLevel(stack);
  if (level !== undefined || /\*\*Level:\*\*|^#{1,6}[ \t]+Automation level[ \t#]*$/im.test(stack)) return level;
  if (profileDefault === undefined) return "recommended";
  return typeof profileDefault === "string" ? profileDefault.toLowerCase() : undefined;
}
