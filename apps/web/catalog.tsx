import { useState, useEffect, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { api, read, money, type EventInfo, type User } from "./client";
import { Art, Brand, Facts, Icon, date, Pager } from "./ui";
const popular = [
  "Concerts",
  "Sports",
  "Comedy",
  "Theatre",
  "Cinema",
  "University",
];
function discovery(params: URLSearchParams) {
  const category = params.get("category") || "",
    q = params.get("q") || "";
  const page = Math.min(
    5000,
    Math.max(0, parseInt(params.get("page") || "0") || 0),
  );
  const url =
    "/events?page=" +
    page +
    "&q=" +
    encodeURIComponent(q) +
    (category ? "&category=" + encodeURIComponent(category) : "");
  return { category, q, page, url };
}
export function Shell({
  user,
  children,
}: {
  user?: User;
  children: ReactNode;
}) {
  const here = useLocation(),
    navigate = useNavigate();
  const [params] = useSearchParams();
  const [term, set] = useState(params.get("q") || "");
  const [online, connect] = useState(navigator.onLine);
  const isHome = here.pathname === "/";
  const admin = here.pathname === "/admin";
  const categories = read<string[]>("/categories", 0, !admin);
  const shows = read<EventInfo[]>(
    discovery(isHome ? params : new URLSearchParams()).url,
    0,
    !admin,
  );
  const venue = params.get("venue") || "";
  const venues = [
    ...new Set([venue, ...(shows.data || []).map((e) => e.venues.name)]),
  ].filter(Boolean);
  const change = (key: string, value: string, replace = false) => {
    const next = new URLSearchParams(isHome ? params : "");
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "venue") next.delete("page");
    navigate("/?" + next.toString(), { replace });
  };
  useEffect(() => {
    const sync = () => connect(navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  useEffect(() => {
    set(params.get("q") || "");
  }, [here.search, here.pathname]);
  useEffect(() => {
    if (!isHome || term === (params.get("q") || "")) return;
    const timer = setTimeout(() => change("q", term, true), 300);
    return () => clearTimeout(timer);
  }, [term]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [here.pathname]);
  const items = [...(categories.data || [])].sort(
    (a, b) => ((popular.indexOf(a) + 7) % 7) - ((popular.indexOf(b) + 7) % 7),
  );
  return (
    <>
      <a href="#content" className="skip">
        Skip to content
      </a>
      {!online && (
        <p className="offline" role="status">
          Offline · Availability may be out of date. Reconnect before booking.
        </p>
      )}
      {!admin && (
        <header>
          <div className="wrap mast">
            <Brand />
            <form
              role="search"
              className="search"
              onSubmit={(e) => {
                e.preventDefault();
                change("q", term);
              }}
            >
              <Icon name="search" size={20} />
              <input
                type="search"
                placeholder="Search for events, concerts, sports and more"
                aria-label="Search events"
                value={term}
                maxLength={80}
                onChange={(e) => set(e.target.value)}
              />
            </form>
            <div className="location">
              <Icon name="pin" />
              <select
                aria-label="Location by venue"
                value={venue}
                onChange={(e) => change("venue", e.target.value)}
              >
                <option value="">All venues</option>
                {venues.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <Icon name="down" size={15} />
            </div>
            {user?.admin && (
              <Link className="admin-link" to="/admin">
                Admin
              </Link>
            )}
            {user && (
              <Link
                className="bookings-link"
                aria-label="My bookings"
                to="/history"
              >
                <Icon name="ticket" />
                <span>My bookings</span>
              </Link>
            )}
            <Link to="/account" className="primary account-link">
              {user ? (
                <>
                  <Icon name="user" />
                  Profile
                </>
              ) : (
                "Sign in"
              )}
            </Link>
          </div>
          {!here.pathname.startsWith("/checkout") && (
            <nav aria-label="Event categories">
              <div className="wrap category-nav">
                {["", ...items].map((c) => (
                  <button
                    key={c}
                    aria-pressed={
                      isHome && c === (params.get("category") || "")
                    }
                    onClick={() => change("category", c)}
                  >
                    <Icon name={c || "grid"} size={17} />
                    {c || "All events"}
                  </button>
                ))}
              </div>
            </nav>
          )}
        </header>
      )}
      <main id="content" className={admin ? "operations" : "wrap"}>
        {children}
      </main>
      {!admin && (
        <footer>
          <div className="wrap">
            <Brand />
            <Link to="/">Browse events</Link>
            <Link to={user ? "/history" : "/account"}>Bookings</Link>
            <Link to="/account">Account</Link>
            <small>© {new Date().getFullYear()} SeatSync</small>
          </div>
        </footer>
      )}
    </>
  );
}
function Banner({ events }: { events: EventInfo[] }) {
  const [slide, move] = useState(0);
  const e = events[slide % events.length];
  return (
    <section
      className={
        "banner " + (e.name === "Afterglow Live" && !e.poster ? "live" : "")
      }
      aria-label="Featured events"
    >
      <Art key={e.id} e={e} wide />
      <div className="banner-copy" aria-live="polite">
        <strong>
          Featured {e.category === "Concerts" ? "concert" : "event"}
        </strong>
        <h1>
          <Link to={"/event/" + e.id}>{e.name}</Link>
        </h1>
        <Facts e={e} />
        <Link className="primary" to={"/event/" + e.id}>
          {e.state === "SALES_OPEN" ? "Book Tickets" : "View event"}
          <Icon name="right" size={16} />
        </Link>
      </div>
      {events.length > 1 && (
        <>
          {[-1, 1].map((n) => (
            <button
              key={n}
              className={"slide " + (n < 0 ? "prev" : "next")}
              aria-label={n < 0 ? "Previous event" : "Next event"}
              onClick={() => move((slide + n + events.length) % events.length)}
            >
              <Icon name={n < 0 ? "left" : "right"} size={21} />
            </button>
          ))}
          <div className="dots">
            {events.map((show, i) => (
              <button
                aria-label={"Feature " + show.name}
                key={show.id}
                aria-pressed={slide === i}
                onClick={() => move(i)}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
let pending = 0;
const queue: (() => void)[] = [];
async function minimum(path: string, signal: AbortSignal) {
  if (pending >= 3) await new Promise<void>((resolve) => queue.push(resolve));
  pending++;
  try {
    signal.throwIfAborted();
    const rows: { price: number }[] = await api(path, undefined, {}, signal);
    return rows.length ? Math.min(...rows.map((s) => s.price)) : null;
  } finally {
    pending--;
    queue.shift()?.();
  }
}
export function Home() {
  const [params, set] = useSearchParams();
  const { category, q, page, url } = discovery(params);
  const venue = params.get("venue") || "",
    sort = params.get("sort") || "date";
  const events = read<EventInfo[]>(url);
  const all = events.data || [];
  const prices = useQueries({
    queries: all.map((e) => ({
      queryKey: ["starting", e.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        minimum("/events/" + e.id + "/seats", signal),
      staleTime: 60000,
    })),
  });
  const entries = all
    .map((e, i) => ({ e, price: prices[i]?.data }))
    .filter(({ e }) => !venue || venue === e.venues.name);
  if (sort === "title")
    entries.sort((a, b) => a.e.name.localeCompare(b.e.name));
  if (sort === "price")
    entries.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  const browsing =
    !category &&
    !q &&
    !venue &&
    !page &&
    sort === "date" &&
    !params.has("browse");
  function update(key: string, v: string) {
    const next = new URLSearchParams(params);
    next.set(key, v);
    set(next);
    window.scrollTo(0, 0);
  }
  if (events.error)
    return (
      <section className="empty">
        <h2>Events couldn’t load</h2>
        <button onClick={() => events.refetch()}>Try again</button>
      </section>
    );
  if (events.isPending)
    return (
      <p className="empty" role="status">
        Loading events…
      </p>
    );
  const card = ({ e, price }: (typeof entries)[number]) => (
    <Link className="poster" key={e.id} to={"/event/" + e.id}>
      <Art e={e} />
      <h3>{e.name}</h3>
      <p>
        {date(e.starts)} · {e.category}
      </p>
      <p>{e.venues.name}</p>
      <b>{price == null ? "View pricing" : "From " + money(price)}</b>
    </Link>
  );
  return (
    <>
      {browsing && entries.length > 0 && <Banner events={all.slice(0, 4)} />}
      <div className="section-head">
        <h2>{q ? "Results for “" + q + "”" : category || "Upcoming events"}</h2>
        {browsing ? (
          <Link to="/?browse=1">
            View all <Icon name="right" size={15} />
          </Link>
        ) : (
          <div className="actions">
            <label className="sort">
              <Icon name="filter" size={16} />
              <select
                aria-label="Sort this page"
                value={sort}
                onChange={(e) => update("sort", e.target.value)}
              >
                <option value="date">Date · Earliest</option>
                <option value="price">Price · Lowest</option>
                <option value="title">Name · A–Z</option>
              </select>
            </label>
            <Link to="/">Reset</Link>
          </div>
        )}
      </div>
      {!browsing && (page > 0 || all.length === 24) && (
        <p>Venue and sort options apply to this page.</p>
      )}
      {!entries.length && (
        <div className="empty">
          <h3>
            No matching events{page || all.length === 24 ? " on this page" : ""}
            .
          </h3>
          <Link to="/">Browse all events</Link>
        </div>
      )}
      <div className="posters">
        {entries.slice(0, browsing ? 6 : 24).map(card)}
      </div>
      {!browsing && (
        <Pager
          page={page}
          more={all.length === 24}
          move={(n) => update("page", String(n))}
        />
      )}
      {browsing && (
        <div className="collections">
          {popular.slice(0, 4).map((name) => {
            const matches = entries.filter((x) => x.e.category === name);
            return matches.length ? (
              <section key={name}>
                <div className="section-head">
                  <h2>{name}</h2>
                  <Link
                    aria-label={"See all " + name}
                    to={"/?category=" + name}
                  >
                    <Icon name="right" />
                  </Link>
                </div>
                {matches.slice(0, 3).map(card)}
              </section>
            ) : null;
          })}
        </div>
      )}
    </>
  );
}
