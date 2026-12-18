// Before a relay decision clears a board ask, recheck the exact comment and ask revision.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { read } from "../../ask/scripts/request-id.mjs";
import { MAX_INPUT_BYTES } from "../../ask/scripts/trust-io.mjs";
import { originRepo } from "../../ask/scripts/trust-live.mjs";

const TRUST = fileURLToPath(new URL("../../ask/scripts/trust.mjs", import.meta.url));

export function verifyRelayDecision(fields, cwd, readEvents) {
  const ask = read(fields.id);
  const commentId = Number(fields.relay);
  const repo = originRepo(cwd);
  if (ask?.kind === "ask" && Number.isSafeInteger(fields.issue) && fields.issue > 0 &&
      Number.isSafeInteger(commentId) && commentId > 0 && repo) {
    try {
      const items = JSON.parse(execFileSync(process.execPath, [
        TRUST, "--issue", String(fields.issue), "--repo", [repo.host, repo.slug].join("/"), "--json",
      ], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30_000, maxBuffer: MAX_INPUT_BYTES }));
      // An ID in a URL destination does not name the ask. Accept a separate word or a code span.
      const namesAsk = new RegExp("(^|[\\s`])" + ask.ref + "(?=$|[\\s`.,!?])");
      const reply = items.find((item) => item.kind === "comment" && item.id === commentId);
      const current = readEvents().findLast((event) => event.type === "needs-you" && read(event.id)?.id === ask.id);
      if (reply?.trust === "trusted" && reply.relay === true && namesAsk.test(reply.body) &&
          current?.id === ask.ref && current.issue === fields.issue && current.level !== "blocker") return true;
    } catch {
      // A failed live read can't establish an answer.
    }
  }
  process.stderr.write("board: could not verify the relay answer for this ask. Leave the ask open.\n");
  return false;
}
