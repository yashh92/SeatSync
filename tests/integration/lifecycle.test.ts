import { test, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { db, redis, env } from "../../packages/shared/db";
import { reserve, finish } from "../../packages/shared/engine";
import { show, venue, create } from "../../packages/shared/catalog";
import { check } from "../invariants";
import { setTimeout as delay } from "node:timers/promises";
afterAll(async () => {
  redis.disconnect();
  await db.$disconnect();
});
test("a delayed buyer observes exclusive sales closure and cannot reserve a subset", async () => {
  if (
    env.NODE_ENV !== "test" ||
    !new URL(env.DATABASE_URL).pathname.endsWith("_test")
  )
    throw Error("Test only");
  const { id: uid } = await db.users.create({
    data: { email: randomUUID() + "@test.invalid", password: "disabled" },
  });
  const v = await venue(db, {
    name: "Lifecycle",
    sections: [{ name: "Main", count: 4 }],
  });
  const { id: event } = await create(
    db,
    show.parse({
      venue: v.id,
      name: "Lifecycle",
      category: "Test",
      description: "",
      opens: 0,
      closes: Date.now() + 3600000,
      starts: Date.now() + 7200000,
      price: 1900,
    }),
  );
  await db.events.update({
    where: { id: event },
    data: { state: "SALES_OPEN" },
  });
  const seats = (await db.seats.findMany({ where: { event } })).map(
    (s) => s.id,
  );
  const before = await reserve(uid, randomUUID(), {
    event,
    seats: seats.slice(0, 2),
  });
  expect(before.status).toBe(201);
  let after: ReturnType<typeof reserve> | undefined;
  await db.$transaction(async (t) => {
    await t.$queryRaw`select id from events where id=${event} for update`;
    after = reserve(uid, randomUUID(), {
      event,
      seats: seats.slice(2).reverse(),
    });
    for (let i = 0; i < 60; i++) {
      const [row] = await t.$queryRaw<
        { blocked: boolean }[]
      >`select exists(select 1 from pg_locks where not granted and pg_backend_pid()=any(pg_blocking_pids(pid))) blocked`;
      if (row.blocked) break;
      if (i === 59) throw Error("No delayed buyer");
      await delay(10);
    }
    await t.events.update({
      where: { id: event },
      data: { state: "SALES_CLOSED" },
    });
  });
  expect((await after!)?.error).toBe("Sales closed");
  expect(await db.seats.count({ where: { event, owner: null } })).toBe(2);
  expect((await finish(uid, before.id!, "confirm", randomUUID())).total).toBe(
    3800,
  );
  await check();
});
