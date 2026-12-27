# Release checklist

See [verification records and commands](docs/verification.md) for completed checks. This is a local portfolio build.

## Completed locally

- Real database races across two processes, expiry boundaries, lock and pool contention, quota protection, sales closure and invariant scans.
- Edge and Firefox checkout, account editing, protected admission, live updates, offline recovery, decline and expiry.
- Independent Redis interruption, database restart, worker interruption, duplicate delivery, graceful drain and backup restoration.
- Structured admin forms, versioned venue copies, optional section prices, category discovery, event and reservation pagination, cursor-based audit export and expanded OpenAPI responses.
- Hourly maintenance, authenticated metrics export, timing histograms, dashboard alerts, category cache counters and transaction time budgets.
- Three repeat trials per strategy, spike and overload testing, five-minute cycling, simultaneous expiry, trial import and latency and backlog charts.
- Native HTTPS ingress test, both Compose configurations validated, dependency audit, lint, strict types and production frontend build.

- Linux CI commands, replicated Docker Compose, WebSocket delivery, real SIGTERM, image rollback, transactional DDL interruption and local PostgreSQL point-in-time recovery. See docs/verification.md.

## Remaining before deployment

- Verify hosted GitHub Actions and repeat deployment, signal and migration drills under sustained traffic.
- Provision least-privilege service identities, external alert delivery, a protected monitoring identity and independently stored encrypted audit and backup archives. Measure recovery objectives using protected off-host archives.
- Measure full pool and infrastructure telemetry, cache performance with and without caching, and request cancellation across nontransactional reads. Validate cross-service behavior over a longer soak on an isolated host.
- Run 500–10,000 virtual users only where resources allow, with independent load generator monitoring and appropriate quotas. The rejection spike is not a capacity estimate.
- Extend presentation and contract testing for very large venue lists, older reports, accessibility and mobile browsers. Review the lazy admin bundle size before release.
