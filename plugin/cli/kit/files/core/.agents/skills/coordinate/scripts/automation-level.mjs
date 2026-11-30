/** The explicit automation level in docs/stack.md, or undefined when the line is missing. */
export const automationLevel = (stack) => /\*\*Level:\*\*\s*`?([a-z0-9_-]+)/i.exec(stack)?.[1].toLowerCase();
