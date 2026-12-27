# Correctness and operation

## Entity relationships

```mermaid
erDiagram
 users ||--o{ sessions : authenticates
 users ||--o{ holds : owns
 users ||--o{ requests : scopes
 venues ||--o{ sections : contains
 sections ||--o{ physical : labels
 venues ||--o{ events : hosts
 events ||--o{ seats : allocates
 physical ||--o{ seats : appears
 events ||--o{ holds : accepts
 holds ||--|{ items : snapshots
 seats ||--o{ items : history
 holds o|--o{ seats : current
 holds ||--o| payments : attempts
 payments ||--o| bookings : succeeds
 bookings ||--|{ tickets : issues
 items ||--o| tickets : confirms
 holds ||--|{ outbox : emits
 outbox ||--o| notifications : deduplicates
```

```mermaid
stateDiagram-v2
 AVAILABLE --> HELD
 HELD --> AVAILABLE : cancel, expire or decline
 HELD --> BOOKED : paid
 ACTIVE --> EXPIRED
 ACTIVE --> CANCELLED
 ACTIVE --> PAYMENT_FAILED
 ACTIVE --> CONFIRMED
 DRAFT --> PUBLISHED
 PUBLISHED --> SALES_OPEN
 SALES_OPEN --> SALES_CLOSED
 SALES_CLOSED --> SALES_OPEN
 SALES_CLOSED --> COMPLETED
 DRAFT --> CANCELLED
 PUBLISHED --> CANCELLED
 SALES_OPEN --> CANCELLED
 SALES_CLOSED --> CANCELLED
```

## Transaction boundaries

PostgreSQL READ COMMITTED coordinates every writer. The request primary key serializes matching commands. INSERT ON CONFLICT waits for the winning transaction. The next statement reads its result using a new snapshot. Fingerprints use fixed object field order and sorted seat IDs. The key scope is user and operation. Changing targets with the same key fails. Stable outcomes, including seat conflicts, are retained for seven days or longer. A new attempt after a business conflict uses a new key. A missing response calls for replay with the original key. A transaction failure rolls back the key too.

Lock order is request, shared event, user FOR NO KEY UPDATE, seat UUIDs sorted by PostgreSQL text order, reservation, payment and booking. Cleanup only discovers candidates before taking locks. The user row serializes each customer's global active count and per-event totals, even across API instances. NO KEY UPDATE permits implicit FK KEY SHARE locks from request inserts. Admin takes an exclusive event lock before changing lifecycle or prices. Immutable physical layout and hold items keep the membership stable between discovery and locking. No payment or queue calls run under these locks. Deadlocks and serialization errors retry the whole unit at most twice with jitter.

The seat owner is the sole current pointer. Composite FKs enforce matching venue and event. The historical item list never grants ownership. After waiting, a fresh query checks prior owners and wall-clock expiry. At equality a hold is invalid. Expiry may leave a physical pointer temporarily. An old job only clears pointers matching its own reservation and locks the original seats in order. Payment checks every owner, quantity and snapshot sum after locks. The payment decision uses database time truncated to the same millisecond precision as the stored expiry. A successful decision can commit after the deadline. A transaction either changes the full set or rolls back. Normal sales closure blocks new allocations while valid holds can finish. Cancellation and cap changes are refused with active or confirmed commitments. Reprice updates future seat prices only.

The payment primary key limits the simulator to one definitive outcome. A successful composite payment FK is required to book. Booking ID equals reservation ID and ticket primary key equals event-seat ID. Confirmed owners stay terminal. Refunds and resale are outside this lifecycle. A real provider would need verified webhooks, independent attempt identifiers, unknown-state reconciliation and compensation. The local simulator never accepts card data.

## Coordination strategies

Row locking is the default. Disjoint seats and users share event access. Hot seats queue. Version mode reads without seat locks, then uses conditional no-op UPDATEs in sorted order to acquire write ownership, retrying if the observed version changed. Successful transitions increment versions. Version validation adds round trips and contention retries. Redis mode attempts atomic multi-key acquisition for five seconds, waits briefly on contention and falls through to PostgreSQL. Lua compares random owner values before release. Expired locks and outages remove the optimization only. The environment selects experimental modes outside production.

## Delivery and degradation

Each committed transition inserts an outbox event. Workers claim batches with SKIP LOCKED and a 30-second lease. Crashes can duplicate delivery. Notification IDs and BullMQ job IDs suppress duplicate effects. Redis pub/sub fans out to API instances. Each emits a local room invalidation only. An invalidation contains no allocation payload to apply out of order. The client rejoins and refetches after acknowledgement, cancels stale fetches and polls every six seconds. WebSocket-only transport avoids polling affinity. Event details are queried directly. Only category labels have a 15-second optional Redis cache with post-commit invalidation.

Reconciliation runs independently of Redis in batches of 64. Queue jobs retry five times and retain at most 500 completed and 1,000 failed jobs. Outbox retries are lease-paced, with failures exposed through metrics. Redis loss disables login and admission, degrades distributed throttling and defers outbox delivery. Existing sessions and database decisions continue. Queue entries expire after ten minutes. A customer at the head must poll to claim capacity. Tokens last 90 seconds and are validated against the event and user before the database decision. Admission relies on synchronized clocks. There is no guarantee of strict FIFO or continuity after Redis data loss. Protect the origin and monitor account creation since per-user quotas cannot stop many accounts.

Use 10 connections per process with five seconds of pool waiting. For two API instances and two workers reserve 40 plus capacity for migrations, administration and tests. The default transaction budget is eight seconds with two seconds for lock acquisition, six for a statement and eight for idle transactions. Readiness probes PostgreSQL. The 15-second shutdown deadline can interrupt work. Pending claims and PostgreSQL rollback provide recovery. Do not route correctness reads through replicas.

Partial cleanup and outbox indexes support bounded scans. The history index starts with user ID. The primary seat index served the sampled lookup. See [actual plans](../benchmarks/plans.json) for the disposable database. Tiny tables can favor sequential scans. The worker schedules hourly bounded passes. Run `npx tsx prisma/maintenance.ts` for an additional manual pass. It removes expired sessions, request outcomes after seven days, notifications after 90 days and delivered unreferenced outbox rows after 91 days. Retain booking and audit history. Rotate process logs at the host, with a suggested 14-day local limit.
