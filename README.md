# SeatSync

See [verification and measured results](docs/verification.md) for the recovery suite, browser tests, test-only profiles and Engineering Lab measurements.

A modular TypeScript event booking application. The main engineering artifact is the [transaction engine](packages/shared/engine.ts). Read the [schema and correctness argument](docs/design.md), [recorded benchmark runs](benchmarks/README.md) and [remaining work](TASKS.md).

## Run with Docker Desktop, WSL2 or Linux

Copy .env.example to .env. Use a fresh random URL-safe POSTGRES_PASSWORD, update DATABASE_URL to match and choose ADMIN_PASSWORD with at least 12 characters. Never commit environment files. Use an unused local port 5173.

```sh
docker compose up -d --build
docker compose run --rm api npm run seed
```

Open http://localhost:5173 and register a customer or sign in as admin@example.test using ADMIN_PASSWORD. The development seed creates six events. Admin forms accept prices in integer US cents and local date/time values. A new venue has immutable numbered sections. Create a replacement venue to revise a layout. Publish a draft and open sales before purchasing. Settings include room capacity (zero disables), rate per second, duration in seconds and cap per event. The UI simulates payments and never collects card details.

For TLS use `docker compose -f docker-compose.yml -f compose.tls.yml up -d --build` with HTTPS_ORIGIN and TLS_DIR pointing to the HTTPS origin and mounted directory containing fullchain.pem and private.pem. Keep keys outside the build context. The overlay requires a Compose version supporting !override. Validate with config -q before deployment.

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
docker compose cp db:/tmp/seat.dump ./seat.dump
docker compose cp ./seat.dump db:/tmp/rehearsal.dump
docker compose exec db pg_restore -l /tmp/rehearsal.dump
docker compose exec db createdb -U seat restored_test
docker compose exec db pg_restore --exit-on-error --no-owner -U seat -d restored_test /tmp/rehearsal.dump
```

Verify backup checksums and row totals. Point an isolated API and invariant checker at the restored copy with its own Redis and run migrations, `npm run verify` and a checkout smoke test. Investigate discrepancies before redirecting traffic. Never overwrite production during a rehearsal. Apply additive migrations before deploying dependents. Prefer forward corrections. If rollback requires restoring a snapshot, stop writers and reconcile all later commits first. Snapshot recovery loses transactions since the backup unless additional WAL archiving is configured. A volume does not provide replication or failover. PostgreSQL is a single point of failure.
