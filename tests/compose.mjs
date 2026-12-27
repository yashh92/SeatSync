import { connect } from "node:net";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { io } from "socket.io-client";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { execFile, execFileSync } from "node:child_process";
const origin = "http://localhost:5173";
const project = process.env.COMPOSE_PROJECT_NAME;
if (!["stack", "seatsync-ci"].includes(project))
  throw Error("Use the isolated CI stack");
const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 20000,
    maxBuffer: 8000000,
  }).trim();
const ids = (service) =>
  docker("compose", "-p", project, "ps", "-q", service).split("\n");
const apis = ids("api"),
  workers = ids("worker");
assert.equal(apis.length, 2);
assert.equal(workers.length, 2);
const hosts = apis.map(
  (c) =>
    "http://" +
    docker(
      "inspect",
      "-f",
      "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
      c,
    ) +
    ":3000",
);
const clients = [];
async function call(
  path,
  body,
  cookie = "",
  base = origin,
  key = randomUUID(),
) {
  const r = await fetch(base + "/api/v1/" + path, {
    method: body ? "POST" : "GET",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      Cookie: cookie,
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
  });
  return {
    status: r.status,
    correlation: r.headers.get("x-request-id"),
    session: r.headers.get("set-cookie")?.split(";")[0],
    data: await r.json(),
  };
}
async function watch(base, event) {
  const s = io(base, {
    transports: ["websocket"],
    extraHeaders: { Origin: origin },
    reconnection: false,
    timeout: 5000,
  });
  clients.push(s);
  await s.timeout(8000).emitWithAck("watch", event);
  return s;
}
async function eventually(fn) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await sleep(120);
  }
  throw Error("Timed out waiting for committed state");
}
async function stopReplica(container) {
  await promisify(execFile)("docker", ["stop", "--time", "18", container], {
    timeout: 22000,
  });
  try {
    assert.equal(
      docker("inspect", "-f", "{{.State.ExitCode}}", container),
      "0",
    );
  } finally {
    docker("start", container);
  }
}
try {
  const { data: events } = await call("events");
  const event = events.find((e) => e.name === "Afterglow Live").id;
  const { data: rows } = await call("events/" + event + "/seats");
  const seats = [rows.find((r) => r.state === "AVAILABLE").id];
  const cookies = [];
  for (let i = 0; i < 4; i++) {
    const user = await call("auth/register", {
      email: randomUUID() + "@example.test",
      password: randomUUID(),
    });
    assert.equal(user.status, 200);
    cookies.push(user.session);
  }
  const sockets = await Promise.all(
    [...hosts, origin].map((base) => watch(base, event)),
  );
  const seen = new Set();
  sockets.forEach((s, i) =>
    s.on("refresh", (eid) => {
      if (eid === event) seen.add(i);
    }),
  );
  const race = await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      call("reservations", { event, seats }, cookies[i % 4]),
    ),
  );
  const win = race.findIndex((r) => r.status === 201);
  assert.equal(race.filter((r) => r.status === 201).length, 1);
  assert.equal(race.filter((r) => r.status === 409).length, 99);
  const logs = apis.map((c) => docker("logs", c));
  const distribution = logs.map(
    (log) =>
      race.filter((r) => r.correlation && log.includes(r.correlation)).length,
  );
  assert(distribution.every((n) => n > 0));
  assert.equal(distribution[0] + distribution[1], 100);
  await eventually(() => seen.size === 3);
  console.log(
    "PASS gateway distribution",
    distribution,
    "single hold, 99 conflicts, WebSocket delivery on both replicas and gateway",
  );
  const id = race[win].data.id,
    cookie = cookies[win % 4],
    key = randomUUID();
  const confirm = (base) =>
    call("reservations/" + id + "/confirm", {}, cookie, base, key);
  const paid = await confirm(hosts[0]);
  assert.equal(paid.status, 200);
  const replay = await confirm(hosts[1]);
  assert.deepEqual(replay.data, paid.data);
  const other = await call(
    "bookings/" + id,
    undefined,
    cookies[(win + 1) % 4],
    hosts[1],
  );
  assert.equal(other.status, 404);
  await eventually(
    async () =>
      (await call("notifications", undefined, cookie)).data.filter(
        (n) => n.message === "CONFIRMED · " + id,
      ).length === 1,
  );
  console.log(
    "PASS cross-replica payment replay, ownership and one confirmation notification",
  );
  clients.forEach((s) => s.disconnect());
  // Standalone WebSocket peer intentionally never acknowledges the server close.
  const peer = connect({
    host: new URL(hosts[0]).hostname,
    port: 3000,
    allowHalfOpen: true,
  });
  try {
    await once(peer, "connect");
    peer.write(
      [
        "GET /socket.io/?EIO=4&transport=websocket HTTP/1.1",
        "Host: localhost",
        "Origin: " + origin,
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Version: 13",
        "Sec-WebSocket-Key: " + randomBytes(16).toString("base64"),
        "",
        "",
      ].join("\r\n"),
    );
    const [handshake] = await once(peer, "data");
    assert.match(handshake.toString(), /^HTTP\/1\.1 101/);
    await stopReplica(apis[0]);
  } finally {
    peer.destroy();
  }
  await stopReplica(workers[0]);
  await eventually(async () => {
    try {
      return (await confirm(hosts[0])).status === 200;
    } catch {
      return false;
    }
  });
  assert.deepEqual((await confirm(origin)).data, paid.data);
  console.log(
    "PASS real SIGTERM, zero exit codes, container restart and durable payment replay",
  );
} finally {
  clients.forEach((s) => s.disconnect());
}
