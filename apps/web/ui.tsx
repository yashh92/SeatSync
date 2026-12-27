import { useState } from "react";
import { Link } from "react-router-dom";
import type { EventInfo } from "./client";
const icons: Record<string, string> = {
  search: "M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  down: "M6 9l6 6 6-6",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  calendar:
    "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2 M7 3v4m10-4v4M3 10h18M7 14h1m4 0h1m4 0h.1M7 17h1m4 0h1",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  ticket: "M2 5h20v4a3 3 0 0 0 0 6v4H2v-4a3 3 0 0 0 0-6ZM15 5v2m0 4v2m0 4v2",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  Concerts:
    "M9 17V5l12-3v13M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0m12-2a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M9 9l12-3",
  Sports:
    "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7l5 4-2 5H9l-2-5zM12 7V2m5 9 5-1m-7 6 3 4m-9-4-3 4m1-9-5-1",
  Theatre:
    "M3 3h18v17h-3q-4-4-1-7-6-3-5-10 1 7-5 10 3 3-1 7H3ZM3 13h4m10 0h4M8 21h8",
  Comedy:
    "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 10l2-2 2 2m2 0 2-2 2 2M7 14h10q-5 8-10 0Z",
  Cinema: "M3 9h18v12H3zM3 9 2 5l18-3 1 4zM6 5l3 3m3-4 3 3m-4 6 4 2-4 2z",
  University: "M2 9 12 4 22 9 12 14ZM6 11v6q6 5 12 0v-6m4-2v7",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  filter: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name] || icons.ticket} />
    </svg>
  );
}
export function Brand() {
  return (
    <Link to="/" className="brand" aria-label="SeatSync home">
      <svg aria-hidden width="36" height="35" viewBox="0 0 40 36">
        <g transform="rotate(-14 20 18)">
          <path
            fill="currentColor"
            d="M6 5h28q3 0 3 3v6a4 4 0 0 0 0 8v6q0 3-3 3H6q-3 0-3-3v-6a4 4 0 0 0 0-8V8q0-3 3-3"
          />
          <path stroke="white" strokeWidth="2" d="M27 6v4m0 4v3m0 4v3m0 3v3" />
          <path
            stroke="white"
            fill="none"
            strokeWidth="3"
            strokeLinecap="round"
            d="M21 12q-7-3-8 2c0 4 9 2 9 7q0 5-9 3"
          />
        </g>
      </svg>
      <span>
        Seat<b>Sync</b>
      </span>
    </Link>
  );
}
export const date = (s: string, full = false) =>
  new Date(s).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: full ? "numeric" : undefined,
  });
export const time = (s: string) =>
  new Date(s).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
const titles = [
  "Afterglow Live",
  "A Winter Tale",
  "Late Checkout",
  "City Finals",
  "Orbit 35mm",
  "Campus Sessions",
];
export function Art({ e, wide = false }: { e: EventInfo; wide?: boolean }) {
  const [failed, set] = useState("");
  const i = titles.indexOf(e.name);
  const src =
    e.poster?.startsWith("https://") && failed !== e.poster
      ? e.poster
      : i < 0
        ? ""
        : wide && i === 0
          ? "/banner.webp"
          : "/show-" + i + ".webp";
  return src ? (
    <img className="art" alt="" src={src} onError={() => set(src)} />
  ) : (
    <div className="art fallback" aria-hidden="true">
      <Icon name={e.category} size={40} />
      {e.name}
    </div>
  );
}
export function Facts({ e }: { e: EventInfo }) {
  return (
    <div className="facts">
      <span>
        <Icon name="calendar" />
        {date(e.starts, true)}
      </span>
      <span>
        <Icon name="clock" />
        {time(e.starts)}
      </span>
      <span>
        <Icon name="pin" />
        {e.venues.name}
      </span>
    </div>
  );
}
export function Status({ value }: { value: string }) {
  return <span className={"status " + value}>{value}</span>;
}
export function Pager({
  page,
  more,
  move,
}: {
  page: number;
  more: boolean;
  move: (x: number) => void;
}) {
  if (!more && !page) return null;
  return (
    <div className="pager">
      <button disabled={!page} onClick={() => move(page - 1)}>
        Previous
      </button>
      Page {page + 1}
      <button disabled={!more} onClick={() => move(page + 1)}>
        Next
      </button>
    </div>
  );
}
