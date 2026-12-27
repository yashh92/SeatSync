import { db, redis } from "../packages/shared/db";
export async function maintain() {
  await db.$executeRaw`delete from sessions where token in(select token from sessions where expires<=now() limit 500)`;
  await db.$executeRaw`delete from requests where (uid,op,key) in(select uid,op,key from requests where created<now()-interval '7 days' limit 500)`;
  await db.$executeRaw`delete from notifications where id in(select id from notifications where created<now()-interval '90 days' limit 500)`;
  await db.$executeRaw`delete from outbox where id in(select id from outbox o where done<now()-interval '91 days' and not exists(select from notifications n where n.id=o.id) limit 500)`;
}
if (process.argv[1]?.replaceAll("\\", "/").endsWith("/prisma/maintenance.ts"))
  try {
    await maintain();
  } finally {
    redis.disconnect();
    await db.$disconnect();
  }
