import request from "supertest";
import { test, expect, afterAll } from "vitest";
import { app } from "../../apps/api/app";
import { db, env, redis } from "../../packages/shared/db";
import { room } from "../../apps/api/room";
import { check } from "../invariants";
import { once } from "node:events";
afterAll(async () => {
  redis.disconnect();
  await db.$disconnect();
});
test("HTTP, admission, price changes, closure and lost response", async () => {
  if (
    env.NODE_ENV !== "test" ||
    !new URL(env.DATABASE_URL).pathname.endsWith("_test")
  )
    throw Error("Test database required");
  if (redis.status !== "ready") await once(redis, "ready");
  const customer = request.agent(app),
    admin = request.agent(app);
  const post = (
    a: typeof customer,
    path: string,
    key: string = crypto.randomUUID(),
  ) =>
    a
      .post("/api/v1" + path)
      .set("Origin", env.ORIGIN)
      .set("Idempotency-Key", key);
  const user = (
    await post(customer, "/auth/register")
      .send({
        email: crypto.randomUUID() + "@example.test",
        password: crypto.randomUUID(),
      })
      .expect(200)
  ).body;
  await post(customer, "/admin/events").send({}).expect(403);
  await post(admin, "/auth/login")
    .send({ email: "admin@example.test", password: process.env.ADMIN_PASSWORD })
    .expect(200);
  await customer.get("/api/v1/metrics/prometheus").expect(403);
  await admin
    .get("/api/v1/metrics/prometheus")
    .expect(200)
    .expect(/seatsync_response_milliseconds_bucket/);
  await customer.get("/api/v1/admin/audit/export").expect(403);
  await admin
    .get("/api/v1/admin/audit/export")
    .expect(200)
    .expect("X-Next-Cursor", /^\d+$/);
  await customer.get("/api/v1/categories").expect(200);
  await customer.get("/api/v1/categories").expect(200);
  const venue = (
    await post(admin, "/admin/venues")
      .send({ name: "West", sections: [{ name: "Main", count: 6 }] })
      .expect(200)
  ).body.id;
  const event = (
    await post(admin, "/admin/events")
      .send({
        venue,
        category: "Testing",
        name: "Demo",
        description: "",
        price: 1000,
        opens: 1,
        closes: Date.now() + 3600000,
        starts: Date.now() + 7200000,
        room: 1,
      })
      .expect(200)
  ).body.id;
  const path = "/admin/events/" + event;
  for (const state of ["PUBLISHED", "SALES_OPEN"])
    await post(admin, path).send({ state }).expect(200);
  const seats = [(await db.seats.findFirstOrThrow({ where: { event } })).id];
  await post(customer, "/reservations")
    .send({ event, seats, total: 0 })
    .expect(400);
  await post(customer, "/reservations").send({ event, seats }).expect(403);
  const stale = (
    await post(customer, "/events/" + event + "/queue/join")
      .send({})
      .expect(200)
  ).body.token;
  await redis.pexpire("token:" + event + user.id, 0);
  await post(customer, "/reservations")
    .set("X-Admission", stale)
    .send({ event, seats })
    .expect(403);
  await post(customer, "/events/" + event + "/queue/leave")
    .send({})
    .expect(200);
  const token = (
    await post(customer, "/events/" + event + "/queue/join")
      .send({})
      .expect(200)
  ).body.token;
  expect((await room(event, user.id, "join")).token).toBe(token);
  const res = (
    await post(customer, "/reservations")
      .set("X-Admission", token)
      .send({ event, seats })
      .expect(201)
  ).body;
  await post(admin, path)
    .send({ price: 5000, state: "SALES_CLOSED" })
    .expect(200);
  const confirm = "/reservations/" + res.id + "/confirm",
    key = crypto.randomUUID();
  await expect(
    post(customer, confirm, key)
      .set("X-Simulation", "lost")
      .send({})
      .then((r) => r.status),
  ).rejects.toThrow();
  const paid = await post(customer, confirm, key).send({}).expect(200);
  expect(paid.body.total).toBe(1000);
  await post(admin, path).send({ state: "CANCELLED" }).expect(409);
  await check();
  await admin.get("/api/v1/admin?page=0").expect(200);
  await admin.get("/api/v1/admin?page=-1").expect(400);
});
