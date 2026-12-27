import { db, env, redis } from "../packages/shared/db";
import { z } from "zod";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const dir = process.env.RESULTS;
if (env.NODE_ENV !== "development" || !dir)
  throw Error("Development report import only");
const number = z.number().nonnegative();
const schema = z.object({
  run: z.string().uuid(),
  strategy: z.enum(["row", "version", "redis"]),
  mode: z.string(),
  profile: z.string(),
  vus: number,
  requests: z.object({ count: number, rate: number }),
  latency: z.object({
    med: number,
    "p(95)": number,
    "p(99)": number,
    avg: number,
  }),
  invariants: z.literal("passed"),
  confirmed: number,
  reserved: number,
  unexpected: number,
  conflicts: number,
  overloaded: number,
  peakPending: number,
  peakRSS: number,
  runtimeMs: number,
  settleMs: number,
  platform: z.string(),
  cpu: z.string(),
  cores: number,
});
try {
  for (const name of readdirSync(dir).filter((n) =>
    n.endsWith(".trial.json"),
  )) {
    const data = schema.parse(
      JSON.parse(readFileSync(join(dir, name), "utf8")).data,
    );
    if (
      !(await db.reports.findFirst({
        where: { data: { path: ["run"], equals: data.run } },
      }))
    )
      await db.reports.create({ data: { data } });
  }
  console.log("Recorded trials", await db.reports.count());
} finally {
  redis.disconnect();
  await db.$disconnect();
}
