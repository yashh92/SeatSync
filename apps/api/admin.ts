import { Router } from "express";
import { z } from "zod";
import {
  db,
  transaction,
  redis,
  stats,
  type Tx,
} from "../../packages/shared/db";
import {
  venue,
  layout,
  show,
  create,
  metadata,
  price,
} from "../../packages/shared/catalog";
import { transitions } from "../../packages/shared/domain";
import { Http } from "./security";
export const admin = Router();
export async function metrics() {
  const [totals] = await db.$queryRaw<
    {
      pending: number;
      waiting: number;
      lag: number | null;
      failures: number;
      connections: number;
    }[]
  >`select (select count(*)::int from pg_stat_activity where datname=current_database()) connections,(select count(*)::int from pg_stat_activity where wait_event_type='Lock') waiting,(select count(*)::int from outbox where done is null) pending,(select count(*)::int from outbox where attempts>3 and done is null) failures,(select extract(epoch from now()-min(created))::float from outbox where done is null) lag`;
  return {
    ...stats,
    ...totals,
    alerts: [
      ...(totals.failures ? ["Outbox retry limit exceeded"] : []),
      ...((totals.lag ?? 0) > 60 ? ["Outbox older than one minute"] : []),
      ...(totals.waiting > 5 ? ["Database lock pressure"] : []),
      ...(redis.status !== "ready" ? ["Redis unavailable"] : []),
    ],
    cpuMicros: process.cpuUsage(),
    redis: redis.status,
    rss: process.memoryUsage().rss,
    delayed: await redis.zcard("bull:expiry:delayed").catch(() => null),
  };
}
admin.use((_, r, next) => {
  if (!r.locals.user?.admin) throw new Http(403, "Administrator required");
  next();
});
admin.get("/audit/export", async (q, r) => {
  const after = z.coerce
    .number()
    .int()
    .nonnegative()
    .default(0)
    .parse(q.query.after);
  const rows = await db.audit.findMany({
    where: { id: { gt: after } },
    orderBy: { id: "asc" },
    take: 500,
  });
  r.set("X-Next-Cursor", String(rows.at(-1)?.id ?? after))
    .attachment("audit-" + after + ".ndjson")
    .type("application/x-ndjson")
    .send(rows.map((x) => JSON.stringify(x) + "\n").join(""));
});
admin.get("/", async (q, r) => {
  const page = z.coerce
    .number()
    .int()
    .min(0)
    .max(5000)
    .default(0)
    .parse(q.query.page);
  const skip = page * 20;
  const [summary] =
    (await db.$queryRaw`select (select count(*)::int from events) events,(select count(*)::int from holds) reservations,count(*)::int bookings,coalesce(sum(total),0)::float revenue from holds where state='CONFIRMED'`) as object[];
  return r.json({
    summary,
    page,
    metrics: await metrics(),
    venues: await db.venues.findMany({
      include: {
        sections: {
          include: { _count: { select: { physical: true } } },
          orderBy: { name: "asc" },
        },
      },
      take: 500,
      orderBy: { name: "asc" },
    }),
    events:
      await db.$queryRaw`select e.*, (select count(*)::int from seats where event=e.id) capacity,coalesce(sum(qty) filter(where h.state='CONFIRMED'),0)::int sold,count(*) filter(where h.state='CONFIRMED')::int bookings,coalesce(sum(total) filter(where h.state='CONFIRMED'),0)::float revenue,count(*) filter(where h.state='ACTIVE' and expires>now())::int active,count(*) filter(where h.state='EXPIRED' or h.state='ACTIVE' and expires<=now())::int expired from events e left join holds h on h.event=e.id group by e.id order by e.starts,e.id limit 20 offset ${skip}`,
    activity:
      await db.$queryRaw`select created::date as day,count(*)::int as bookings from bookings group by 1 order by 1 desc limit 30`,
    audit: await db.audit.findMany({ orderBy: { id: "desc" }, take: 30 }),
    reports: await db.reports.findMany({ orderBy: { id: "desc" }, take: 30 }),
    reservations: await db.holds.findMany({
      orderBy: { created: "desc" },
      take: 20,
      skip:
        20 *
        z.coerce
          .number()
          .int()
          .min(0)
          .max(5000)
          .default(0)
          .parse(q.query.history),
    }),
  });
});
export const patch = metadata
  .partial()
  .extend({
    duration: metadata.shape.duration.removeDefault().optional(),
    room: metadata.shape.room.removeDefault().optional(),
    cap: metadata.shape.cap.removeDefault().optional(),
    rate: metadata.shape.rate.removeDefault().optional(),
    poster: metadata.shape.poster.removeDefault().optional(),
    state: z.string().min(1).optional(),
    price: price.optional(),
    section: z.string().uuid().optional(),
  })
  .strict();
async function edit(t: Tx, id: string, input: unknown) {
  await t.$queryRaw`select id from events where id=${id} for update`;
  const e = await t.events.findUniqueOrThrow({ where: { id } });
  const { state, section, price, ...data } = patch.parse(input);
  if (
    ["CANCELLED", "COMPLETED"].includes(e.state) ||
    (state && !transitions[e.state]?.includes(state))
  )
    throw new Http(409, "Invalid transition");
  if (
    (state === "CANCELLED" ||
      state === "COMPLETED" ||
      (data.cap !== undefined && data.cap !== e.cap)) &&
    (await t.holds.count({
      where: {
        event: id,
        state: {
          in: state === "COMPLETED" ? ["ACTIVE"] : ["ACTIVE", "CONFIRMED"],
        },
      },
    }))
  )
    throw new Http(409, "Existing commitments");
  if (
    (section && price === undefined) ||
    (section &&
      !(await t.sections.findFirst({ where: { id: section, venue: e.venue } })))
  )
    throw new Http(400, "Select a section at this venue and a price");
  const merged = { ...e, ...data };
  if (
    merged.opens >= merged.closes ||
    merged.closes > merged.starts ||
    !metadata.safeParse(merged).success
  )
    throw new Http(400, "Invalid dates or settings");
  if (price !== undefined)
    await t.seats.updateMany({
      where: {
        event: id,
        physical_seats_physical_venueTophysical: { section },
      },
      data: { price, version: { increment: 1 } },
    });
  return t.events.update({ where: { id }, data: { ...data, state } });
}
for (const path of ["/events", "/venues", "/events/:id"])
  admin.post(path, async (q, r) => {
    const result = await transaction(async (t) => {
      if (path === "/events") {
        const m = metadata.parse(q.body);
        if (m.opens >= m.closes || m.closes > m.starts)
          throw new Http(
            400,
            "Sales must close after opening and by event start",
          );
      }

      const value =
        path === "/events"
          ? await create(t, show.parse(q.body))
          : path === "/venues"
            ? await venue(t, layout.parse(q.body))
            : await edit(t, z.string().uuid().parse(q.params.id), q.body);
      await t.audit.create({
        data: {
          uid: r.locals.user.id,
          action: path,
          data: { id: value.id, changes: q.body },
        },
      });
      return value;
    });
    await redis.del("categories:v1").catch(() => {});
    r.json(result);
  });
