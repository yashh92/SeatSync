import { useQuery, QueryClient } from "@tanstack/react-query";
export const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } },
});
export class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api(
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  const response = await fetch("/api/v1" + path, {
    signal: signal || AbortSignal.timeout(15000),
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Failure(response.status, result.error);
  return result;
}
export function read<T>(path: string, interval = 0, enabled = true) {
  return useQuery<T>({
    queryKey: [path],
    queryFn: ({ signal }) => api(path, undefined, {}, signal),
    refetchInterval: interval || false,
    enabled,
  });
}
export const money = (c: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    c / 100,
  );
export type EventInfo = {
  id: string;
  name: string;
  category: string;
  description: string;
  poster: string;
  starts: string;
  opens: string;
  closes: string;
  room: number;
  cap: number;
  state: string;
  venues: { name: string };
};
export type Hold = {
  id: string;
  events: EventInfo;
  items: { label: string; price: number }[];
  state: string;
  total: number;
  expires: string;
  now: string;
};
export type User = { admin: boolean; email: string; id: string };
