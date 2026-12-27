import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { createServer } from "node:http";
import { app } from "./app";
import { env, db, redis } from "../../packages/shared/db";
const server = createServer(app);
// HTTP close waits for upgraded connections, even if a peer stops responding.
const upgraded = new Set<import("node:stream").Duplex>();
server.on("upgrade", (_, socket) => {
  upgraded.add(socket);
  socket.once("close", () => upgraded.delete(socket));
});
const io = new Server(server, {
  transports: ["websocket"],
  allowRequest: (q, cb) => cb(null, q.headers.origin === env.ORIGIN),
});
const sub = redis.duplicate({ commandTimeout: undefined }),
  pub = redis.duplicate(),
  adapter = redis.duplicate({ commandTimeout: undefined });
for (const client of [pub, sub, adapter]) client.on("error", () => {});
adapter.once("ready", () => io.adapter(createAdapter(pub, adapter)));
sub.on("ready", () => void sub.subscribe("availability").catch(() => {}));
sub.on("message", (_, id) => io.local.to(id).emit("refresh", id));
io.on("connection", (s) =>
  s.on("watch", async (id, ack) => {
    if (typeof id !== "string" || id.length !== 36 || s.rooms.size > 1) return;
    try {
      if (
        await db.events.findFirst({ where: { id, state: { not: "DRAFT" } } })
      ) {
        await s.join(id);
        if (typeof ack === "function") ack();
      }
    } catch {
      s.disconnect();
    }
  }),
);
server.requestTimeout = 20000;
server.listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
);
async function close() {
  if (app.locals.closing) return;
  app.locals.closing = true;
  const endUpgrades = setTimeout(() => {
    for (const peer of upgraded) peer.destroy();
  }, 2500);
  endUpgrades.unref();
  setTimeout(() => process.exit(1), 15000).unref();
  await io.close();
  clearTimeout(endUpgrades);
  for (const c of [redis, pub, sub, adapter]) c.disconnect();
  await db.$disconnect();
  process.disconnect?.();
}
process.once("SIGINT", close);
if (env.NODE_ENV === "test")
  process.on("message", (message) => {
    if (message === "drain") void close();
  });
process.once("SIGTERM", close);
