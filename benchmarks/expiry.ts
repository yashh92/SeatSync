import { fork } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { db, redis, env } from "../packages/shared/db";
import { check } from "../tests/invariants";
if (
  env.NODE_ENV !== "test" ||
  !new URL(env.DATABASE_URL).pathname.endsWith("_test")
)
  throw Error("Test database only");
const worker = fork("apps/worker/main.ts", [], {
  execArgv: ["--import", "tsx"],
  stdio: ["ignore", "ignore", "inherit", "ipc"],
});
try {
  process.env.MODE = "expiry";
  process.env.PROFILE = "burst";
  process.env.VUS = process.env.VUS || "100";
  const bench = fork("benchmarks/run.ts", [], {
    execArgv: ["--import", "tsx"],
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  if ((await once(bench, "exit"))[0] !== 0) throw Error("Expiry trial failed");
  const start = Date.now();
  while (await db.outbox.count({ where: { done: null } })) {
    if (Date.now() - start > 90000) throw Error("Worker failed to drain");
    await sleep(250);
  }
  await check();
  console.log(
    "Pending outbox drained in",
    Date.now() - start,
    "ms after trial",
  );
} finally {
  if (worker.connected) {
    const exit = once(worker, "exit");
    worker.send("drain");
    await exit;
  }
  redis.disconnect();
  await db.$disconnect();
}
