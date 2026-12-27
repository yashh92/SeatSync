# Local verification

## What ran

Windows, Node 24, PostgreSQL 17 in a separate cluster, Redis on loopback, one browser at a time. Disposable databases and browser downloads live outside the repository. No customer data was used. PostgreSQL 19 was used for the existing local demo.

- Vitest and Supertest exercised real PostgreSQL and Redis. Coverage includes a 100-customer race across two API processes, overlapping seat groups, independent requests, replay, quota guards, price snapshots, a blocked sale during closure, duplicate confirmations, expired admission and delayed payment.
- Playwright exercised Edge and Firefox. Each browser covered customer checkout, account changes, administrative creation, room admission, two browser contexts, a disconnected observer, simulated decline and timed expiry. A separate database invariant scan followed.
- The recovery harness forced contention with a two-connection application pool, removed its private Redis server, restarted its dedicated PostgreSQL cluster, terminated a worker with seats locked, reconciled 120 expired holds and replayed a committed notification. It drained the replacement worker and the API while a checkout request was blocked. Windows used the same shutdown handler via a test-only IPC message. A stale connection can fail immediately after database restart. The harness verifies eventual reconnection and the original durable booking.
- The restore rehearsal used a pg_dump custom archive, pg_restore into a new database, booking count and digest comparison, migration deployment, invariant scan, synthetic checkout and a second scan. Source writers should be quiescent for comparison. This is a local restore rehearsal, with no point-in-time recovery guarantee.
- Both Compose configurations passed config validation. A native Nginx process tested the TLS template against a production-mode API using a short-lived local certificate. Checks included HSTS, origin rejection, cookie flags, authentication, forwarded IP replacement and ignored fault injection. The native test substitutes loopback addresses for Docker DNS. The subsequent Linux checks below cover Docker execution. GitHub-hosted Actions requires a separate run.

## Repeat on Windows

Use a private directory on D with exclusive ports. The PowerShell profile starts a new independent cluster, writes a random fixture password under the work directory, and configures only the current shell. The restart test intentionally stops this entire verification cluster. Never put unrelated databases there. Run serially. Make a new fixture directory when repeating the full suite to avoid seat and rate-limit contamination. PowerShell 7 and Node 24 are expected.

```powershell
$work = 'D:\SeatSync-dev-55439\verification'
$pg = Join-Path $work 'tools\pgsql\bin'
$redis = (Get-ChildItem 'D:\SeatSync-dev-55439\redis' -Filter redis-server.exe -Recurse).FullName
. ./infra/test-profile.ps1 -Work $work -PgBin $pg -RedisExe $redis
node node_modules/prisma/build/index.js migrate deploy
node --import tsx prisma/seed.ts
node node_modules/vitest/vitest.mjs run tests/unit tests/integration --testTimeout=60000
node node_modules/playwright/cli.js test
node --import tsx tests/check.ts
node --import tsx tests/recovery.ts
./infra/restore-test.ps1
```

The TLS smoke test also needs compose.exe, fullchain.pem and private.pem under RESULTS. Provide a temporary test-only certificate with a 127.0.0.1 subject alternative name. Run `./infra/test-ingress.ps1 -Nginx <path-to-disposable-nginx.exe>` in a separate test-profile shell. It creates a test config in that Nginx installation. Do not install the test certificate in a system trust store.

## Recorded k6 measurements

Every new trial performed five warmup seat reads followed by a separately timed k6 workload on a private loopback listener. Raw per-run data and samples are written under RESULTS. Tests share CPU and memory with other Windows workloads, so retain the distributions and avoid ranking the strategies by these small trials. See also the [first six runs](../benchmarks/README.md).

| Trial | Measurement |
|---|---|
| 9 single-seat bursts | Three 10-user trials per strategy. Every trial produced one hold and nine conflicts. |
| Row locking p95 | 133.01, 152.92 and 172.35 ms, sorted |
| Version checks p95 | 115.51, 123.19 and 164.87 ms, sorted |
| Redis coordination p95 | 172.77, 176.88 and 179.68 ms, sorted |
| Overload spike | 6 peak VUs, admission limit 3, 77,962 requests in about 17 s. 77,752 responses were 429 or 503, 192 were conflicts and 18 acquired holds. |
| Five-minute cycle | 2 VUs, 592 reservation attempts. 150 created and cancelled holds, 442 hit business conflicts including account quotas. 742 total HTTP requests, 0 unexpected responses. |
| Expiry burst | 100 VUs, 100 independent holds with two-second expiry. The runner observed physical cleanup about 6.3 seconds after the burst. The worker then drained the shared outbox. |

All 12 new trials passed the invariant scan. The spike intentionally measured rejection under bounded admission. Its HTTP rate includes fast rejections and must never be described as booking throughput. The five-minute run is a short soak, insufficient for a long-term leak conclusion. Worker processing overlapped part of the cycle trial. Pending counts cover the whole fixture database. RSS and process CPU samples describe the API process, excluding k6 and separate services. Use dedicated hardware and repeat longer runs for capacity planning.

Configure K6, RESULTS, VUS, STRATEGY, MODE, PROFILE and SECONDS_PER_STAGE in the test shell. PROFILE supports burst, spike and soak. Use MODE=cycle for reservation and cancellation. Run `node --import tsx benchmarks/run.ts` or `node --import tsx benchmarks/expiry.ts` with a separate Redis logical database per trial group. The expiry driver starts and drains a worker. The benchmark CLI never runs in production. To display verified measurements in a separate demo, set RESULTS to a trusted output directory and run `node --import tsx benchmarks/import.ts` from a development shell. JSON validation checks format, without authenticating the provenance of external files.

## Operations

The worker runs bounded retention passes hourly. A manual pass is available through `npx tsx prisma/maintenance.ts`. Export audit data using the authenticated administrator route `GET /api/v1/admin/audit/export?after=0` and follow the X-Next-Cursor header until an empty response. Store exports on encrypted storage with access controls. The dashboard shows recent records and links to the first batch.

The restricted Prometheus endpoint is `/api/v1/metrics/prometheus`. The transaction acquisition histogram measures time until Prisma enters its callback, including pool wait and driver overhead. Metrics are per process, and backlog and lock counts come from shared services. The dashboard warns about Redis outages, outbox retries, pending work older than a minute and more than five lock waiters. A 12-second request budget limits transaction waits and retries. Some read paths and external calls use their own deadlines.

Only upcoming category names are cached for 15 seconds. Admin edits invalidate that key after commit. Hits and misses are exposed in metrics. A cache failure falls back to PostgreSQL. Availability and checkout never use this cache.

## Ubuntu and Docker follow-up

A disposable Ubuntu 24.04 x86-64 VM ran Node 24.19.0, Docker Engine 29.1.3 and Compose 2.40.3. The Linux verification job used a clean dependency install, PostgreSQL 17 and Redis 7 service containers. Prisma generation, all three migrations, lint, strict build, four unit tests, four integration tests, six browser tests across Chromium and Firefox, invariant checks and npm audit passed locally. These are local measurements, independent of any hosted workflow status.

The separate Compose job builds the images, seeds a disposable database and starts two API and two worker containers behind Nginx. In the final run, the two API logs accounted for 49 and 51 of 100 simultaneous requests. One hold succeeded and 99 conflicted. All three WebSocket observers received the update. Payment replay across replicas, access control, notification deduplication, real SIGTERM with an unresponsive WebSocket peer, zero exit codes, restart and invariant verification passed. Run bash infra/ci-compose.sh only in a fresh checkout with dependencies installed on a disposable Linux Docker host. It creates and removes its own test stack and volume.

The rollback drill switched between two local application builds on the same database, verified the running image IDs, gateway and booking digest, and restored the previous images. It exercises application rollback with a compatible schema. The point-in-time recovery drill used a synthetic PostgreSQL 17 snapshot, interrupted a transactional DDL probe, verified the base backup and replayed archived WAL to a named restore point. The pre-marker row and booking digest survived. A later row was absent. Replay readiness took two seconds in that local trial, excluding backup creation and transfer. This is not a production recovery objective.
