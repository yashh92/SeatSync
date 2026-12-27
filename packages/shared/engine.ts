import { Prisma, type seats, type events } from "@prisma/client";
import { transaction, Retry, env, redis, log, type Tx } from "./db";
import { eligible, sum, fingerprint, selection } from "./domain";
import { randomUUID } from "node:crypto";
type Result = {
  status: number;
  error?: string;
  id?: string;
  total?: number;
  expires?: string;
  state?: string;
  unavailable?: string[];
};
const conflict = (error: string): Result => ({ status: 409, error });
async function clock(t: Tx) {
  return (
    await t.$queryRaw<
      { now: Date }[]
    >`select date_trunc('milliseconds',clock_timestamp()) as now`
  )[0].now;
}
async function coordinate(t: Tx, event: string, uid: string) {
  const [e] = await t.$queryRaw<
    events[]
  >`select * from events where id=${event} for share`;
  await t.$queryRaw`select id from users where id=${uid} for no key update`;
  return e;
}
async function once(
  uid: string,
  op: string,
  key: string,
  input: unknown,
  fn: (t: Tx) => Promise<Result>,
) {
  const fp = fingerprint(input);
  const result = await transaction(async (t) => {
    const fresh =
      await t.$executeRaw`insert into requests(uid,op,key,fingerprint) values(${uid},${op},${key},${fp}) on conflict do nothing`;
    const where = { uid_op_key: { uid, op, key } };
    if (!fresh) {
      const old = await t.requests.findUniqueOrThrow({ where });
      log.info({ op }, "replay");
      return old.fingerprint === fp
        ? (old.result as Result)
        : conflict("Key reused with different data");
    }
    const result = await fn(t);
    if (result.status >= 500) throw Error("temporary failure");
    await t.requests.update({ where, data: { result } });
    return result;
  });
  log.info({ op, status: result.status, state: result.state }, "mutation");
  return result;
}
async function coordinated<T>(ids: string[], fn: () => Promise<T>) {
  if (env.STRATEGY !== "redis") return fn();
  const keys = ids.map((x) => "lock:" + x),
    token = randomUUID();
  const acquire = () =>
    redis
      .eval(
        "for _,k in ipairs(KEYS) do if redis.call('exists',k)==1 then return 0 end end for _,k in ipairs(KEYS) do redis.call('psetex',k,5000,ARGV[1]) end return 1",
        keys.length,
        ...keys,
        token,
      )
      .catch(() => 0);
  let acquired = await acquire();
  for (let i = 0; !acquired && i < 3; i++) {
    await new Promise((r) => setTimeout(r, 10 * 2 ** i));
    acquired = await acquire();
  }
  try {
    return await fn();
  } finally {
    if (acquired)
      await redis
        .eval(
          "for _,k in ipairs(KEYS) do if redis.call('get',k)==ARGV[1] then redis.call('del',k) end end",
          keys.length,
          ...keys,
          token,
        )
        .catch(() => {});
  }
}
export function reserve(
  uid: string,
  key: string,
  input: unknown,
  admittedUntil = 0,
) {
  const data = selection.parse(input),
    { event, seats: ids } = data;
  return coordinated(ids, () =>
    once(uid, "reserve", key, data, async (t) => {
      const e = await coordinate(t, event, uid);
      if (!e) return { status: 404, error: "Unknown event" };
      const optimistic = env.STRATEGY === "version";
      const rows = await t.$queryRaw<
        seats[]
      >`select * from seats where event=${event} and id in (${Prisma.join(ids)}) order by id ${optimistic ? Prisma.empty : Prisma.sql`for update`}`;
      if (rows.length !== ids.length)
        return { status: 400, error: "Invalid seats" };
      if (optimistic)
        for (const s of rows) {
          if (
            !(await t.$executeRaw`update seats set version=version where id=${s.id} and version=${s.version}`)
          )
            throw new Retry();
        }
      const now = await clock(t);
      if (e.state !== "SALES_OPEN" || now < e.opens || now >= e.closes)
        return conflict("Sales closed");
      if (e.room && +now >= admittedUntil)
        return { status: 403, error: "Join the waiting room" };
      const active = await t.holds.findMany({
        where: {
          id: { in: rows.flatMap((s) => (s.owner ? [s.owner] : [])) },
          OR: [
            { state: "CONFIRMED" },
            { state: "ACTIVE", expires: { gt: now } },
          ],
        },
      });
      const unavailable = rows
        .filter((s) => active.some((h) => h.id === s.owner))
        .map((s) => s.id);
      if (unavailable.length)
        return { ...conflict("Unavailable seats"), unavailable };
      const counts = await t.holds.findMany({
        where: {
          uid,
          OR: [
            { state: "ACTIVE", expires: { gt: now } },
            { event, state: "CONFIRMED" },
            { created: { gt: new Date(+now - 60000) } },
          ],
        },
        select: {
          state: true,
          expires: true,
          qty: true,
          event: true,
          created: true,
        },
      });
      const live = counts.filter(
        (h) => h.state === "ACTIVE" && h.expires > now,
      );
      if (
        live.length >= env.MAX_ACTIVE ||
        counts.filter((h) => +h.created > +now - 60000).length >=
          env.PER_MINUTE ||
        ids.length > env.PER_ORDER ||
        live
          .filter((h) => h.event === event)
          .reduce((a, h) => a + h.qty, ids.length) > env.MAX_HELD ||
        counts
          .filter(
            (h) =>
              h.event === event &&
              (live.includes(h) || h.state === "CONFIRMED"),
          )
          .reduce((a, h) => a + h.qty, ids.length) > e.cap
      )
        return conflict("Reservation limit");
      const expires = new Date(+now + e.duration * 1000),
        total = sum(rows);
      const { id } = await t.holds.create({
        data: { event, uid, created: now, expires, total, qty: ids.length },
      });
      await t.items.createMany({
        data: rows.map((s) => ({ res: id, event, seat: s.id, price: s.price })),
      });
      if (
        (
          await t.seats.updateMany({
            where: { event, id: { in: ids } },
            data: { owner: id, version: { increment: 1 } },
          })
        ).count !== ids.length
      )
        throw new Retry();
      await t.outbox.create({ data: { res: id, kind: "ACTIVE" } });
      return {
        status: 201,
        id,
        total,
        expires: expires.toISOString(),
        state: "ACTIVE",
      };
    }),
  );
}
export function finish(
  uid: string,
  id: string,
  op: "confirm" | "cancel" | "expire",
  key: string,
  decline = false,
) {
  async function run(t: Tx): Promise<Result> {
    const initial = await t.holds.findFirst({ where: { uid, id } });
    if (!initial) return { status: 404, error: "Unknown reservation" };
    const event = initial.event;
    await coordinate(t, event, uid);
    const rows = await t.$queryRaw<
      seats[]
    >`select s.* from seats s join items i on i.seat=s.id where i.res=${id} order by s.id for update of s`;
    await t.$queryRaw`select id from holds where id=${id} for update`;
    const h = await t.holds.findUniqueOrThrow({
      where: { id },
      include: { items: true },
    });
    const now = await clock(t);
    if (h.state !== "ACTIVE") return conflict(h.state);
    const expired = !eligible(now, h.expires);
    if (!expired && op === "expire") return conflict("Too early");
    if (
      !expired &&
      (rows.length !== h.qty ||
        rows.some((s) => s.owner !== id) ||
        sum(h.items) !== h.total)
    )
      throw Error("Invalid ownership");
    const state = expired
      ? "EXPIRED"
      : op === "cancel"
        ? "CANCELLED"
        : decline
          ? "PAYMENT_FAILED"
          : "CONFIRMED";
    const success = state === "CONFIRMED";
    if (!expired && op === "confirm") {
      await t.payments.create({ data: { res: id, amount: h.total, success } });
      if (success) {
        await t.bookings.create({ data: { id } });
        await t.tickets.createMany({
          data: h.items.map((i) => ({ seat: i.seat, res: id })),
        });
      }
    }
    await t.holds.update({ where: { id }, data: { state } });
    const updated = await t.seats.updateMany({
      where: { owner: id, id: { in: rows.map((s) => s.id) } },
      data: { owner: success ? id : null, version: { increment: 1 } },
    });
    if (!expired && updated.count !== h.qty) throw Error("Allocation mismatch");
    await t.outbox.create({ data: { res: id, kind: state } });
    return expired && op !== "expire"
      ? conflict(state)
      : state === "PAYMENT_FAILED"
        ? { status: 402, error: state }
        : { status: 200, state, id, total: h.total };
  }
  return op === "expire"
    ? transaction(run)
    : once(uid, op, key, { id, decline }, run);
}
