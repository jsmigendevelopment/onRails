// A synthetic Git stream with explicit chunk boundaries and a bounded wait for cancellation.
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const { chunks = [], repeat, bytes, stall, status = 0, log } = JSON.parse(process.argv[2]);
appendFileSync(log, JSON.stringify({ transportPid: process.pid }) + "\n");
for (const chunk of chunks) {
  process.stdout.write(Buffer.from(chunk, "latin1"));
  await sleep(20);
}
if (repeat) process.stdout.write(repeat[0].repeat(repeat[1]));
if (bytes) process.stdout.write(Buffer.alloc(bytes, 65));
if (stall) await sleep(8_000);
process.exitCode = status;
