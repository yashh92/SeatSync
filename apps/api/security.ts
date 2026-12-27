import { Router, type RequestHandler } from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { z } from "zod";
import {
  db,
  env,
  redis,
  stats,
  log,
  deadline,
  observe,
} from "../../packages/shared/db";
export class Http extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const digest = (x: string) => createHash("sha256").update(x).digest("hex");
const credentials = z.object({
  email: z.string().email().max(200).toLowerCase(),
  password: z
    .string()
    .min(10)
    .refine((v) => Buffer.byteLength(v) <= 72),
});
const cookie = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: env.NODE_ENV === "production",
  path: "/api/v1",
};

export const guard: RequestHandler = async (req, res, next) => {
  const id = randomUUID(),
    start = Date.now();
  res.set({ "X-Request-ID": id, "Cache-Control": "no-store" });
  if (stats.inFlight >= env.LIMIT) {
    stats.requests++;
    stats.errors++;
    throw new Http(503, "Busy");
  }
  stats.inFlight++;
  stats.requests++;
  res.once("close", () => {
    stats.inFlight--;
    observe(stats.responseMs, Date.now() - start);
    stats.ms += Date.now() - start;
    if (res.statusCode >= 500) stats.errors++;
    if (res.statusCode === 409) stats.conflicts++;
    log.info({ id, status: res.statusCode, ms: Date.now() - start }, "request");
  });
  if (
    req.method !== "GET" &&
    (req.get("origin") !== env.ORIGIN || !req.is("application/json"))
  )
    throw new Http(403, "Origin or content type");
  const canonical = req.path.toLowerCase();
  const group =
    canonical.startsWith("/auth/") && req.method === "POST"
      ? "auth"
      : canonical.startsWith("/admin")
        ? "admin"
        : req.method === "POST"
          ? "write"
          : "read";
  for (const [scope, max] of [
    ["global", 1200],
    [group, { auth: 30, admin: 150, write: 300, read: 900 }[group]],
  ] as const) {
    const n = await redis
      .eval(
        "local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('expire',KEYS[1],60) end return n",
        1,
        "limit:" + scope + req.ip,
      )
      .catch(() => null);
    if (n === null && group === "auth" && !req.path.endsWith("logout"))
      throw new Http(503, "Login unavailable");
    if (Number(n) > max) throw new Http(429, "Slow down");
  }
  const token = digest(
    req.get("cookie")?.match(/(?:^|; *)sid=([a-f0-9]+)/)?.[1] || "",
  );
  const session = await db.sessions.findFirst({
    where: { token, expires: { gt: new Date() } },
    select: { users: { select: { id: true, email: true, admin: true } } },
  });
  res.locals.user = session?.users;
  res.locals.token = token;
  if (req.path.toLowerCase().startsWith("/admin") && !session?.users.admin)
    throw new Http(403, "Administrator required");
  if (
    !session &&
    !(req.method === "GET" && req.path === "/categories") &&
    !["/auth/register", "/auth/login"].includes(req.path) &&
    !(req.method === "GET" && /^\/events(\/[^/]+(\/seats)?)?$/.test(req.path))
  )
    throw new Http(401, "Sign in required");
  if (Date.now() - start >= env.REQUEST_MS)
    throw new Http(503, "Deadline exceeded");
  deadline.run(start + env.REQUEST_MS, next);
};
export const auth = Router();
auth.get("/me", (_, r) => r.json(r.locals.user));
auth.post("/logout", async (_, r) => {
  await db.sessions.deleteMany({ where: { token: r.locals.token } });
  r.clearCookie("sid", cookie).json({ ok: true });
});
auth.post("/account", async (q, r) => {
  const input = credentials
    .extend({ newPassword: credentials.shape.password.optional() })
    .strict()
    .parse(q.body);
  const user = await db.users.findUniqueOrThrow({
    where: { id: r.locals.user.id },
  });
  if (!(await compare(input.password, user.password)))
    throw new Http(403, "Check your current password");
  const password = input.newPassword
    ? await hash(input.newPassword, 12)
    : user.password;
  await db.$transaction(async (t) => {
    const updated = await t.users.updateMany({
      where: { id: user.id, password: user.password, email: user.email },
      data: { email: input.email, password },
    });
    if (!updated.count) throw new Http(409, "Account changed");
    await t.sessions.deleteMany({ where: { uid: user.id } });
  });
  r.clearCookie("sid", cookie).json({ ok: true });
});
for (const op of ["login", "register"])
  auth.post("/" + op, async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const user =
      op === "register"
        ? await db.users.create({
            data: { email, password: await hash(password, 12) },
          })
        : await db.users.findUnique({ where: { email } });
    if (!user || (op === "login" && !(await compare(password, user.password))))
      throw new Http(401, "Invalid credentials");
    const sid = randomBytes(32).toString("hex");
    await db.$transaction(async (t) => {
      const [current] = await t.$queryRaw<
        { password: string; email: string }[]
      >`select password,email from users where id=${user.id} for share`;
      if (current?.password !== user.password || current.email !== user.email)
        throw new Http(401, "Credentials changed");
      await t.sessions.create({
        data: {
          token: digest(sid),
          uid: user.id,
          expires: new Date(Date.now() + 86400000),
        },
      });
    });
    res
      .cookie("sid", sid, { ...cookie, maxAge: 86400000 })
      .json({ id: user.id, email, admin: user.admin });
  });
