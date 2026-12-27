import "dotenv/config";
import { AsyncLocalStorage } from "node:async_hooks";
export const deadline = new AsyncLocalStorage<number>();
export const remaining = () =>
  Math.max(0, (deadline.getStore() ?? Infinity) - Date.now());
export const buckets = [5, 20, 100, 500, 2000, 10000, Infinity];
export function observe(hist: number[], ms: number) {
  hist[buckets.findIndex((n) => ms <= n)]++;
}
export const histogram = () => buckets.map(() => 0);
import { PrismaClient, Prisma } from "@prisma/client";
import { z } from "zod";
import pino from "pino";
import { Redis } from "ioredis";
export const env = z
  .object({
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    NODE_ENV: z.enum(["test", "development", "production"]),
    ORIGIN: z.string().url(),
    STRATEGY: z.enum(["row", "version", "redis"]).default("row"),
    LOCK_MS: z.coerce.number().int().positive().default(2000),
    TX_MS: z.coerce.number().int().positive().default(8000),
    WAIT_MS: z.coerce.number().int().positive().default(6000),
    REQUEST_MS: z.coerce.number().int().min(500).max(60000).default(12000),
    MAX_ACTIVE: z.coerce.number().int().positive().default(3),
    PER_ORDER: z.coerce.number().int().min(1).max(12).default(12),
    MAX_HELD: z.coerce.number().int().positive().default(12),
    PER_MINUTE: z.coerce.number().int().positive().default(15),
    PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    LIMIT: z.coerce.number().int().positive().default(160),
  })
  .parse(process.env);
if (
  env.NODE_ENV === "production" &&
  (!env.ORIGIN.startsWith("https://") || env.STRATEGY !== "row")
)
  throw Error("Production requires HTTPS and row locking");
export const db = new PrismaClient(),
  log = pino(),
  redis = new Redis(env.REDIS_URL, {
    enableOfflineQueue: false,
    commandTimeout: 900,
    maxRetriesPerRequest: 1,
  });
redis.on("error", () => {});
export type Tx = Prisma.TransactionClient;
export const stats = {
  cacheHits: 0,
  cacheMisses: 0,
  acquireMs: histogram(),
  responseMs: histogram(),
  boundsMs: buckets.map((x) => String(x)),
  inFlight: 0,
  acquireTimeouts: 0,
  retries: 0,
  requests: 0,
  errors: 0,
  conflicts: 0,
  ms: 0,
};
export class Retry extends Error {}
export async function transaction<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      const started = Date.now(),
        budget = remaining();
      if (budget <= 50) throw Error("Request deadline");
      return await db.$transaction(
        async (t) => {
          observe(stats.acquireMs, Date.now() - started);
          const left = remaining();
          if (left <= 50) throw Error("Request deadline");
          await t.$queryRaw`select set_config('lock_timeout',${Math.min(left, env.LOCK_MS) + "ms"},true),set_config('statement_timeout',${Math.min(left, Math.floor(env.TX_MS * 0.75)) + "ms"},true),set_config('idle_in_transaction_session_timeout',${env.TX_MS + "ms"},true)`;
          const result = await fn(t);
          if (!remaining()) throw Error("Request deadline");
          return result;
        },
        {
          isolationLevel: "ReadCommitted",
          timeout: Math.min(budget, env.TX_MS),
          maxWait: Math.min(budget, env.WAIT_MS),
        },
      );
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2024", "P2028"].includes(e.code)
      )
        stats.acquireTimeouts++;
      if (
        i >= 2 ||
        !(
          e instanceof Retry ||
          (e instanceof Prisma.PrismaClientKnownRequestError &&
            (e.code === "P2034" ||
              ["40001", "40P01"].includes(String(e.meta?.code))))
        )
      )
        throw e;
      stats.retries++;
      log.warn({ attempt: i + 1 }, "retry");
      await new Promise((r) =>
        setTimeout(r, (10 + Math.random() * 40) * 2 ** i),
      );
    }
  }
}
