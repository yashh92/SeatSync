import { test, expect, afterAll } from "vitest";
import { db, redis, env } from "../../packages/shared/db";
import { check } from "../invariants";
import { show, venue, create } from "../../packages/shared/catalog";
import { finish, reserve } from "../../packages/shared/engine";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
afterAll(async () => {
  redis.disconnect();
  await db.$disconnect();
});
test("two API processes, held locks, expired payment and randomized operations", async () => {
  if (
    env.NODE_ENV !== "test" ||
    !new URL(env.DATABASE_URL).pathname.endsWith("_test")
  )
    throw Error("Use test data");
  const v = await venue(db, {
    name: "Distributed",
    sections: [{ name: "Main", count: 50 }],
  });
  const { id: event } = await create(
    db,
    show.parse({
      name: "Distributed",
      description: "",
      category: "Lab",
      venue: v.id,
      price: 414,
      starts: Date.now() + 7200000,
      opens: 0,
      closes: Date.now() + 3600000,
    }),
  );
  await db.events.update({
    where: { id: event },
    data: { state: "SALES_OPEN" },
  });
  const seats = (await db.seats.findMany({ where: { event } })).map(
    (s) => s.id,
  );
  const users = Array.from({ length: 100 }, () => ({
    uid: randomUUID(),
    sid: randomBytes(32).toString("hex"),
  }));
  await db.users.createMany({
    data: users.map(({ uid }) => ({
      id: uid,
      email: uid + "@example.test",
      password: "disabled",
    })),
  });
  await db.sessions.createMany({
    data: users.map(({ uid, sid }) => ({
      uid,
      token: createHash("sha256").update(sid).digest("hex"),
      expires: new Date(Date.now() + 60000),
    })),
  });
  const ports = [34231, 34232];
  const servers = ports.map((port) =>
    spawn(process.execPath, ["--import", "tsx", "apps/api/main.ts"], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        NODE_ENV: "test",
      },
    }),
  );
  try {
    for (const port of ports) {
      for (let i = 0; i < 100; i++) {
        if (
          (await fetch("http://127.0.0.1:" + port + "/ready").catch(() => null))
            ?.ok
        )
          break;
        await sleep(100);
      }
    }
    const statuses = await Promise.all(
      users.map(
        async ({ sid }, i) =>
          (
            await fetch(
              "http://127.0.0.1:" + ports[i % 2] + "/api/v1/reservations",
              {
                method: "POST",
                headers: {
                  Origin: env.ORIGIN,
                  Cookie: "sid=" + sid,
                  "Idempotency-Key": randomUUID(),
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ event, seats: [seats[0]] }),
              },
            )
          ).status,
      ),
    );
    expect(statuses.filter((n) => n === 201)).toHaveLength(1);
    expect(statuses.filter((n) => n === 409)).toHaveLength(99);
  } finally {
    servers.forEach((s) => s.kill());
  }
  const uid = users[0].uid;
  const { id } = await reserve(uid, randomUUID(), { event, seats: [seats[1]] });
  let payment: ReturnType<typeof finish> | undefined;
  await db.$transaction(async (t) => {
    await t.$queryRaw`select id from seats where id=${seats[1]} for update`;
    payment = finish(uid, id!, "confirm", randomUUID());
    for (let i = 0; i < 80; i++) {
      const [row] = await t.$queryRaw<
        { waiting: boolean }[]
      >`select exists(select from pg_locks where not granted and pg_backend_pid()=any(pg_blocking_pids(pid))) as waiting`;
      if (row.waiting) break;
      if (i === 79) throw Error("No blocked checkout observed");
      await sleep(10);
    }
    await t.$executeRaw`update holds set created=clock_timestamp()-interval '1 minute',expires=clock_timestamp() where id=${id}`;
  });
  expect((await payment!)?.error).toBe("EXPIRED");
  let seed = 52941;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const plans = users.slice(0, 40).map(({ uid }) => ({
    uid,
    seat: seats[2 + Math.floor(rand() * 20)],
    op: rand(),
  }));
  await Promise.all(
    plans.map(async (p) => {
      const h = await reserve(p.uid, randomUUID(), { event, seats: [p.seat] });
      if (!h.id) {
        expect(h.status).toBe(409);
        return;
      }
      if (p.op < 0.3)
        await db.$executeRaw`update holds set created=now()-interval '1 minute',expires=now() where id=${h.id}`;
      await finish(
        p.uid,
        h.id,
        p.op < 0.3 ? "expire" : p.op < 0.6 ? "cancel" : "confirm",
        randomUUID(),
      );
    }),
  );
  await check();
});
