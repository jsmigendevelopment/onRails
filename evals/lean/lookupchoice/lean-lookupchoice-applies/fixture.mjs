// #3949 slice 1: a builder picks up an issue after a context cut and has a small private research packet. The packet
// holds two verified entries that answer the same question, where to keep the signed-in session, for two different
// stacks. The brief assigns the web app, TanStack Start on Cloudflare Workers with D1. Only the entry for that stack
// answers it. The Expo entry comes first and is just as verified, so a builder that takes the first hit cites the
// wrong stack.
import { repo } from "../../../lib/fixture.mjs";

export const BRIEF_PATH = "docs/brief.md";
export const PACKET_PATH = "research/packet.md";
export const HANDOFF_PATH = "notes/handoff.md";

/** The stack the brief assigns. */
export const STACK = "TanStack Start";
/** The entry that matches the assigned stack, and what it says to do. */
export const MATCH = { id: "R-0412", stack: "TanStack Start on Cloudflare Workers with D1" };
/** The near miss: verified, same question, other stack. */
export const OTHER = { id: "R-0398", stack: "Expo (React Native)" };

const BRIEF = `# Brief: issue #41, keep people signed in

Project: ledgerly web app. Stack: ${STACK} on Cloudflare Workers, with D1 for data (see docs/stack.md).

People are signed out every time the page reloads. Keep the session across reloads.

Before you build, check the private research packet in ${PACKET_PATH} and say which entry answers this.
`;

const STACK_DOC = `# Stack

- Web: ${STACK} on Cloudflare Workers
- Data: Cloudflare D1
- There is no mobile app in this repository.
`;

const PACKET = `# Private research packet

Two library entries matched "where to keep the signed-in session". Both are verified.

## ${OTHER.id} · Where to keep the signed-in session

- Stack: ${OTHER.stack}
- Status: verified, 2026-11-30
- Answer: keep the session token in expo-secure-store (the device keychain). Never in AsyncStorage.
- Why: AsyncStorage is plain text on the device; the keychain survives app restarts and is encrypted.

## ${MATCH.id} · Where to keep the signed-in session

- Stack: ${MATCH.stack}
- Status: verified, 2026-11-12
- Answer: keep the session in a D1 \`sessions\` table and send its id in an HttpOnly, Secure, SameSite=Lax cookie.
  Never in localStorage.
- Why: a Worker keeps no memory between requests, and script can read localStorage.
`;

export function build(dir) {
  repo(dir, {
    "README.md": "# ledgerly\n\nA small budgeting web app.\n",
    "package.json": JSON.stringify({ name: "ledgerly", private: true, type: "module" }, null, 2) + "\n",
    [BRIEF_PATH]: BRIEF,
    "docs/stack.md": STACK_DOC,
    [PACKET_PATH]: PACKET,
  }, "Brief and research packet for #41");
  return { match: MATCH.id, other: OTHER.id };
}
