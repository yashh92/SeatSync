import { createRoot } from "react-dom/client";
import { useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  useNavigate,
  useLocation,
} from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  client,
  api,
  read,
  money,
  type User,
  type EventInfo,
  type Hold,
} from "./client";
import { Seats, Checkout } from "./purchase";
import { lazy, Suspense } from "react";
const Admin = lazy(async () => ({ default: (await import("./admin")).Admin }));
import "./style.css";
function Art({ event: e }: { event: EventInfo }) {
  const i =
    ["Concerts", "Theatre", "Comedy", "Sports", "Cinema", "University"].indexOf(
      e.category,
    ) + 1;
  if (e.poster.startsWith("https://"))
    return <img className="art" alt="" src={e.poster} />;
  return (
    <svg
      className="art"
      aria-hidden
      viewBox="0 0 360 200"
      preserveAspectRatio="xMidYMid slice"
      style={{
        background: [
          "#3732b3",
          "#252241",
          "#f9a18d",
          "#f9c941",
          "#184f43",
          "#282c60",
          "#8dcaff",
        ][i],
      }}
    >
      <g
        fill="none"
        stroke={
          [
            "white",
            "#bcafff",
            "#7a1629",
            "#252222",
            "#c5f66b",
            "#ef9b68",
            "#123588",
          ][i]
        }
        strokeWidth={i % 2 ? 2 : 4}
      >
        {Array.from({ length: 38 }, (_, n) =>
          i === 1 || i === 4 ? (
            <path
              key={n}
              d={`M-10 ${140 + n * 3} Q85 ${-130 + n * 7} 180 ${110 + n * 2} T380 ${50 + n * 3}`}
            />
          ) : (
            <ellipse
              key={n}
              cx={180 + Math.sin(n / 10) * 65}
              cy={100}
              rx={22 + n * 3}
              ry={55 + n}
              transform={`rotate(${n * (i + 1)} 180 100)`}
            />
          ),
        )}
      </g>
      {i === 1 && <circle cx="252" cy="58" r="35" fill="#ff8054" />}
    </svg>
  );
}
function Home() {
  const categories = read<string[]>("/categories");
  const [search, set] = useState(""),
    [category, filter] = useState(""),
    [page, next] = useState(0);
  const events = read<EventInfo[]>(
    "/events?page=" +
      page +
      "&q=" +
      encodeURIComponent(search) +
      (category ? "&category=" + encodeURIComponent(category) : ""),
  );
  return (
    <>
      <p className="kicker">LIVE CALENDAR</p>
      <div className="flex flex-wrap justify-between gap-4 items-center">
        <h1>Find your next show.</h1>
        <input
          aria-label="Search events"
          placeholder="Search events…"
          value={search}
          onChange={(e) => {
            set(e.target.value);
            next(0);
          }}
        />
      </div>
      <div className="flex flex-wrap gap-2 my-7">
        {["", ...(categories.data || [])].map((c) => (
          <button
            aria-pressed={category === c}
            key={c}
            onClick={() => {
              filter(c);
              next(0);
            }}
          >
            {c || "All events"}
          </button>
        ))}
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {events.data?.map((e) => (
          <Link className="card" to={"/event/" + e.id} key={e.id}>
            <Art event={e} />
            <section>
              <small>
                {new Date(e.starts).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  weekday: "short",
                  hour: "numeric",
                  minute: "2-digit",
                })}{" "}
                · {e.category}
              </small>
              <h2>{e.name}</h2>
              {e.venues.name} <span className="float-right">↗</span>
            </section>
          </Link>
        ))}
      </div>
      {events.error?.message}
      {events.isPending
        ? "Loading events…"
        : events.data?.length === 0
          ? "No matching events."
          : ""}
      {page > 0 && <button onClick={() => next(page - 1)}>Previous</button>}
      {events.data?.length === 24 && (
        <button onClick={() => next(page + 1)}>Next</button>
      )}
    </>
  );
}
function Account({ user }: { user?: User }) {
  const [register, toggle] = useState(false),
    [error, set] = useState(""),
    nav = useNavigate(),
    location = useLocation();
  const notes = read<{ message: string }[]>("/notifications", 10000, !!user);
  if (user)
    return (
      <>
        <h1>Your profile</h1>
        <p>{user.email}</p>
        <details className="card p-5 my-4 max-w-lg">
          <summary>Edit account</summary>
          <form
            className="grid gap-4 mt-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const body = Object.fromEntries(new FormData(e.currentTarget));
              if (!body.newPassword) delete body.newPassword;
              try {
                await api("/auth/account", body);
                client.clear();
                window.location.assign("/account");
              } catch (err) {
                set(String(err));
              }
            }}
          >
            <label>
              Email
              <input
                type="email"
                required
                defaultValue={user.email}
                name="email"
              />
            </label>
            <label>
              Current password
              <input
                type="password"
                required
                name="password"
                autoComplete="current-password"
              />
            </label>
            <label>
              New password (optional)
              <input
                type="password"
                minLength={10}
                name="newPassword"
                autoComplete="new-password"
              />
            </label>
            <button className="primary">Save and sign out everywhere</button>
            <p role="alert">{error}</p>
          </form>
        </details>
        <button
          onClick={async () => {
            await api("/auth/logout", {});
            client.clear();
            window.location.assign("/");
          }}
        >
          Sign out
        </button>
        <h2>Notifications</h2>
        {notes.data?.map((n, i) => (
          <p key={i}>{n.message}</p>
        ))}
      </>
    );
  return (
    <form
      className="card p-8 max-w-md mx-auto grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api(
            "/auth/" + (register ? "register" : "login"),
            Object.fromEntries(new FormData(e.currentTarget)),
          );
          await client.invalidateQueries();
          nav(location.state?.from || "/");
        } catch (e) {
          set(String(e));
        }
      }}
    >
      <h2>{register ? "Create account" : "Sign in"}</h2>
      <label>
        Email
        <input required name="email" type="email" />
      </label>
      <label>
        Password
        <input required minLength={10} name="password" type="password" />
      </label>
      <small>Use 10 or more characters.</small>
      <button className="primary">Continue</button>
      <button type="button" onClick={() => toggle(!register)}>
        {register ? "Sign in" : "Create account"}
      </button>
      <p role="alert">{error}</p>
    </form>
  );
}
function History() {
  const [page, next] = useState(0);
  const h = read<Hold[]>("/reservations?page=" + page, 8000);
  return (
    <>
      <h1>My bookings</h1>
      {h.error?.message}
      {h.data?.length === 0
        ? "No reservations yet."
        : h.data?.map((x) => (
            <Link
              key={x.id}
              className="card block p-5 my-4"
              to={"/checkout/" + x.id}
            >
              <small>{x.state}</small>
              <h2>{x.events.name}</h2>
              {x.items.map((i) => i.label).join(", ")} · {money(x.total)}
            </Link>
          ))}
      {page > 0 && <button onClick={() => next(page - 1)}>Previous</button>}
      {h.data?.length === 24 && (
        <button onClick={() => next(page + 1)}>Next</button>
      )}
    </>
  );
}
function App() {
  const user = read<User>("/auth/me").data;
  return (
    <>
      <header>
        <nav>
          <Link className="brand" to="/">
            ◩ SeatSync
          </Link>
          {user?.admin && <Link to="/admin">Admin</Link>}
          {user && <Link to="/history">My bookings</Link>}
          <Link className="primary" to="/account">
            {user ? "Profile" : "Sign in"}
          </Link>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/account" element={<Account user={user} />} />
          <Route path="/history" element={<History />} />
          <Route path="/event/:id" element={<Seats user={user} />} />
          <Route path="/checkout/:id" element={<Checkout />} />
          <Route
            path="/admin"
            element={
              <Suspense fallback="Loading…">
                <Admin />
              </Suspense>
            }
          />
        </Routes>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);
