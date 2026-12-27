import "./admin.css";
import { Brand, Status, Pager } from "./ui";
import { Link } from "react-router-dom";
import { useState, type FormEvent } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { api, read, money } from "./client";
import { transitions } from "../../packages/shared/domain";
type Venue = {
  name: string;
  id: string;
  sections: { name: string; id: string; _count: { physical: number } }[];
};
type Show = {
  name: string;
  id: string;
  venue: string;
  category: string;
  description: string;
  poster: string;
  opens: string;
  starts: string;
  closes: string;
  duration: number;
  rate: number;
  cap: number;
  room: number;
  state: string;
  capacity: number;
  sold: number;
  active: number;
  expired: number;
  revenue: number;
};
type Report = {
  strategy: string;
  mode: string;
  vus: number;
  requests: { rate: number; count: number };
  latency: Record<string, number>;
  conflicts: number;
  unexpected: number;
  profile?: string;
  overloaded?: number;
  confirmed: number;
  reserved: number;
  invariants: string;
  peakPending?: number;
};
type Data = {
  summary: {
    reservations: number;
    events: number;
    bookings: number;
    revenue: number;
  };
  venues: Venue[];
  events: Show[];
  reports: { data: Report }[];
  activity: { day: string; bookings: number }[];
  metrics: Record<string, unknown>;
  reservations: { id: string; state: string; total: number }[];
  audit: { id: number; action: string; created: string }[];
};
function Plot({ rows, series }: { rows: object[]; series: string[] }) {
  if (!rows.length) return <p>No measurements yet.</p>;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={rows}>
        <XAxis
          dataKey="label"
          fontSize={11}
          tickFormatter={(value: string) => value.split(" ")[0]}
        />
        <YAxis />
        <Tooltip />
        <Legend />
        {series.map((s, i) => (
          <Bar
            key={s}
            dataKey={s}
            fill={["#5041c6", "#15937c", "#c15226", "#7e85ae"][i]}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
function local(s: string | undefined, days: number) {
  const d = s ? new Date(s) : new Date(Date.now() + days * 86400000);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function Admin() {
  const tabs = [
    "Events",
    "Reservations",
    "Engineering Lab",
    "System health",
    "Audit log",
  ];
  const [tab, go] = useState(
    tabs.includes(decodeURI(location.hash.slice(1)))
      ? decodeURI(location.hash.slice(1))
      : tabs[0],
  );
  const [filter, filterBy] = useState("");
  const [profile, pickProfile] = useState("burst");
  const [history, move] = useState(0),
    [page, setPage] = useState(0),
    [editing, edit] = useState<Show>(),
    [mode, change] = useState<"venue" | "event">("event"),
    [busy, setBusy] = useState(false),
    [message, report] = useState(""),
    [sections, resize] = useState(1),
    [revision, revise] = useState<Venue>(),
    [key, reset] = useState(0);
  const q = read<Data>(
      "/admin?page=" + page + "&history=" + history,
      tab === "System health" ? 10000 : 0,
    ),
    d = q.data;
  async function save(path: string, body: object) {
    if (busy) return;
    setBusy(true);
    report("");
    try {
      await api("/admin/" + path, body);
      await q.refetch();
      report("Saved");
      edit(undefined);
      revise(undefined);
      resize(1);
      reset((n) => n + 1);
    } catch (e) {
      report(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!d) return <p>{q.error?.message || "Loading operations…"}</p>;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      get = (k: string) => String(f.get(k) || "");
    if (mode === "venue") {
      const list = Array.from({ length: sections }, (_, i) => ({
        name: get("section" + i).trim(),
        count: Number(get("count" + i)),
      }));
      if (new Set(list.map((x) => x.name)).size !== list.length)
        return report("Section names must be unique");
      return void save("venues", { name: get("name"), sections: list });
    }
    const body: Record<string, unknown> = {};
    for (const k of ["name", "category", "description", "poster"])
      body[k] = get(k);
    for (const k of ["opens", "closes", "starts"])
      body[k] = new Date(get(k)).toISOString();
    for (const k of ["duration", "room", "rate", "cap"])
      body[k] = Number(get(k));
    if (!editing) body.venue = get("venue");
    if (get("price")) {
      body.price = Number(get("price"));
      if (get("section")) body.section = get("section");
    }
    void save("events" + (editing ? "/" + editing.id : ""), body);
  }
  const results = d.reports
    .filter(({ data }) => (data.profile ?? "burst") === profile)
    .map(({ data: a }, i) => ({
      label: "#" + (i + 1) + " " + a.strategy + " " + a.vus + " " + a.mode,
      Throughput: Math.round(a.requests.rate),
      Median: a.latency.med,
      P95: a.latency["p(95)"],
      P99: a.latency["p(99)"],
      Pending: a.peakPending,
      Conflicts: a.conflicts,
      Errors: a.unexpected,
      Overload: a.overloaded,
      Holds: a.reserved,
      Bookings: a.confirmed,
    }));
  const v = d.venues.find((v) => v.id === editing?.venue);
  const visible = d.events.filter((e) =>
    (e.name + " " + e.state + " " + e.category)
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  const reports = d.reports.filter(
    (x) => (x.data.profile ?? "burst") === profile,
  );
  function switchTab(s: string) {
    go(s);
    window.history.replaceState(null, "", "#" + encodeURIComponent(s));
    window.scrollTo(0, 0);
  }
  return (
    <>
      <aside className="sidebar">
        <Brand />
        <small>Management</small>
        <nav>
          {tabs.map((s) => (
            <button
              aria-current={tab === s ? "page" : undefined}
              key={s}
              onClick={() => switchTab(s)}
            >
              {s}
            </button>
          ))}
        </nav>
        <Link to="/">← Ticket store</Link>
      </aside>
      <div className="workspace">
        <div className="line">
          <h1>{tab}</h1>
          <button onClick={() => q.refetch()} disabled={q.isFetching}>
            {q.isFetching ? "Updating…" : "Refresh"}
          </button>
        </div>
        {q.error && <p role="alert">{q.error.message}</p>}
        {tab === "Events" && (
          <>
            <div className="metrics">
              {[
                ["Events", d.summary.events],
                ["Bookings", d.summary.bookings],
                ["Simulated revenue", money(d.summary.revenue)],
              ].map(([k, n]) => (
                <div key={k}>
                  <small>{k}</small>
                  <b>{n}</b>
                </div>
              ))}
            </div>
            <div className="admin-grid">
              <div className="min-w-0">
                <section className="card">
                  <div className="tools">
                    <h2>Inventory</h2>
                    <input
                      type="search"
                      placeholder="Filter this page"
                      aria-label="Filter inventory"
                      value={filter}
                      onChange={(e) => filterBy(e.target.value)}
                    />
                  </div>
                  <div className="scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Event</th>
                          <th>Occupancy</th>
                          <th>Holds</th>
                          <th>Controls</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((s) => (
                          <tr key={s.id}>
                            <td>
                              <b>{s.name}</b>
                              <small>
                                {new Date(s.starts).toLocaleDateString()}
                              </small>
                              <Status value={s.state} />
                            </td>
                            <td>
                              {s.sold} / {s.capacity}
                              <progress max={s.capacity} value={s.sold} />
                              <small>{money(s.revenue)}</small>
                            </td>
                            <td>
                              {s.active} active
                              <small>{s.expired} expired</small>
                            </td>
                            <td>
                              {transitions[s.state]?.length ? (
                                <>
                                  <button
                                    aria-label={"Edit " + s.name}
                                    onClick={() => {
                                      edit(s);
                                      change("event");
                                      report("");
                                      document
                                        .getElementById("editor")
                                        ?.scrollIntoView();
                                    }}
                                  >
                                    Edit
                                  </button>
                                  <select
                                    disabled={busy}
                                    aria-label={"Change status of " + s.name}
                                    value=""
                                    onChange={(e) => {
                                      const state = e.target.value;
                                      if (
                                        state &&
                                        (state !== "CANCELLED" ||
                                          confirm("Cancel " + s.name + "?"))
                                      )
                                        void save("events/" + s.id, { state });
                                    }}
                                  >
                                    <option value="">Change status</option>
                                    {transitions[s.state].map((state) => (
                                      <option key={state} value={state}>
                                        {state.replaceAll("_", " ")}
                                      </option>
                                    ))}
                                  </select>
                                </>
                              ) : (
                                "Closed"
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!visible.length && <p>No events match this page.</p>}
                  <Pager
                    page={page}
                    move={setPage}
                    more={(page + 1) * 20 < d.summary.events}
                  />
                </section>
                <section className="card">
                  <h2>Bookings by day</h2>
                  <Plot
                    rows={d.activity
                      .map((a) => ({
                        label: a.day.slice(0, 10),
                        Bookings: a.bookings,
                      }))
                      .reverse()}
                    series={["Bookings"]}
                  />
                </section>
              </div>
              <section id="editor" className="card self-start">
                <button
                  onClick={() => {
                    change("event");
                    edit(undefined);
                    reset((n) => n + 1);
                  }}
                >
                  New event
                </button>
                <button
                  onClick={() => {
                    change("venue");
                    revise(undefined);
                    resize(1);
                  }}
                >
                  New venue
                </button>
                <form
                  key={mode + (editing?.id || "") + key + (revision?.id || "")}
                  className="grid gap-3"
                  onSubmit={submit}
                >
                  <h2>
                    {mode === "venue"
                      ? "Venue layout"
                      : editing
                        ? "Edit event"
                        : "Create event"}
                  </h2>
                  {mode === "venue" && (
                    <label>
                      Copy existing layout
                      <select
                        value={revision?.id || ""}
                        onChange={(e) => {
                          const x = d.venues.find(
                            (y) => y.id === e.target.value,
                          );
                          revise(x);
                          resize(x?.sections.length || 1);
                        }}
                      >
                        <option value="">Empty layout</option>
                        {d.venues.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                      <small>
                        Saving creates a separate venue. Existing events keep
                        their seats.
                      </small>
                    </label>
                  )}
                  <label>
                    Name
                    <input
                      name="name"
                      required
                      maxLength={100}
                      defaultValue={
                        mode === "venue"
                          ? revision
                            ? revision.name + " revision"
                            : ""
                          : editing?.name
                      }
                    />
                  </label>
                  {mode === "venue" ? (
                    <>
                      {Array.from({ length: sections }, (_, i) => (
                        <div className="grid grid-cols-2 gap-3" key={i}>
                          <label>
                            Section {i + 1}
                            <input
                              required
                              name={"section" + i}
                              defaultValue={
                                revision?.sections[i]?.name ||
                                (!i ? "Main" : "")
                              }
                            />
                          </label>
                          <label>
                            Seats
                            <input
                              required
                              type="number"
                              min={1}
                              max={500}
                              name={"count" + i}
                              defaultValue={
                                revision?.sections[i]?._count.physical || 50
                              }
                            />
                          </label>
                        </div>
                      ))}
                      <button
                        type="button"
                        disabled={sections >= 10}
                        onClick={() => resize(sections + 1)}
                      >
                        Add section
                      </button>
                      <button
                        type="button"
                        disabled={sections === 1}
                        onClick={() => resize(sections - 1)}
                      >
                        Remove last section
                      </button>
                    </>
                  ) : (
                    <>
                      {!editing && (
                        <label>
                          Venue
                          <select required name="venue">
                            {d.venues.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label>
                        Category
                        <input
                          name="category"
                          required
                          defaultValue={editing?.category || "Concerts"}
                        />
                      </label>
                      <label>
                        Description
                        <textarea
                          name="description"
                          maxLength={1500}
                          defaultValue={editing?.description}
                        />
                      </label>
                      <label>
                        Poster URL
                        <input
                          type="url"
                          name="poster"
                          defaultValue={editing?.poster}
                        />
                      </label>
                      {(["opens", "closes", "starts"] as const).map((k, i) => (
                        <label key={k}>
                          {["Sales open", "Sales close", "Starts"][i]}
                          <input
                            required
                            type="datetime-local"
                            name={k}
                            defaultValue={local(editing?.[k], i)}
                          />
                        </label>
                      ))}
                      {editing && (
                        <label>
                          Apply new price to
                          <select name="section">
                            <option value="">All sections</option>
                            {v?.sections.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label>
                        Ticket price in cents
                        <input
                          type="number"
                          min={0}
                          max={10000000}
                          name="price"
                          required={!editing}
                          placeholder="Leave unchanged"
                          defaultValue={editing ? undefined : 2500}
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        {(["duration", "cap", "room", "rate"] as const).map(
                          (k, i) => (
                            <label key={k}>
                              {
                                [
                                  "Hold seconds",
                                  "Tickets per user",
                                  "Room capacity (0 off)",
                                  "Admissions per second",
                                ][i]
                              }
                              <input
                                type="number"
                                required
                                name={k}
                                min={i === 2 ? 0 : 1}
                                max={[3600, 100, 5000, 500][i]}
                                defaultValue={editing?.[k] ?? [300, 6, 0, 2][i]}
                              />
                            </label>
                          ),
                        )}
                      </div>
                    </>
                  )}
                  <button disabled={busy} className="primary">
                    Save
                  </button>
                </form>
                <p role="status">{message}</p>
              </section>
            </div>
          </>
        )}
        {tab === "Engineering Lab" && (
          <>
            <p>
              Local k6 measurements · Simulated workloads. Request throughput
              includes rejected requests.
            </p>
            <label>
              Workload profile
              <select
                value={profile}
                onChange={(e) => pickProfile(e.target.value)}
              >
                {["burst", "spike", "soak"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <p>
              Trial numbers match the table below. Hover or tap for strategy,
              virtual users and workload. Single bursts do not measure
              sustainable capacity.
            </p>
            {[
              ["Completed requests per second", "Throughput"],
              ["Latency in milliseconds", "Median", "P95", "P99"],
              ["Outcomes", "Holds", "Bookings", "Conflicts", "Errors"],
              ["Overload responses (429 or 503)", "Overload"],
              ["Peak pending outbox records", "Pending"],
            ].map(([title, ...series]) => (
              <section className="card p-5 my-5" key={title}>
                <h2>{title}</h2>
                <Plot
                  rows={results.filter(
                    (r) =>
                      title !== "Peak pending outbox records" ||
                      r.Pending !== undefined,
                  )}
                  series={series}
                />
              </section>
            ))}
            <section className="card">
              <h2>Trial comparison</h2>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Trial",
                        "Mode",
                        "VUs",
                        "HTTP req/s",
                        "p50 ms",
                        "p95 ms",
                        "p99 ms",
                        "Holds",
                        "Bookings",
                        "Conflicts",
                        "Overload",
                        "Unexpected",
                        "Invariants",
                      ].map((t) => (
                        <th key={t}>{t}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map(({ data: r }, i) => (
                      <tr key={i}>
                        <td>
                          #{i + 1} {r.strategy}
                        </td>
                        <td>{r.mode}</td>
                        <td>{r.vus}</td>
                        <td>{r.requests.rate.toFixed(1)}</td>
                        {["med", "p(95)", "p(99)"].map((k) => (
                          <td key={k}>{r.latency[k]?.toFixed(1) ?? "—"}</td>
                        ))}
                        <td>{r.reserved}</td>
                        <td>{r.confirmed}</td>
                        <td>{r.conflicts}</td>
                        <td>{r.overloaded ?? "—"}</td>
                        <td>{r.unexpected}</td>
                        <td>{r.invariants}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <small>
                — indicates an unrecorded measurement. Latency values are HTTP
                percentiles.
              </small>
            </section>
            <button onClick={() => switchTab("System health")}>
              View worker and system metrics
            </button>
            <details className="card">
              <summary>Recorded reports</summary>
              <pre>{JSON.stringify(d.reports, null, 2)}</pre>
            </details>
          </>
        )}
        {tab === "System health" && (
          <>
            <div className="metrics">
              {[
                ["Redis", "redis"],
                ["Pending outbox", "pending"],
                ["Delayed jobs", "delayed"],
                ["Outbox lag (s)", "lag"],
                ["Repeated failures", "failures"],
                ["DB connections", "connections"],
                ["Lock waiters", "waiting"],
                ["Transaction retries", "retries"],
                ["Requests in flight", "inFlight"],
              ].map(([k, v]) => (
                <div key={v}>
                  <small>{k}</small>
                  <b>{String(d.metrics[v] ?? "—")}</b>
                </div>
              ))}
            </div>
            <section className="card">
              <h2>Operational alerts</h2>
              {(d.metrics.alerts as string[]).join(" · ") || "No active alerts"}
            </section>
            <details className="card">
              <summary>All metrics</summary>
              <pre>{JSON.stringify(d.metrics, null, 2)}</pre>
            </details>
          </>
        )}
        {tab === "Reservations" && (
          <section className="card">
            <h2>Latest reservations</h2>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Reservation</th>
                    <th>Status</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {d.reservations.map((h) => (
                    <tr key={h.id}>
                      <td>{h.id}</td>
                      <td>
                        <Status value={h.state} />
                      </td>
                      <td>{money(h.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!d.reservations.length && <p>No reservations yet.</p>}
            <div className="flex gap-2 mt-4">
              <button disabled={!history} onClick={() => move(history - 1)}>
                Newer reservations
              </button>
              <button
                disabled={(history + 1) * 20 >= d.summary.reservations}
                onClick={() => move(history + 1)}
              >
                Older reservations
              </button>
            </div>
          </section>
        )}
        {tab === "Audit log" && (
          <section className="card">
            <h2>Recent changes</h2>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Action</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {d.audit.map((a) => (
                    <tr key={a.id}>
                      <td>{a.id}</td>
                      <td>{a.action}</td>
                      <td>{new Date(a.created).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!d.audit.length && <p>No changes yet.</p>}
            <a
              href="/api/v1/admin/audit/export"
              className="inline-block primary my-5"
            >
              Download audit records
            </a>
            <details>
              <summary>Audit details</summary>
              <pre>{JSON.stringify(d.audit, null, 2)}</pre>
            </details>
          </section>
        )}
      </div>
    </>
  );
}
