import assert from "node:assert/strict";
import { Redis } from "ioredis";
const origin = process.env.ORIGIN;
if (
  origin !== "https://127.0.0.1:34568" ||
  process.env.REDIS_URL !== "redis://127.0.0.1:56472/8"
)
  throw Error("Use isolated TLS fixture");
const endpoint = origin + "/api/v1";
const response = await fetch(origin + "/ready");
assert.equal(response.status, 200);
assert.match(response.headers.get("strict-transport-security"), /max-age/);
const headers = {
  "Content-Type": "application/json",
  "X-Forwarded-For": "192.0.2.10",
  Origin: origin,
};
const body = JSON.stringify({
  email: "admin@example.test",
  password: process.env.ADMIN_PASSWORD,
});
const login = await fetch(endpoint + "/auth/login", {
  method: "POST",
  headers,
  body,
});
assert.equal(login.status, 200);
const session = login.headers.get("set-cookie");
for (const part of ["Secure", "HttpOnly", "SameSite=Strict"])
  assert(session.includes(part));
headers.Cookie = session.split(";")[0];
const admin = await fetch(endpoint + "/admin", { headers });
assert.equal(admin.status, 200);
const wrong = await fetch(endpoint + "/auth/logout", {
  headers: { ...headers, Origin: "https://other.invalid" },
  method: "POST",
  body: "{}",
});
assert.equal(wrong.status, 403);
const unknown = await fetch(
  endpoint + "/reservations/" + crypto.randomUUID() + "/confirm",
  {
    method: "POST",
    headers: {
      ...headers,
      "Idempotency-Key": crypto.randomUUID(),
      "X-Simulation": "timeout",
    },
    body: "{}",
  },
);
assert.equal(unknown.status, 404);
assert.equal(
  (
    await fetch(endpoint + "/auth/logout", {
      method: "POST",
      headers,
      body: "{}",
    })
  ).status,
  200,
);
const redis = new Redis(process.env.REDIS_URL);
try {
  assert.equal(await redis.exists("limit:auth192.0.2.10"), 0);
  assert.equal(await redis.exists("limit:auth127.0.0.1"), 1);
} finally {
  redis.disconnect();
}
console.log(
  "PASS TLS, HSTS, production cookie, role, CSRF, simulation gating and proxy IP",
);
