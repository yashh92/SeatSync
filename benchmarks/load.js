import { sleep } from "k6";
import http from "k6/http";
import { Counter } from "k6/metrics";
import exec from "k6/execution";
const data = JSON.parse(open(__ENV.INPUT));
const { event, users, seats, mode } = data;
const overloaded = new Counter("overloaded"),
  offered = new Counter("offered"),
  success = new Counter("reserved"),
  conflicts = new Counter("conflicts"),
  errors = new Counter("unexpected"),
  paid = new Counter("confirmed");
export const options = {
  scenarios: {
    race:
      data.profile === "burst"
        ? { executor: "per-vu-iterations", vus: users.length, iterations: 1 }
        : data.profile === "soak"
          ? {
              executor: "constant-vus",
              vus: users.length,
              duration: data.seconds + "s",
            }
          : {
              executor: "ramping-vus",
              startVUs: 1,
              stages: [
                { duration: "2s", target: users.length },
                { duration: data.seconds + "s", target: users.length },
                { duration: "2s", target: 1 },
                { duration: "5s", target: 1 },
              ],
            },
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)"],
};
export default function () {
  const i = exec.scenario.iterationInTest;
  if (data.profile === "soak") sleep(1);
  const headers = {
    Origin: data.origin,
    Cookie: "sid=" + users[i % users.length],
    "Content-Type": "application/json",
    "Idempotency-Key": "bench-key-" + i,
  };
  const url = data.base;
  const j = i % seats.length;
  const selected =
    mode === "hot"
      ? [seats[0]]
      : mode === "overlap"
        ? [seats[j], seats[(j + 1) % seats.length]]
        : [seats[j]];
  if (mode === "mixed")
    http.get(url + "events/" + event + "/seats", { headers });
  offered.add(1);
  const r = http.post(
    url + "reservations",
    JSON.stringify({ event, seats: selected }),
    { headers },
  );
  success.add(Number(r.status === 201));
  conflicts.add(Number(r.status === 409));
  overloaded.add(Number([429, 503].includes(r.status)));
  errors.add(Number(![201, 409, 429, 503].includes(r.status)));
  paid.add(0);
  if (r.status === 201 && data.profile !== "burst" && mode === "cycle") {
    const cancel = http.post(
      url + "reservations/" + r.json("id") + "/cancel",
      "{}",
      { headers },
    );
    errors.add(Number(cancel.status !== 200));
  }
  if (r.status === 201 && ["pay", "mixed", "repeat"].includes(mode)) {
    const path = url + "reservations/" + r.json("id") + "/confirm";
    const p = http.post(path, "{}", { headers });
    paid.add(Number(p.status === 200));
    errors.add(Number(p.status !== 200));
    if (mode === "repeat")
      errors.add(Number(http.post(path, "{}", { headers }).status !== 200));
  }
}
export function handleSummary(d) {
  const m = d.metrics;
  return {
    [__ENV.OUTPUT]: JSON.stringify({
      offered: m.offered.values,
      overloaded: m.overloaded.values.count,
      requests: m.http_reqs.values,
      latency: m.http_req_duration.values,
      reserved: m.reserved.values.count,
      confirmed: m.confirmed.values.count,
      conflicts: m.conflicts.values.count,
      unexpected: m.unexpected.values.count,
    }),
  };
}
