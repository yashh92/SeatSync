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
import { client, api, read, money, type User, type Hold } from "./client";
import { Seats, Checkout, Details } from "./purchase";
import { lazy, Suspense } from "react";
const Admin = lazy(async () => ({ default: (await import("./admin")).Admin }));
import "./style.css";
import { Home, Shell } from "./catalog";
import { Art, Facts, Status, Pager } from "./ui";
function Account({ user }: { user?: User }) {
  const [register, toggle] = useState(false),
    [error, set] = useState(""),
    nav = useNavigate(),
    location = useLocation();
  const notes = read<{ message: string }[]>("/notifications", 10000, !!user);
  if (user)
    return (
      <>
        <div className="card profile">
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
        </div>
        <section className="card profile">
          <h2>Notifications</h2>
          {notes.error?.message}
          {notes.data?.length === 0 && <p>No notifications yet.</p>}
          {notes.data?.map((n, i) => (
            <p key={i} className="notice">
              {n.message}
            </p>
          ))}
        </section>
      </>
    );
  return (
    <form
      className="card login p-8 max-w-md mx-auto grid gap-4"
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
  const [page, move] = useState(0);
  const h = read<Hold[]>("/reservations?page=" + page, 8000);
  return (
    <section className="history">
      <h1>My bookings</h1>
      {h.error?.message}
      {h.isPending
        ? "Loading bookings…"
        : !h.data?.length
          ? "No reservations yet."
          : h.data.map((x) => (
              <Link
                key={x.id}
                className="card reservation"
                to={"/checkout/" + x.id}
              >
                <Art e={x.events} />
                <div>
                  <Status value={x.state} />
                  <h2>{x.events.name}</h2>
                  <Facts e={x.events} />
                  <p>Seats {x.items.map((i) => i.label).join(", ")}</p>
                </div>
                <div>
                  <b>{money(x.total)}</b>
                  <span>
                    {x.state === "ACTIVE"
                      ? "Checkout or cancel"
                      : x.state === "CONFIRMED"
                        ? "View ticket"
                        : "Details"}{" "}
                    →
                  </span>
                </div>
              </Link>
            ))}
      <Pager page={page} move={move} more={h.data?.length === 24} />
    </section>
  );
}
function App() {
  const user = read<User>("/auth/me").data;
  return (
    <Shell user={user}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/account" element={<Account user={user} />} />
        <Route path="/history" element={<History />} />
        <Route path="/event/:id" element={<Details />} />
        <Route path="/event/:id/seats" element={<Seats user={user} />} />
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
    </Shell>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);
