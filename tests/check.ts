import { check } from "./invariants";
import { db, redis } from "../packages/shared/db";
try {
  await check();
  console.log("Invariants passed");
} finally {
  redis.disconnect();
  await db.$disconnect();
}
