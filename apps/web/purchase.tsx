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
import { Art, Facts, Status, Icon } from "./ui";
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
export function Details() {
  const { id } = useParams(),
    info = read<EventInfo>("/events/" + id, 15000),
    e = info.data;
  const map = read<Seat[]>("/events/" + id + "/seats", 6000);
  if (!e) return <p role="status">{info.error?.message || "Loading event…"}</p>;
  const rows = map.data || [],
    free = rows.filter((s) => s.state === "AVAILABLE");
  const open =
    e.state === "SALES_OPEN" &&
    Date.parse(e.opens) <= Date.now() &&
    Date.parse(e.closes) > Date.now();
  return (
    <>
      <Link className="back" to="/">
        ← All events
      </Link>
      <section className="card detail">
        <div
          className={
            "cover " +
            (e.name === "Afterglow Live" && !e.poster ? "concert" : "")
          }
        >
          <Art wide e={e} />
        </div>
        <div className="detail-body">
          <div>
            <small>
              {e.category} ·{" "}
              {open
                ? "Sales open"
                : Date.parse(e.opens) > Date.now()
                  ? "Sales open " + new Date(e.opens).toLocaleString()
                  : "Sales closed"}
            </small>
            <h1>{e.name}</h1>
            <Facts e={e} />
          </div>
          <div>
            <strong>
              {rows.length
                ? "From " + money(Math.min(...rows.map((s) => s.price)))
                : "Checking prices…"}
            </strong>
            {open && free.length ? (
              <Link className="primary" to={"/event/" + id + "/seats"}>
                Book Tickets
              </Link>
            ) : (
              <button disabled>
                {!open
                  ? "Sales closed"
                  : map.isPending
                    ? "Loading…"
                    : "Unavailable"}
              </button>
            )}
          </div>
        </div>
      </section>
      <div className="detail-grid">
        <section className="card">
          <h2>About the event</h2>
          <p>{e.description}</p>
          <h3>Venue</h3>
          <p>{e.venues.name}</p>
          <h3>Booking window</h3>
          <p>
            {new Date(e.opens).toLocaleString()} –{" "}
            {new Date(e.closes).toLocaleString()}
          </p>
          {!!e.room && <p>Join the waiting room before checkout.</p>}
        </section>
        <section className="card">
          <h2>Ticket prices</h2>
          {map.error?.message}
          {Object.entries(Object.groupBy(rows, (s) => s.section)).map(
            ([name, group]) => (
              <p key={name} className="line">
                <span>
                  {name} ·{" "}
                  {group!.filter((s) => s.state === "AVAILABLE").length}{" "}
                  available
                </span>
                <b>{money(group![0].price)}</b>
              </p>
            ),
          )}
        </section>
      </div>
    </>
  );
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
  const [zoom, scale] = useState(100);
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
      <Link className="back" to={"/event/" + id}>
        ← Event details
      </Link>
      <h1>{e.name}</h1>
      <Facts e={e} />
      <div className="seat-page">
        <section className="card venue">
          <div className="tools">
            <h2>Select seats</h2>
            <div>
              <button
                aria-label="Zoom out"
                disabled={zoom === 70}
                onClick={() => scale(zoom - 10)}
              >
                −
              </button>
              <button aria-label="Reset zoom" onClick={() => scale(100)}>
                {zoom}%
              </button>
              <button
                aria-label="Zoom in"
                disabled={zoom === 170}
                onClick={() => scale(zoom + 10)}
              >
                +
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 justify-center">
            {["AVAILABLE", "SELECTED", "HELD", "MINE", "BOOKED"].map((s) => (
              <small key={s}>
                <i className={s}>
                  {{ SELECTED: "✓", MINE: "●", BOOKED: "×", HELD: "–" }[s]}
                </i>{" "}
                {s}
              </small>
            ))}
          </div>
          {map.error?.message}
          {map.isPending && "Loading seating plan…"}
          <div
            className="map-scroll"
            tabIndex={0}
            role="region"
            aria-label="Seating map. Scroll to pan"
          >
            <div className="map" style={{ fontSize: zoom / 100 + "rem" }}>
              <div className="stage">
                {e.category === "Cinema" ? "SCREEN" : "STAGE"}
              </div>
              {Object.entries(
                Object.groupBy(map.data || [], (s) => s.section),
              ).map(([name, rows]) => (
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
                        <span aria-hidden>
                          {selected.includes(s.id)
                            ? "✓"
                            : (
                                { MINE: "●", HELD: "–", BOOKED: "×" } as Record<
                                  string,
                                  string
                                >
                              )[s.state]}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
        <aside className="card summary">
          <h2>Your selection ({available.length})</h2>
          {!available.length && <p>Choose seats on the map.</p>}
          <div className="selected-list">
            {available.map((s) => (
              <p key={s.id}>
                {s.label} <b className="float-right">{money(s.price)}</b>
              </p>
            ))}
          </div>
          <p className="total">
            Estimate · {money(available.reduce((a, b) => a + b.price, 0))}
          </p>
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
                  {a === "join" ? "Join waiting room" : "Leave queue"}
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
    <section className="card ticket">
      <div className="line">
        <h1>{h.state === "CONFIRMED" ? "Digital ticket" : "Checkout"}</h1>
        <Status value={h.state} />
      </div>
      <div className="ticket-event">
        <Art e={h.events} />
        <div>
          <h2>{h.events.name}</h2>
          <Facts e={h.events} />
        </div>
      </div>
      <div className="price-lines">
        {h.items.map((i) => (
          <p className="line" key={i.label}>
            <span>Seat {i.label}</span>
            <b>{money(i.price)}</b>
          </p>
        ))}
      </div>
      <h2 className="line">
        Total <span>{money(h.total)}</span>
      </h2>
      {h.state === "PAYMENT_FAILED" && (
        <p role="alert">Payment declined. Your seats have been released.</p>
      )}
      {(h.state === "EXPIRED" ||
        h.state === "CANCELLED" ||
        h.state === "PAYMENT_FAILED") && (
        <Link to={"/event/" + h.events.id}>Choose new seats →</Link>
      )}
      {h.state === "CONFIRMED" && (
        <p>Booking confirmed · Simulated payment successful</p>
      )}
      <code className="break-all">{h.id}</code>
      {h.state === "ACTIVE" && (
        <>
          <p className="timer">
            <Icon name="clock" /> Time left · {Math.floor(seconds / 60)}:
            {String(seconds % 60).padStart(2, "0")}
          </p>
          <small>Simulated checkout · No real payment will be taken.</small>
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
