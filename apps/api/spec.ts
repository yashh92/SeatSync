type Schema = Record<string, unknown>;
const text = { type: "string" },
  integer = { type: "integer" },
  boolean = { type: "boolean" },
  id = { ...text, format: "uuid" },
  date = { ...text, format: "date-time" };
const obj = (properties: Schema, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
});
const list = (items: Schema) => ({ type: "array", items });
const auth = {
  email: { ...text, format: "email" },
  password: { ...text, minLength: 10, writeOnly: true },
};
const user = obj({ id, email: auth.email, admin: boolean }),
  ok = obj({ ok: boolean });
const section = obj(
  { name: text, count: { ...integer, minimum: 1, maximum: 500 } },
  ["name", "count"],
);
const layout = obj(
  { name: text, sections: { ...list(section), minItems: 1, maxItems: 10 } },
  ["name", "sections"],
);
const venue = obj({ id, name: text }),
  state = {
    ...text,
    enum: [
      "DRAFT",
      "PUBLISHED",
      "SALES_OPEN",
      "SALES_CLOSED",
      "CANCELLED",
      "COMPLETED",
    ],
  };
const configuration = {
  name: text,
  description: text,
  category: text,
  poster: text,
  starts: date,
  opens: date,
  closes: date,
  cap: integer,
  room: integer,
  rate: integer,
  duration: integer,
};
const event = obj({ ...configuration, id, state, venue: id, venues: venue });
const seat = obj({
  id,
  label: text,
  version: integer,
  price: integer,
  section: text,
  state: { ...text, enum: ["AVAILABLE", "HELD", "MINE", "BOOKED"] },
});
const hold = obj({
  id,
  uid: id,
  event: id,
  created: date,
  expires: date,
  now: date,
  qty: integer,
  total: integer,
  state: text,
  events: event,
  items: list(obj({ label: text, seat: id, price: integer })),
});
const mutation = obj({
  id,
  status: integer,
  total: integer,
  state: text,
  expires: date,
});
const admission = obj({
  position: integer,
  expires: { type: "integer", format: "int64" },
  token: text,
});
const metrics = obj({
  requests: integer,
  conflicts: integer,
  retries: integer,
  errors: integer,
  connections: integer,
  waiting: integer,
  pending: integer,
  failures: integer,
  redis: text,
  alerts: list(text),
  acquireMs: list(integer),
  responseMs: list(integer),
});
const admin = obj({
  page: integer,
  summary: obj({ bookings: integer, events: integer, revenue: integer }),
  metrics,
  venues: list(venue),
  events: list(event),
  activity: list(obj({ day: date, bookings: integer })),
  reports: list(obj({ id: integer, data: obj({}) })),
  reservations: list(hold),
  audit: list(obj({ id: integer, action: text, created: date })),
});
const failures: Record<number, string> = {
  400: "Invalid input",
  401: "Sign in required",
  402: "PAYMENT_FAILED",
  403: "Administrator required",
  404: "Not found",
  409: "Unavailable seats",
  413: "Body too large",
  429: "Slow down",
  503: "Service unavailable",
  504: "Unknown outcome",
};
const paths: Record<string, Record<string, unknown>> = {};
const query = (name: string, schema: Schema) => ({ in: "query", name, schema });
function route(
  path: string,
  summary: string,
  response: Schema,
  input?: Schema,
  access: "public" | "user" | "admin" = "user",
  type = "application/json",
) {
  const method = input ? "post" : "get",
    critical = input && path.startsWith("/reservations"),
    creation = path === "/reservations" && input;
  const parameters: Schema[] = [];
  if (path.includes("{id}"))
    parameters.push({ in: "path", name: "id", schema: id, required: true });
  if (input)
    parameters.push({
      in: "header",
      name: "Origin",
      schema: text,
      required: true,
    });
  if (critical)
    parameters.push({
      in: "header",
      name: "Idempotency-Key",
      schema: { ...text, pattern: "^[a-zA-Z0-9_-]{8,100}$" },
      required: true,
    });
  if (creation)
    parameters.push({
      in: "header",
      name: "X-Admission",
      description: "Required for protected events",
      schema: text,
    });
  if (
    !input &&
    ["/events", "/reservations", "/bookings", "/admin"].includes(path)
  )
    parameters.push(query("page", { ...integer, minimum: 0, maximum: 5000 }));
  if (path === "/events")
    parameters.push(query("category", text), query("q", text));
  if (path.endsWith("export")) parameters.push(query("after", integer));
  const responses: Record<string, unknown> = {
    [creation ? 201 : 200]: {
      description: "Success",
      content: { [type]: { schema: response } },
    },
  };
  for (const [code, error] of Object.entries(failures)) {
    if (["402", "504"].includes(code) && !path.endsWith("confirm")) continue;
    responses[code] = {
      description: error,
      content: {
        "application/json": {
          schema: obj({ error: text, unavailable: list(id) }),
          example: { error },
        },
      },
    };
  }
  paths[path] ??= {};
  paths[path][method] = {
    summary,
    security: access === "public" ? [] : [{ session: [] }],
    description:
      access === "admin"
        ? "Administrator session required"
        : critical
          ? "Retry an unknown outcome using the original key and body. Amounts are USD cents."
          : summary,
    parameters,
    ...(input
      ? {
          requestBody: {
            required: true,
            content: { "application/json": { schema: input } },
          },
        }
      : {}),
    responses,
  };
}
for (const action of ["login", "register"])
  route(
    "/auth/" + action,
    action,
    user,
    obj(auth, ["email", "password"]),
    "public",
  );
route(
  "/auth/account",
  "Update email or password and revoke sessions",
  ok,
  obj({ ...auth, newPassword: auth.password }, ["email", "password"]),
);
route("/auth/me", "Current user", user);
route("/auth/logout", "Revoke current session", ok, obj({}));
route(
  "/categories",
  "Upcoming event categories",
  list(text),
  undefined,
  "public",
);
route("/events", "Find events", list(event), undefined, "public");
route("/events/{id}", "Event details", event, undefined, "public");
route(
  "/events/{id}/seats",
  "Current seat snapshot",
  list(seat),
  undefined,
  "public",
);
for (const action of ["join", "status", "leave"])
  route(
    "/events/{id}/queue/" + action,
    "Waiting room " + action,
    admission,
    action === "status" ? undefined : obj({}),
  );
route(
  "/reservations",
  "Reserve a complete seat group",
  mutation,
  obj(
    {
      event: id,
      seats: { ...list(id), uniqueItems: true, minItems: 1, maxItems: 12 },
    },
    ["event", "seats"],
  ),
);
for (const name of ["bookings", "reservations"]) {
  route("/" + name, "My " + name, list(hold));
  route("/" + name + "/{id}", "Read own " + name, hold);
}
for (const action of ["cancel", "confirm"])
  route(
    "/reservations/{id}/" + action,
    action + " reservation",
    mutation,
    obj({}),
  );
route("/bookings/{id}/ticket", "Digital ticket", hold);
route(
  "/notifications",
  "Recent notifications",
  list(obj({ id, uid: id, message: text, created: date })),
);
route("/metrics", "Operations metrics", metrics, undefined, "admin");
route(
  "/metrics/prometheus",
  "Prometheus scrape",
  text,
  undefined,
  "admin",
  "text/plain",
);
route("/admin", "Operations dashboard", admin, undefined, "admin");
route(
  "/admin/audit/export",
  "Audit NDJSON in batches of 500, next ID in X-Next-Cursor",
  text,
  undefined,
  "admin",
  "application/x-ndjson",
);
route("/admin/venues", "Create immutable venue layout", venue, layout, "admin");
route(
  "/admin/events",
  "Create a draft",
  event,
  obj({ ...configuration, venue: id, price: integer }, [
    "name",
    "description",
    "category",
    "venue",
    "price",
    "starts",
    "opens",
    "closes",
  ]),
  "admin",
);
route(
  "/admin/events/{id}",
  "Update event or reprice a section",
  event,
  obj({ ...configuration, state, price: integer, section: id }),
  "admin",
);
export const spec = {
  openapi: "3.0.3",
  info: { title: "SeatSync", version: "1.1.0" },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: { session: { type: "apiKey", in: "cookie", name: "sid" } },
  },
  paths,
};
