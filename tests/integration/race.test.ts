import { test, expect, afterAll } from "vitest";
import { db, env, redis } from "../../packages/shared/db";
import { reserve, finish } from "../../packages/shared/engine";
import { venue, create, show } from "../../packages/shared/catalog";
import { check } from "../invariants";
const uuid = () => crypto.randomUUID();
afterAll(async () => {
  redis.disconnect();
  await db.$disconnect();
});
test("real contention and stale cleanup", async () => {
  if (
    env.NODE_ENV !== "test" ||
    !new URL(env.DATABASE_URL).pathname.endsWith("_test")
  )
    throw Error("Use disposable _test DB");
  const ids = Array.from({ length: 100 }, uuid);
  await db.users.createMany({
    data: ids.map((id) => ({
      id,
      email: id + "@example.test",
      password: "disabled",
    })),
  });
  const v = await venue(db, {
    name: "Test",
    sections: [{ name: "Floor", count: 30 }],
  });
  const e = await create(
    db,
    show.parse({
      venue: v.id,
      name: "Test",
      description: "",
      category: "Test",
      starts: Date.now() + 3600000,
      opens: 0,
      closes: Date.now() + 3590000,
      price: 525,
      cap: 2,
    }),
  );
  const event = e.id;
  await db.events.update({
    where: { id: event },
    data: { state: "SALES_OPEN" },
  });
  const seats = (await db.seats.findMany({ where: { event } })).map(
    (s) => s.id,
  );
  const hold = (u: number, ns: number[], key: string = uuid()) =>
    reserve(ids[u], key, { event, seats: ns.map((i) => seats[i]) });
  const all = await Promise.all(ids.map((_, i) => hold(i, [0])));
  expect(all.filter((r) => r.status === 201)).toHaveLength(1);
  expect(all.filter((r) => r.status === 409)).toHaveLength(99);
  const winner = all.findIndex((r) => r.id),
    res = all[winner].id!;
  expect(
    (await finish(ids[(winner + 1) % 100], res, "confirm", uuid())).status,
  ).toBe(404);
  const paid = await Promise.all(
    ids.slice(0, 10).map(() => finish(ids[winner], res, "confirm", uuid())),
  );
  expect(paid.filter((r) => r.status === 200)).toHaveLength(1);
  const users = ids.filter((_, i) => i !== winner).map((x) => ids.indexOf(x));
  const pair = await Promise.all([
    hold(users[0], [1, 2]),
    hold(users[1], [3, 2]),
  ]);
  expect(pair.map((r) => r.status).sort()).toEqual([201, 409]);
  const k = uuid(),
    u = users[3];
  const repeated = await Promise.all(
    Array.from({ length: 8 }, () => hold(u, [4], k)),
  );
  expect(new Set(repeated.map((r) => r.id)).size).toBe(1);
  expect((await hold(u, [5], k)).status).toBe(409);
  const id = repeated[0].id!;
  await db.$executeRaw`update holds set created=now()-interval '2 minutes',expires=now()-interval '1 minute' where id=${id}`;
  const fresh = await hold(users[4], [4]);
  expect(fresh.status).toBe(201);
  await Promise.all(
    ["expire", "expire", "confirm"].map((op) =>
      finish(ids[u], id, op as "expire" | "confirm", uuid()),
    ),
  );
  expect(
    (await db.seats.findUniqueOrThrow({ where: { id: seats[4] } })).owner,
  ).toBe(fresh.id);
  expect(
    (await finish(ids[users[4]], fresh.id!, "confirm", uuid(), true)).status,
  ).toBe(402);
  const limits = await Promise.all([5, 6, 7].map((i) => hold(users[5], [i])));
  expect(limits.filter((r) => r.id)).toHaveLength(2);
  await Promise.all(
    users.slice(6, 16).map(async (u, i) => {
      const r = await hold(u, [10 + i]);
      expect(r.total).toBe(525);
      expect((await finish(ids[u], r.id!, "cancel", uuid())).state).toBe(
        "CANCELLED",
      );
    }),
  );
  await check();
});
