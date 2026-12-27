import { spec } from "./spec";
import swagger from "swagger-ui-express";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { z } from "zod";
import { db, env, log, stats, redis } from "../../packages/shared/db";
import { selection } from "../../packages/shared/domain";
import { reserve, finish } from "../../packages/shared/engine";
import { admin, metrics } from "./admin";
import { Http, auth, guard } from "./security";
import { room, admission } from "./room";
export const app = express(),
  api = express.Router();
app.set("trust proxy", env.PROXY_HOPS);
app.get("/api/openapi.json", (_, r) => r.json(spec));
app.use("/api/docs", swagger.serve, swagger.setup(spec));
app.use(helmet());
app.get("/health", (_, r) => r.json({ ok: true }));
app.get("/ready", async (_, r) => {
  await db.$queryRaw`select 1`;
  r.status(app.locals.closing ? 503 : 200).json({ ready: !app.locals.closing });
});
app.use("/api/v1", api);
api.use(guard, express.json({ limit: "24kb" }));
api.use("/auth", auth);
api.use("/admin", admin);
api.get("/metrics/prometheus", async (_, r) => {
  if (!r.locals.user.admin) throw new Http(403, "Restricted");
  const m = await metrics();
  const lines = Object.entries(m)
    .filter(([, v]) => typeof v === "number")
    .map(([k, v]) => "seatsync_" + k + " " + v);
  for (const [name, values] of [
    ["transaction_acquire", stats.acquireMs],
    ["response", stats.responseMs],
  ] as const) {
    let count = 0;
    values.forEach((n, i) => {
      count += n;
      lines.push(
        "seatsync_" +
          name +
          '_milliseconds_bucket{le="' +
          (stats.boundsMs[i] === "Infinity" ? "+Inf" : stats.boundsMs[i]) +
          '"} ' +
          count,
      );
    });
    lines.push("seatsync_" + name + "_milliseconds_count " + count);
  }
  r.type("text/plain").send(lines.join("\n") + "\n");
});
api.get("/metrics", async (_, r) => {
  if (!r.locals.user.admin) throw new Http(403, "Restricted");
  r.json(await metrics());
});
const id = z.string().uuid();
const page = z.coerce.number().int().min(0).max(5000).default(0);
api.get("/categories", async (_, r) => {
  const cached = await redis.get("categories:v1").catch(() => null);
  if (cached) {
    stats.cacheHits++;
    r.json(JSON.parse(cached));
    return;
  }
  stats.cacheMisses++;
  const rows = await db.$queryRaw<
    { category: string }[]
  >`select distinct category from events where state in ('SALES_OPEN','PUBLISHED','SALES_CLOSED') and starts>statement_timestamp() order by category`;
  const categories = rows.map((x) => x.category);
  await redis
    .set("categories:v1", JSON.stringify(categories), "EX", 15)
    .catch(() => {});
  r.json(categories);
});
api.get("/events", async (q, r) =>
  r.json(
    await db.events.findMany({
      where: {
        state: { in: ["SALES_OPEN", "PUBLISHED", "SALES_CLOSED"] },
        starts: { gt: new Date() },
        category: z.string().max(100).optional().parse(q.query.category),
        name: {
          contains: z.string().max(80).optional().parse(q.query.q),
          mode: "insensitive",
        },
      },
      include: { venues: true },
      orderBy: [{ starts: "asc" }, { id: "asc" }],
      take: 24,
      skip: 24 * page.parse(q.query.page),
    }),
  ),
);
api.get("/events/:id", async (q, r) =>
  r.json(
    await db.events.findFirstOrThrow({
      where: { id: id.parse(q.params.id), state: { not: "DRAFT" } },
      include: { venues: true },
    }),
  ),
);
api.get("/events/:id/seats", async (q, r) =>
  r.json(
    await db.$queryRaw`select s.id,s.version,s.price,p.label,c.name as section,case when h.state='CONFIRMED' then 'BOOKED' when h.state='ACTIVE' and h.expires>statement_timestamp() then case when h.uid=${r.locals.user?.id || ""} then 'MINE' else 'HELD' end else 'AVAILABLE' end as state from seats s join physical p on p.id=s.physical join sections c on c.id=p.section join events e on e.id=s.event left join holds h on h.id=s.owner where e.state<>'DRAFT' and s.event=${id.parse(q.params.id)} order by p.label`,
  ),
);
for (const action of ["join", "status", "leave"])
  api[action === "status" ? "get" : "post"](
    "/events/:id/queue/" + action,
    async (q, r) =>
      r.json(await room(id.parse(q.params.id), r.locals.user.id, action)),
  );
const key = z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/);
api.post("/reservations", async (q, r) => {
  const data = selection.parse(q.body);
  const result = await reserve(
    r.locals.user.id,
    key.parse(q.get("Idempotency-Key")),
    data,
    await admission(data.event, r.locals.user.id, q.get("X-Admission")),
  );
  r.status(result.status).json(result);
});
for (const op of ["confirm", "cancel"] as const)
  api.post("/reservations/:id/" + op, async (q, r) => {
    const fault =
      env.NODE_ENV !== "production" && op === "confirm"
        ? q.get("X-Simulation")
        : undefined;
    if (fault === "timeout") throw new Http(504, "Unknown outcome");
    const result = await finish(
      r.locals.user.id,
      id.parse(q.params.id),
      op,
      key.parse(q.get("Idempotency-Key")),
      fault === "decline",
    );
    if (fault === "lost") return r.destroy();
    r.status(result.status).json(result);
  });
api.get("/notifications", async (_, r) =>
  r.json(
    await db.notifications.findMany({
      where: { uid: r.locals.user.id },
      take: 30,
      orderBy: { created: "desc" },
    }),
  ),
);
api.get(
  [
    "/bookings",
    "/reservations",
    "/bookings/:id",
    "/bookings/:id/ticket",
    "/reservations/:id",
  ],
  async (q, r) => {
    const target = q.params.id ? id.parse(q.params.id) : undefined;
    const [{ now }] = await db.$queryRaw<
      { now: Date }[]
    >`select clock_timestamp() as now`;
    const rows = await db.holds.findMany({
      where: {
        uid: r.locals.user.id,
        id: target,
        state: q.path.startsWith("/bookings") ? "CONFIRMED" : undefined,
      },
      include: {
        events: { include: { venues: true } },
        items: {
          include: {
            seats: {
              select: {
                physical_seats_physical_venueTophysical: {
                  select: { label: true },
                },
              },
            },
          },
        },
      },
      orderBy: { created: "desc" },
      take: 24,
      skip: page.parse(q.query.page) * 24,
    });
    const result = rows.map((h) => ({
      ...h,
      now,
      state: h.state === "ACTIVE" && h.expires <= now ? "EXPIRED" : h.state,
      items: h.items.map((i) => ({
        seat: i.seat,
        price: i.price,
        label: i.seats.physical_seats_physical_venueTophysical.label,
      })),
    }));
    if (target && !rows.length) throw new Http(404, "Not found");
    r.json(target ? result[0] : result);
  },
);
app.use((_, r) => r.status(404).json({ error: "Not found" }));
app.use(((err, q, r, _next) => {
  const status =
    err instanceof Http
      ? err.status
      : err instanceof z.ZodError || err.status === 400
        ? 400
        : err.status === 413
          ? 413
          : err.code === "P2002"
            ? 409
            : err.code === "P2025"
              ? 404
              : 503;
  if (status >= 500)
    log.error({ code: err.code, id: r.get("X-Request-ID") }, "request failed");
  if ([429, 503].includes(status)) r.set("Retry-After", "3");
  r.status(status).json({
    error:
      err instanceof Http
        ? err.message
        : status === 400
          ? "Invalid input"
          : status === 409
            ? "Already exists"
            : status === 404
              ? "Not found"
              : "Service unavailable",
  });
}) as ErrorRequestHandler);
