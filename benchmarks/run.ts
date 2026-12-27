import { db, redis, env, stats } from "../packages/shared/db";
import { create, venue, show } from "../packages/shared/catalog";
import { app } from "../apps/api/app";
import { check } from "../tests/invariants";
import { randomBytes, createHash } from "node:crypto";
import { writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import { join } from "node:path";
import { metrics } from "../apps/api/admin";
import { setTimeout as wait } from "node:timers/promises";
const folder = process.env.RESULTS || os.tmpdir();
const file = (name: string) => join(folder, name).replaceAll("\\", "/");
const run = crypto.randomUUID();
const input = file(run + ".input.json"),
  output = file(run + ".output.json");
const profile = process.env.PROFILE || "burst",
  seconds = Number(process.env.SECONDS_PER_STAGE || 8);
if (
  !["burst", "spike", "soak"].includes(profile) ||
  !Number.isInteger(seconds) ||
  seconds < 1 ||
  seconds > 7200
)
  throw Error("Invalid profile");
const samples: object[] = [];
let peakPending = 0,
  peakRSS = 0,
  peakWaiting = 0,
  collecting = false;
async function collect() {
  if (collecting) return;
  collecting = true;
  try {
    const m = await metrics();
    peakPending = Math.max(peakPending, m.pending);
    peakRSS = Math.max(peakRSS, m.rss);
    peakWaiting = Math.max(peakWaiting, m.waiting);
    samples.push({ at: Date.now(), ...m });
  } catch {
    samples.push({ at: Date.now(), unavailable: true });
  } finally {
    collecting = false;
  }
}
let timer: NodeJS.Timeout | undefined;
const vus = Number(process.env.VUS || 10),
  mode = process.env.MODE || "hot";
if (
  env.NODE_ENV !== "test" ||
  !new URL(env.DATABASE_URL).pathname.endsWith("_test") ||
  !Number.isInteger(vus) ||
  vus < 1 ||
  vus > 10000
)
  throw Error("Disposable test only");
import { once } from "node:events";
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
if (!address || typeof address === "string")
  throw Error("No local HTTP listener");
const base = "http://127.0.0.1:" + address.port + "/api/v1/";
const users = Array.from({ length: vus }, () =>
  randomBytes(32).toString("hex"),
);
const sessions = users.map((token) => ({
  token: createHash("sha256").update(token).digest("hex"),
  uid: crypto.randomUUID(),
  expires: new Date(Date.now() + (seconds + 600) * 1000),
}));
try {
  await db.users.createMany({
    data: sessions.map((s) => ({
      id: s.uid,
      email: s.uid + "@bench.test",
      password: "disabled",
    })),
  });
  await db.sessions.createMany({ data: sessions });
  const v = await venue(db, {
    name: "Lab",
    sections: [{ name: "Floor", count: 500 }],
  });
  const { id: event } = await create(
    db,
    show.parse({
      name: "Lab " + mode,
      venue: v.id,
      category: "Lab",
      description: "Disposable",
      price: 2500,
      duration: mode === "expiry" ? 2 : 300,
      starts: Date.now() + (seconds + 7200) * 1000,
      opens: 0,
      closes: Date.now() + (seconds + 3600) * 1000,
    }),
  );
  await db.events.update({
    where: { id: event },
    data: { state: "SALES_OPEN" },
  });
  const seats = (await db.seats.findMany({ where: { event } })).map(
    (s) => s.id,
  );
  writeFileSync(
    input,
    JSON.stringify({
      users,
      seats,
      event,
      mode,
      profile,
      seconds,
      origin: env.ORIGIN,
      base,
    }),
  );
  for (let i = 0; i < 5; i++) {
    const response = await fetch(base + "events/" + event + "/seats");
    if (!response.ok) throw Error("Warmup failed");
    await response.arrayBuffer();
  }
  await collect();
  timer = setInterval(() => void collect(), 500);
  const start = Date.now(),
    cpu = process.cpuUsage();
  await promisify(execFile)(
    process.env.K6 || "k6",
    [
      "run",
      "--no-usage-report",
      "--quiet",
      "-e",
      "INPUT=" + input,
      "-e",
      "OUTPUT=" + output,
      "benchmarks/load.js",
    ],
    { maxBuffer: 10000000 },
  );
  const runtimeMs = Date.now() - start;
  if (mode === "expiry") {
    const until = Date.now() + 60000;
    while (await db.holds.count({ where: { event, state: "ACTIVE" } })) {
      if (Date.now() > until)
        throw Error("Start a worker on the isolated database");
      await wait(250);
    }
  }
  await collect();
  await check();
  const data = {
    ...JSON.parse(readFileSync(output, "utf8")),
    strategy: env.STRATEGY,
    profile,
    seconds,
    run,
    peakPending,
    peakRSS,
    peakWaiting,
    runtimeMs,
    settleMs: Date.now() - start - runtimeMs,
    cpuMicros: process.cpuUsage(cpu),
    warmupReads: 5,
    mode,
    vus,
    stats,
    platform: os.platform(),
    cpu: os.cpus()[0].model,
    cores: os.cpus().length,
    invariants: "passed",
    event,
  };
  writeFileSync(
    file(run + ".trial.json"),
    JSON.stringify({ data, samples }, null, 2),
  );
  console.log(data);
  await db.reports.create({ data: { data } });
} finally {
  clearInterval(timer);
  server.close();
  await db.sessions.deleteMany({
    where: { uid: { in: sessions.map((s) => s.uid) } },
  });
  try {
    unlinkSync(input);
  } catch {}
  redis.disconnect();
  await db.$disconnect();
}
