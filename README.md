# SeatSync

SeatSync is a TypeScript event booking application built around one question: **what happens when two customers try to buy the same seat?** A customer can browse shows, hold seats and complete a simulated payment. Administrators manage events and inspect contention, latency and worker health.

[Installation](#install-locally) · [Learning guide](docs/LEARNING_GUIDE.md) · [Demo hosting](docs/DEPLOYMENT.md) · [v1.0.0 notes](docs/RELEASE_NOTES_v1.0.0.md) · [Checklist](TASKS.md)

![SeatSync event discovery with a featured concert and six illustrated shows](docs/screenshots/home.jpg)

## A booking in three views

Open a show, choose a section and start checkout. Only the server can grant a hold. Open the same show in a second browser session to see the seat become unavailable. Cancel the first hold to see it released, or confirm to issue a digital ticket.

![Seat selection with the stage, section prices, status legend and booking summary](docs/screenshots/deskseat.jpg)

| Mobile checkout | Event operations | Engineering Lab |
| --- | --- | --- |
| [<img src="docs/screenshots/mobile-checkout.png" alt="Timed simulated checkout" width="140">](docs/screenshots/mobile-checkout.png) | [![Inventory and event controls](docs/screenshots/admin.jpg)](docs/screenshots/admin.jpg) | [![Measured local workload charts](docs/screenshots/lab.jpg)](docs/screenshots/lab.jpg) |

These are browser captures from local seeded and test environments. Open any thumbnail for the full view. The Lab capture includes imported trials. A fresh seed has no reports.

## Architecture

```mermaid
flowchart LR
  B[React browser] <-->|HTTPS and WebSocket| G[NGINX gateway]
  G <--> A[Express API and Socket.IO]
  A -->|Prisma and SQL| P[(PostgreSQL)]
  A <-->|Admission, throttling, pub/sub| R[(Redis)]
  W[Worker] <-->|Outbox and reconciliation| P
  W <-->|BullMQ and invalidations| R
```

The [transaction engine](packages/shared/engine.ts) makes the allocation decision in PostgreSQL. Redis coordinates admission and delivery. Losing a socket can delay a display update without changing seat ownership.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant P as PostgreSQL
  participant W as Worker
  B->>A: Reserve seat IDs with an idempotency key
  A->>P: Claim key and lock event, user and ordered seats
  alt Seats available and limits satisfied
    P-->>A: Commit hold, item prices, owners, result and outbox
    A-->>B: Hold ID, total and deadline
    W->>P: Claim committed outbox record
    W-->>A: Publish refresh through Redis
    A-->>B: Invalidate map and trigger REST refetch
    B->>A: Confirm with a new command key
    A->>P: Recheck owner and deadline before payment decision
  else Seat already held
    P-->>A: Record stable conflict for this command
    A-->>B: Conflict, refresh and choose again
  end
```

### Engineering highlights

- **One winner per seat.** Shared event locks let unrelated sales proceed. Ordered seat locks serialize overlapping sets. A user lock protects quotas even across separate API processes.
- **Lost responses.** Repeating the same command with its original key replays the recorded outcome. Price snapshots protect an existing hold from later price changes.
- **Late workers.** Database time decides validity. A delayed expiry job can only clear its own remaining pointers. Independent reconciliation covers missed jobs.
- **Recovery.** The [web client](apps/web/purchase.tsx) rejoins the event room and fetches fresh state after reconnecting. Periodic REST reads also recover missed messages.

See the [entity and state diagrams](docs/design.md) and [invariant queries](tests/invariants.ts).

## Measured contention

One local k6 burst per strategy, 100 authenticated virtual users each requesting the same seat once. Windows, Ryzen 7 7840HS, Node 24, local PostgreSQL and Redis, ten database connections, reconciliation worker running.

| Strategy | HTTP requests/s | Median ms | p95 ms | p99 ms | Holds | Conflicts | Unexpected |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Row locks | 130.3 | 528.8 | 732.9 | 751.8 | 1 | 99 | 0 |
| Version checks | 130.7 | 532.4 | 734.6 | 751.2 | 1 | 99 | 0 |
| Redis pre-lock | 123.4 | 563.6 | 771.8 | 800.7 | 1 | 99 | 0 |

All three invariant scans passed. Rates include HTTP 409 conflicts. Each run granted **one hold**. The workload excluded checkout, login and network transit. These samples cannot rank strategies or establish sustained booking capacity.

A separate five-minute, two-user exercise recorded 592 attempts, 150 holds subsequently cancelled and 442 business conflicts. In an overload test, 77,752 of 77,962 requests received HTTP 429 or 503. See [burst methodology](benchmarks/README.md) and [verification records](docs/verification.md).

## Install locally

Install Git and Docker with Compose v2, start Docker and clone the repository. Docker Desktop with Linux containers or a Linux Docker Engine works for this path.

```sh
git clone https://github.com/yashh92/SeatSync.git
cd SeatSync
cp .env.example .env
```

For a fresh installation only, edit the copied `.env`. Use a fresh random URL-safe POSTGRES_PASSWORD, update DATABASE_URL to match and choose ADMIN_PASSWORD with at least 12 characters. Never commit environment files. Use an unused local port 5173.

```sh
docker compose config -q
docker compose up -d --build --wait
docker compose ps
docker compose run --rm api npm run seed
```

Open http://localhost:5173 and register a customer or sign in as admin@example.test using ADMIN_PASSWORD. The development seed creates six events. Admin forms accept prices in integer US cents and local date/time values. A new venue has immutable numbered sections. Create a replacement venue to revise a layout. Publish a draft and open sales before purchasing. Settings include room capacity (zero disables), rate per second, duration in seconds and cap per event. The UI simulates payments and never collects card details.

Stop with `docker compose down` to keep the PostgreSQL volume. Changing the initialization password in `.env` does not rotate an existing database password. If the catalog is empty, check `docker compose logs migrate api` and confirm the seed ran against a fresh database.

For a public demo, follow the [private bootstrap and hardening steps](docs/DEPLOYMENT.md) before exposing port 443. For local TLS testing use `docker compose -f docker-compose.yml -f compose.tls.yml up -d --build` with HTTPS_ORIGIN and TLS_DIR pointing to the HTTPS origin and mounted directory containing fullchain.pem and private.pem. Keep keys outside the build context. The overlay requires a Compose version supporting !override. Validate with config -q before deployment.

The compose migration service runs before the API. Replace development secrets and provision an administrator separately for production. Use NODE_ENV=production, an HTTPS ORIGIN, TLS ingress, isolated networking, a least-privileged database role and explicit proxy trust. Only the web gateway should face customers. Scale with `docker compose up -d --scale api=2 --scale worker=2`. Confirm gateway DNS behavior and session routing before rollout. Compose is a local deployment template. No hosted service is provisioned.

## Native development

Node 24, PostgreSQL 17+ and Redis 7+ are required. Configure .env for accessible services. The Docker network keeps both databases private by default. Use the following commands in order and start the last three in separate terminals.

```sh
npm ci
npx prisma generate
npm run migrate
npm run seed
npm run api
npm run worker
npm run web
```

Use http://localhost:5173 with the Vite proxy. The API listens on 127.0.0.1:3000. Swagger lives at /api/docs/ and the contract at /api/openapi.json. Check /health and /ready directly and /api/v1/metrics with an administrator session. Short-lived, revocable opaque sessions use hashed random tokens and a 24-hour HttpOnly cookie, strict same-site policy and origin checks. Sign in again on expiry. No JWT or refresh endpoint is necessary. Requests use JSON, the exact configured Origin and a stable Idempotency-Key on reservation creation, confirmation and cancellation. Development and test support X-Simulation values decline, timeout and lost on confirmation.

## Verification

Use only a separate disposable database ending in _test with NODE_ENV=test, dedicated Redis and an ADMIN_PASSWORD. Set these variables before migration and seeding. The local npm commands below can read an ignored .env.test using Node 24. The browser suite starts its own API and Vite processes and expects free ports 3000 and 5173. Additional integration listeners use 34231 and 34232. Use a fresh fixture for repeatable test runs. The race tests create synthetic accounts and events.

```sh
npm run lint
npm run build
npm test
npm run integration
npm run e2e
npm run verify
npm audit
npx tsx benchmarks/run.ts
npx tsx benchmarks/plans.ts
```

For an existing .env.test in PowerShell use `node --env-file=.env.test node_modules/vitest/vitest.mjs run tests/integration --testTimeout=60000` or `node --env-file=.env.test --import tsx benchmarks/run.ts`. Install Chromium with `npx playwright install chromium firefox` on Linux. On Windows install Firefox with `npx playwright install firefox` and use installed Microsoft Edge for Chromium. The [CI workflow](.github/workflows/checks.yml) demonstrates a clean environment. K6 is a separate CLI installation. Use a dedicated test shell and a private RESULTS directory. Read the benchmark notes before running.

## Backup, restoration and migration

Keep encrypted backups outside the host. Example for Docker with the default seat role. Copy binary archives with docker cp to preserve bytes on Windows.

```sh
docker compose exec db pg_dump -U seat -Fc -f /tmp/seat.dump seat
docker compose cp db:/tmp/seat.dump ../seat.dump
docker compose cp ../seat.dump db:/tmp/rehearsal.dump
docker compose exec db pg_restore -l /tmp/rehearsal.dump
docker compose exec db createdb -U seat restored_test
docker compose exec db pg_restore --exit-on-error --no-owner -U seat -d restored_test /tmp/rehearsal.dump
```

Verify backup checksums and row totals. Point an isolated API and invariant checker at the restored copy with its own Redis and run migrations, `npm run verify` and a checkout smoke test. Investigate discrepancies before redirecting traffic. Never overwrite production during a rehearsal. Apply additive migrations before deploying dependents. Prefer forward corrections. If rollback requires restoring a snapshot, stop writers and reconcile all later commits first. Snapshot recovery loses transactions since the backup unless additional WAL archiving is configured. A volume does not provide replication or failover. PostgreSQL is a single point of failure.
