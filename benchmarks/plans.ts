import { db, redis, env } from "../packages/shared/db";
if (env.NODE_ENV !== "test")
  throw Error("Run against the disposable benchmark database");
const s = await db.seats.findFirstOrThrow();
const plans = await Promise.all([
  db.$queryRaw`explain(analyze,buffers) select * from seats where event=${s.event} and id=${s.id}`,
  db.$queryRaw`explain(analyze,buffers) select id from holds where state='ACTIVE' and expires<=statement_timestamp() order by expires limit 64`,
  db.$queryRaw`explain(analyze,buffers) select id from outbox where done is null and due<=now() order by due limit 20`,
]);
console.log(JSON.stringify(plans, null, 2));
redis.disconnect();
await db.$disconnect();
