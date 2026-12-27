import { maintain } from "../../prisma/maintenance";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { db, env, redis, log } from "../../packages/shared/db";
import { finish } from "../../packages/shared/engine";
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
connection.on("error", () => log.warn("Redis unavailable"));
const queue = new Queue("expiry", { connection });
const worker = new Worker(
  "expiry",
  async ({ data }) => {
    await finish(data.uid, data.id, "expire", "");
  },
  { connection, concurrency: 4 },
);
worker
  .on("failed", () => log.warn("expiry failed"))
  .on("error", () => log.warn("worker unavailable"));
queue.on("error", () => log.warn("queue unavailable"));
async function reconcile() {
  const rows = await db.$queryRaw<
    { id: string; uid: string }[]
  >`select id,uid from holds where state='ACTIVE' and expires<=statement_timestamp() order by expires limit 64`;
  for (const h of rows) await finish(h.uid, h.id, "expire", "");
}
async function deliver() {
  if (redis.status !== "ready") return;
  const batch = await db.$queryRaw<
    {
      id: string;
      res: string;
      kind: string;
      uid: string;
      event: string;
      expires: Date;
      attempts: number;
    }[]
  >`with claimed as (
update outbox set due=clock_timestamp()+interval '30 seconds',attempts=attempts+1 where id in
(select id from outbox where done is null and due<=now() order by due limit 20 for update skip locked) returning *)
select c.*,h.uid,h.event,h.expires from claimed c join holds h on c.res=h.id`;
  for (const r of batch)
    try {
      if (r.kind === "ACTIVE" && +r.expires > Date.now())
        await queue.add(
          "expire",
          { uid: r.uid, id: r.res },
          {
            jobId: r.res,
            delay: +r.expires - Date.now(),
            attempts: 5,
            backoff: { type: "exponential", delay: 500 },
            removeOnComplete: 500,
            removeOnFail: 1000,
          },
        );
      await redis.publish("availability", r.event);
      await db.$transaction([
        db.notifications.createMany({
          data: [{ uid: r.uid, id: r.id, message: r.kind + " · " + r.res }],
          skipDuplicates: true,
        }),
        db.outbox.update({ where: { id: r.id }, data: { done: new Date() } }),
      ]);
    } catch {
      log.warn({ attempt: r.attempts }, "delivery failed");
    }
}
let stopping = false;
const schedule = setInterval(() => {
  if (!stopping) void maintain().catch(() => log.error("Maintenance failed"));
}, 3600000);
schedule.unref();
async function loop(fn: () => Promise<void>, ms: number) {
  while (!stopping) {
    try {
      await fn();
    } catch {
      log.error("worker cycle failed");
    }
    await new Promise((r) => setTimeout(r, ms));
  }
}
const loops = Promise.all([loop(deliver, 500), loop(reconcile, 3000)]);
async function close() {
  stopping = true;
  clearInterval(schedule);
  setTimeout(() => process.exit(1), 15000).unref();
  await Promise.all([loops, worker.close()]);
  await queue.close();
  connection.disconnect();
  redis.disconnect();
  await db.$disconnect();
  process.disconnect?.();
}
process.once("SIGTERM", close);
if (env.NODE_ENV === "test")
  process.on("message", (message) => {
    if (message === "drain") void close();
  });
process.once("SIGINT", close);
log.info("worker online");
