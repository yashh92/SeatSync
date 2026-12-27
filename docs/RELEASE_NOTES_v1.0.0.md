# SeatSync v1.0.0

**Portfolio release notes** · [Application merge 31b51b2](https://github.com/yashh92/SeatSync/commit/31b51b2d4a3ccc40a160d855320bd941d870d3c9) · [Pull request #1](https://github.com/yashh92/SeatSync/pull/1)

SeatSync demonstrates how competing customers can reserve seats safely across multiple API processes. Payments are simulated. No card information is required.

## What to try

- Browse six seeded shows, compare section prices, zoom the seat map and follow the countdown to a digital ticket.
- Open a second customer session to observe holds and releases. Sign back in to review confirmed bookings.
- Use the private administrator account to manage inventory, configure admission and inspect audit history, worker health and imported Lab reports.

## Engineering highlights

PostgreSQL coordinates ordered locks, quotas, price snapshots, idempotent commands and payment decisions. Transactional outbox delivery, BullMQ expiry, database reconciliation and REST recovery support delayed or missed updates. Production configuration requires HTTPS and row locking. Alternative strategies are for controlled experiments.

## Verification record

[PR CI](https://github.com/yashh92/SeatSync/actions/runs/52145148807) and [merged main CI](https://github.com/yashh92/SeatSync/actions/runs/52145495033) passed both Ubuntu jobs. Coverage included lint, TypeScript, production build, unit and integration tests, migrations, Chromium and Firefox journeys, invariant checks, a dependency audit at the high threshold and replicated Compose verification.

The local redesign pass recorded eight unit/integration tests and ten browser cases across Edge and Firefox. In each [100-user hot-seat sample](../benchmarks/README.md), one hold succeeded and 99 requests conflicted. No sustained sales capacity is claimed.

## Installation and limitations

Follow [local installation](../README.md#install-locally). The UI redesign introduced no schema changes. Keep existing volumes and credentials when updating an existing installation. Back up before migration. Seed only a fresh private development database.

- Venue filtering and sorting apply to the current page. Large venue lists, additional accessibility testing and the admin bundle size remain review areas.
- A single database host can fail. Off-host recovery objectives, sustained traffic drills and production identities remain [deployment work](../TASKS.md).
- Public hosting is optional. See the [operator guide](DEPLOYMENT.md). These notes do not create a Git tag, GitHub release or hosted service.
