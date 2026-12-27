import { db, redis, env } from "../packages/shared/db";
import { reserve, finish } from "../packages/shared/engine";
import { check } from "./invariants";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
if (
  !/^\/restore_[a-f0-9]+_test$/.test(new URL(env.DATABASE_URL).pathname) ||
  env.NODE_ENV !== "test"
)
  throw Error("Restored test only");
try {
  const seat = await db.seats.findFirstOrThrow({
    where: {
      owner: null,
      events: {
        state: "SALES_OPEN",
        room: 0,
        closes: { gt: new Date() },
        category: "Concerts",
      },
    },
  });
  const { id } = await db.users.create({
    data: { email: randomUUID() + "@test.invalid", password: "disabled" },
  });
  const held = await reserve(id, randomUUID(), {
    event: seat.event,
    seats: [seat.id],
  });
  assert.equal(held.status, 201);
  assert.equal(
    (await finish(id, held.id!, "confirm", randomUUID())).status,
    200,
  );
  await check();
} finally {
  redis.disconnect();
  await db.$disconnect();
}
