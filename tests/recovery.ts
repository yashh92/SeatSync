import assert from "node:assert/strict";
import {
  fork,
  spawn,
  execFileSync,
  type ChildProcess,
} from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { Redis } from "ioredis";
import { db, redis, env } from "../packages/shared/db";
import { show, venue, create } from "../packages/shared/catalog";
import { reserve, finish } from "../packages/shared/engine";
import { check } from "./invariants";
const { RESULTS, PG_BIN, PGDATA, REDIS_EXE } = process.env;
const url = new URL(env.DATABASE_URL);
if (
  !RESULTS ||
  !PG_BIN ||
  !PGDATA ||
  !REDIS_EXE ||
  env.NODE_ENV !== "test" ||
  url.host !== "127.0.0.1:55472" ||
  url.pathname !== "/verification_test" ||
  resolve(PGDATA) !== resolve(RESULTS, "verification-cluster")
)
  throw Error("Use infra/test-profile.ps1");
const [cluster] = await db.$queryRaw<
  { dir: string }[]
>`select current_setting('data_directory') as dir`;
assert.equal(resolve(cluster.dir).toLowerCase(), resolve(PGDATA).toLowerCase());
const children = new Set<ChildProcess>();
function track(c: ChildProcess) {
  children.add(c);
  c.once("exit", () => children.delete(c));
  return c;
}
const endpoint = "http://127.0.0.1:3329";
const cacheUrl = "redis://127.0.0.1:56473";
const cache = new Redis(cacheUrl, {
  maxRetriesPerRequest: 0,
  enableOfflineQueue: false,
});
cache.on("error", () => {});
const launch = () =>
  track(
    spawn(
      REDIS_EXE,
      [
        "--port",
        "56473",
        "--bind",
        "127.0.0.1",
        "--dbfilename",
        "recovery.rdb",
      ],
      { windowsHide: true, cwd: RESULTS, stdio: "ignore" },
    ),
  );
const run = (service: string) =>
  track(
    fork("apps/" + service + "/main.ts", [], {
      execArgv: ["--import", "tsx"],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: {
        ...process.env,
        PORT: "3329",
        HOST: "127.0.0.1",
        REDIS_URL: cacheUrl,
        LOCK_MS: "700",
        WAIT_MS: "250",
        DATABASE_URL: env.DATABASE_URL.replace(
          "connection_limit=10",
          "connection_limit=2",
        ),
      },
    }),
  );
async function until(fn: () => Promise<boolean>, label: string, ms = 18000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return;
    await wait(40);
  }
  throw Error("Timed out waiting for " + label);
}
async function kill(c: ChildProcess) {
  const exited = once(c, "exit");
  c.kill();
  await exited;
}
async function drain(c: ChildProcess) {
  const exited = once(c, "exit");
  c.send("drain");
  assert.equal((await exited)[0], 0);
}
const ctl = (action: string) =>
  execFileSync(
    join(PG_BIN, "pg_ctl.exe"),
    [
      action,
      "-D",
      PGDATA,
      "-w",
      ...(action === "start"
        ? [
            "-l",
            join(RESULTS, "postgres.log"),
            "-o",
            "-p 55472 -h 127.0.0.1 -c shared_buffers=32MB",
          ]
        : ["-m", "fast"]),
    ],
    { windowsHide: true, stdio: "ignore" },
  );
const ready = async () => (await fetch(endpoint + "/ready")).status;
try {
  let instance = launch();
  await until(async () => (await cache.ping()) === "PONG", "Redis startup");
  assert.equal(
    Number((await cache.info("server")).match(/process_id:(\d+)/)?.[1]) > 0,
    true,
  );
  const api = run("api");
  await until(async () => (await ready()) === 200, "API");
  const v = await venue(db, {
    name: "Recovery",
    sections: [{ name: "Stalls", count: 150 }],
  });
  const { id: event } = await create(
    db,
    show.parse({
      venue: v.id,
      name: "Recovery",
      category: "Test",
      description: "",
      opens: 0,
      closes: Date.now() + 3600000,
      starts: Date.now() + 7200000,
      price: 1234,
    }),
  );
  await db.events.update({
    where: { id: event },
    data: { state: "SALES_OPEN" },
  });
  const seats = (await db.seats.findMany({ where: { event } })).map(
    (s) => s.id,
  );
  let cookie = "";
  async function post(path: string, body: unknown, key: string = randomUUID()) {
    return fetch(endpoint + "/api/v1/" + path, {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: env.ORIGIN,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  }
  const reg = await post("auth/register", {
    email: randomUUID() + "@example.test",
    password: randomUUID(),
  });
  assert.equal(reg.status, 200);
  cookie = reg.headers.get("set-cookie")!.split(";")[0];
  const { id: uid } = await reg.json();
  const hold = (index: number) =>
    post("reservations", { event, seats: [seats[index]] });
  const blocked = () =>
    db.$queryRaw<
      { n: number }[]
    >`select count(*)::int n from pg_locks where not granted`.then(
      (r) => r[0].n > 0,
    );
  await db.$transaction(async (t) => {
    await t.$queryRaw`select id from seats where id=${seats[0]} for update`;
    const first = hold(0);
    await until(blocked, "row lock", 600);
    const second = hold(0);
    const results = await Promise.all([
      first,
      second,
      ...Array.from({ length: 8 }, () => hold(0)),
    ]);
    assert(results.every((r) => r.status === 503));
    assert(results.every((r) => r.headers.get("retry-after")));
  });
  assert.equal(await db.holds.count({ where: { event } }), 0);
  console.log("PASS pool/lock rejection and rollback");
  await kill(instance);
  await until(async () => cache.status !== "ready", "Redis outage");
  const held = await hold(0);
  assert.equal(held.status, 201);
  const { id } = await held.json();
  await db.events.update({ where: { id: event }, data: { room: 1 } });
  assert.notEqual((await hold(1)).status, 201);
  assert.equal((await post("events/" + event + "/queue/join", {})).status, 503);
  assert.equal((await post("reservations/" + id + "/confirm", {})).status, 200);
  instance = launch();
  await until(async () => (await cache.ping()) === "PONG", "Redis recovery");
  console.log("PASS Redis outage and protected checkout");
  const start = Date.now();
  ctl("stop");
  try {
    assert.equal(await ready(), 503);
    assert.equal((await hold(1)).status, 503);
  } finally {
    ctl("start");
  }
  await until(async () => (await ready()) === 200, "database recovery");
  await until(
    async () => !!(await db.bookings.findUnique({ where: { id } })),
    "durable booking after reconnect",
  );
  await db.$disconnect();
  console.log(
    "PASS PostgreSQL restart and committed booking",
    Date.now() - start,
    "ms",
  );
  await db.events.update({ where: { id: event }, data: { room: 0 } });
  const users = Array.from({ length: 120 }, () => randomUUID());
  await db.users.createMany({
    data: users.map((id) => ({
      id,
      email: id + "@test.invalid",
      password: "disabled",
    })),
  });
  for (let i = 0; i < users.length; i += 8)
    await Promise.all(
      users.slice(i, i + 8).map(async (u, j) => {
        assert.equal(
          (await reserve(u, randomUUID(), { event, seats: [seats[i + j + 1]] }))
            .status,
          201,
        );
      }),
    );
  await db.$executeRaw`update holds set created=now()-interval '2 minutes',expires=now()-interval '1 minute' where event=${event} and state='ACTIVE'`;
  let worker = run("worker");
  await db.$transaction(
    async (t) => {
      await t.$queryRaw`select id from seats where event=${event} order by id for update`;
      await until(blocked, "worker contention");
      await kill(worker);
    },
    { timeout: 15000 },
  );
  worker = run("worker");
  await until(
    async () =>
      (await db.holds.count({ where: { event, state: "EXPIRED" } })) === 120,
    "batch recovery",
    40000,
  );
  const target = await db.outbox.findFirstOrThrow({
    where: { res: id, kind: "CONFIRMED" },
  });
  await until(
    async () =>
      !!(await db.notifications.findUnique({ where: { id: target.id } })),
    "notification",
    50000,
  );
  await db.outbox.update({
    where: { id: target.id },
    data: { done: null, due: new Date(0) },
  });
  await until(
    async () =>
      !!(await db.outbox.findUnique({ where: { id: target.id } }))?.done,
    "duplicate delivery",
  );
  assert.equal(await db.notifications.count({ where: { id: target.id } }), 1);
  await drain(worker);
  console.log(
    "PASS worker death, 120 expired holds, duplicate notification and worker drain",
  );
  let inFlight: Promise<Response> | undefined,
    closing: Promise<void> | undefined;
  await db.$transaction(async (t) => {
    await t.$queryRaw`select id from seats where id=${seats[140]} for update`;
    inFlight = hold(140);
    await until(blocked, "checkout in progress", 600);
    closing = drain(api);
  });
  const response = await inFlight!;
  assert.equal(response.status, 201);
  await closing;
  await finish(uid, (await response.json()).id, "cancel", randomUUID());
  await check();
  console.log("PASS API in-flight drain and invariants");
} finally {
  cache.disconnect();
  redis.disconnect();
  for (const c of children) c.kill();
  await db.$disconnect();
}
