import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { io } from "socket.io-client";
import {
  api,
  client,
  Failure,
  money,
  read,
  type EventInfo,
  type User,
  type Hold,
} from "./client";
type Seat = {
  id: string;
  state: string;
  section: string;
  label: string;
  price: number;
  version: number;
};
function useSubmit() {
  const [busy, set] = useState(false),
    [error, report] = useState("");
  const nav = useNavigate();
  async function submit(
    path: string,
    data: object,
    headers: Record<string, string> = {},
  ) {
    const storage = JSON.stringify([
      path,
      data,
      headers["X-Simulation"] === "decline",
    ]);
    const key = sessionStorage.getItem(storage) || crypto.randomUUID();
    sessionStorage.setItem(storage, key);
    set(true);
    report("");
    try {
      const r = await api(path, data, { ...headers, "Idempotency-Key": key });
      sessionStorage.removeItem(storage);
      nav("/checkout/" + r.id);
    } catch (e) {
      if (e instanceof Failure && e.status < 500) {
        sessionStorage.removeItem(storage);
        report(e.message);
      } else
        report("Outcome unknown. Check My bookings or retry the same action.");
    } finally {
      set(false);
      void client.invalidateQueries();
    }
  }
  return { submit, busy, error, report };
}
export function Seats({ user }: { user?: User }) {
  const { id } = useParams(),
    path = "/events/" + id;
  const event = read<EventInfo>(path, 15000),
    e = event.data;
  const room = read<{ token: string; position: number }>(
    path + "/queue/status",
    3000,
    !!e?.room && !!user,
  );
  const [selected, pick] = useState<string[]>([]);
  const { submit, busy, error, report } = useSubmit();
  const map = read<Seat[]>(path + "/seats", 6000);
  useEffect(() => {
    const socket = io({ transports: ["websocket"] });
    const refresh = () =>
      void client.invalidateQueries({ queryKey: [path + "/seats"] });
    socket
      .on("connect", () => socket.emit("watch", id, refresh))
      .on("refresh", refresh);
    return () => {
      socket.disconnect();
    };
  }, [id]);
  const available =
    map.data?.filter(
      (s) => selected.includes(s.id) && s.state === "AVAILABLE",
    ) || [];
  useEffect(() => {
    if (map.data && available.length !== selected.length) {
      pick(available.map((s) => s.id));
      report("A selected seat is no longer available.");
    }
  }, [map.data]);
  if (!e) return <p>{event.error?.message || "Loading event…"}</p>;
  const queued = !!e.room && !room.data?.token;
  return (
    <>
      <Link to="/">← All events</Link>
      <h1>{e.name}</h1>
      <p>
        {e.venues.name} · {new Date(e.starts).toLocaleString()}
      </p>
      <p>{e.description}</p>
      <div className="grid lg:grid-cols-[1fr_300px] gap-6 mt-8">
        <section className="card p-6 min-w-0">
          <div className="stage">STAGE</div>
          <div className="flex flex-wrap gap-3 justify-center">
            {["AVAILABLE", "SELECTED", "HELD", "MINE", "BOOKED"].map((s) => (
              <small key={s}>
                <i className={s} /> {s}
              </small>
            ))}
          </div>
          {map.error?.message}
          {Object.entries(Object.groupBy(map.data || [], (s) => s.section)).map(
            ([name, rows]) => (
              <div key={name}>
                <h3>
                  {name} · {money(rows![0].price)}
                </h3>
                <div className="seatgrid">
                  {rows?.map((s) => (
                    <button
                      key={s.id}
                      className={
                        "seat " +
                        (selected.includes(s.id) ? "SELECTED" : s.state)
                      }
                      aria-pressed={selected.includes(s.id)}
                      aria-label={s.label + " " + s.state}
                      disabled={s.state !== "AVAILABLE" || busy}
                      onClick={() =>
                        pick(
                          selected.includes(s.id)
                            ? selected.filter((x) => x !== s.id)
                            : [...selected, s.id],
                        )
                      }
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            ),
          )}
        </section>
        <aside className="card p-6 self-start sticky top-3 grid gap-4">
          <h2>Your selection</h2>
          {available.map((s) => (
            <p key={s.id}>
              {s.label} <b className="float-right">{money(s.price)}</b>
            </p>
          ))}
          <p>Estimate · {money(available.reduce((a, b) => a + b.price, 0))}</p>
          <small>
            Seats are held only after checkout starts. Limit{" "}
            {Math.min(e.cap, 12)}.
          </small>
          {!user ? (
            <Link
              className="primary"
              to="/account"
              state={{ from: location.pathname }}
            >
              Sign in to reserve
            </Link>
          ) : queued ? (
            <>
              <p>
                Waiting room ·{" "}
                {room.data && room.data.position > 0
                  ? "Position " + room.data?.position
                  : "Admission required"}
              </p>
              {["join", "leave"].map((a) => (
                <button
                  key={a}
                  onClick={() =>
                    api(path + "/queue/" + a, {})
                      .then(() => room.refetch())
                      .catch(() => report("Waiting room unavailable"))
                  }
                >
                  {a}
                </button>
              ))}
            </>
          ) : (
            <button
              className="primary"
              disabled={
                !available.length ||
                busy ||
                e.state !== "SALES_OPEN" ||
                available.length > Math.min(12, e.cap)
              }
              onClick={() =>
                submit(
                  "/reservations",
                  { event: id, seats: available.map((s) => s.id).sort() },
                  room.data?.token ? { "X-Admission": room.data.token } : {},
                )
              }
            >
              Start checkout
            </button>
          )}
          <p role="alert">{error}</p>
        </aside>
      </div>
    </>
  );
}
export function Checkout() {
  const path = "/reservations/" + useParams().id;
  const q = read<Hold>(path, 5000),
    h = q.data;
  const [now, tick] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const { busy, submit, error } = useSubmit();
  if (!h) return <p>{q.error?.message || "Loading…"}</p>;
  const seconds = Math.max(
    0,
    Math.ceil(
      (Date.parse(h.expires) - Date.parse(h.now) - now + q.dataUpdatedAt) /
        1000,
    ),
  );
  return (
    <section className="card max-w-xl mx-auto p-8 grid gap-4">
      <small>{h.state}</small>
      <h1>{h.state === "CONFIRMED" ? "Digital ticket" : "Checkout"}</h1>
      <h2>{h.events.name}</h2>
      <p>
        {h.events.venues.name} · {new Date(h.events.starts).toLocaleString()}
      </p>
      <p>Seats · {h.items.map((i) => i.label).join(", ")}</p>
      <h2>{money(h.total)}</h2>
      <code className="break-all">{h.id}</code>
      {h.state === "ACTIVE" && (
        <>
          <p>
            Time left · {Math.floor(seconds / 60)}:
            {String(seconds % 60).padStart(2, "0")}
          </p>
          <button
            className="primary"
            disabled={busy || !seconds}
            onClick={() => submit(path + "/confirm", {})}
          >
            Simulate payment
          </button>
          <button disabled={busy} onClick={() => submit(path + "/cancel", {})}>
            Cancel hold
          </button>
        </>
      )}
      <p role="alert">{error}</p>
      <Link to="/history">My bookings →</Link>
    </section>
  );
}
