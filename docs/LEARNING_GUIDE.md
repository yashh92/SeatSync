# Learning SeatSync through one seat

Start with [local installation](../README.md#install-locally). The fastest route through the code is to follow seat A001 on two different browser profiles. Use two customer accounts, a fresh seeded event with open sales and no waiting room, and the Network panel. Keep cookies and request headers out of screenshots.

## Read the application from the outside in

| Layer | Start here | What to trace |
| --- | --- | --- |
| React + TypeScript | [main.tsx](../apps/web/main.tsx), [catalog.tsx](../apps/web/catalog.tsx), [ui.tsx](../apps/web/ui.tsx) | Routing, profile and history, URL filters, artwork and pagination |
| Browser data | [client.ts](../apps/web/client.ts), [purchase.tsx](../apps/web/purchase.tsx) | TanStack Query keys, REST fetches, Socket.IO rooms, checkout command keys and server totals |
| Administration | [admin.tsx](../apps/web/admin.tsx), [API handlers](../apps/api/admin.ts) | Compare a form submission with its permission check, audit entry and event lifecycle |
| Express | [app.ts](../apps/api/app.ts), [security.ts](../apps/api/security.ts), [room.ts](../apps/api/room.ts) | Trace a request from origin, session and admission checks to the allocation call |
| Domain | [engine.ts](../packages/shared/engine.ts), [catalog.ts](../packages/shared/catalog.ts), [db.ts](../packages/shared/db.ts) | Follow `reserve`, `finish`, transaction budgets and retries. Zod validates configuration and request shapes |
| Persistence | [Prisma schema](../prisma/schema.prisma), [migrations](../prisma/migrations) | Compare Prisma relationships with the PostgreSQL constraints and indexes installed by SQL |
| Background processing | [worker](../apps/worker/main.ts), [maintenance](../prisma/maintenance.ts) | Follow `deliver`, delayed BullMQ work, `reconcile` and hourly retention |
| Evidence | [invariants](../tests/invariants.ts), [browser tests](../tests/e2e), [measurements](verification.md) | Separate UI behavior, persisted correctness and throughput observations |

## Exercise 1 · Race two customers

1. In both profiles open the same event and select A001. Selecting a button only changes local state. Look at `Seats` and compare local IDs with the REST seat snapshot.
2. Start checkout in the first profile. The API accepts seat identifiers, validates the user and optional admission, and calls `reserve`. The transaction records a hold, item snapshots, ownership, the command outcome and an outbox event together.
3. Watch the second profile. A refresh may clear the stale selection before submission. If a competing request reaches the API, the later writer sees the committed owner and receives a conflict. Both outcomes are valid. The deterministic race evidence is in the [verification records](verification.md).
4. Cancel in the first profile. The held seats become available again. Repeat with a successful simulated payment and compare the ticket, booking history and unavailable seat. The second user cannot acquire that booked seat.

### What the database must prove

A venue contains physical seats. An event creates its own inventory over that layout. A hold groups one or more event seats. Each item records the agreed price. The current seat owner answers who controls the seat now, while old items preserve what a customer previously held.

Read `once` before `reserve`. A unique scoped request key orders duplicates. The winning transaction saves its result. A waiting duplicate can see that result in its next READ COMMITTED statement. Changing the command under the same key fails. If the transaction aborts, its provisional key disappears too.

Follow the lock order in [design.md](design.md):

```text
request → event (shared) → user (FOR NO KEY UPDATE)
        → seats (PostgreSQL UUID text order) → reservation → payment → booking
```

Two requests for [A001, A002] and [A002, A001] use the same database order. The user lock covers another race: one account buying disjoint sets concurrently could otherwise exceed its cap. A fresh ownership and time check after waiting prevents an old read from authorizing a write.

## Exercise 2 · Separate expiry from cleanup

Imagine a hold expiring at 12:00:05.000. At equality it is invalid. At 12:00:05.100 another transaction may claim the seat even if the old pointer has yet to be cleaned. A delayed job for the original hold matches that hold's ID before clearing ownership. It cannot release the replacement.

Trace `finish` for confirmation, cancellation and expiry. Check the stored quantity, sum of item prices and ownership tests. The database decision time determines whether payment can proceed. A valid decision can commit after the deadline. The browser countdown is guidance. No external payment provider is involved.

## Exercise 3 · Follow a missed response

Compare `useSubmit` with the server request record. For a missing response, keep the original intent and key, check history and retry the same action. For an explicit business conflict, refresh inventory and make a new attempt. In a disposable test profile, read [recovery.spec.ts](../tests/e2e/recovery.spec.ts) to see offline observation, admission, decline and expiry in one journey.

Now follow a committed outbox row. The worker leases a batch, schedules expiry for a still-live hold, publishes an event ID and records a notification and completion. A crash between publication and completion permits redelivery. Socket.IO tells observers to refetch. A six-second REST refresh repairs missed invalidations even if the socket is unavailable.

## Interview questions and answers

### Data and customer experience

1. **Where does SeatSync keep search state?** The catalog uses URL parameters. Returning to a results URL restores its query, category and page.
2. **Which filters run in PostgreSQL?** The events endpoint filters future visible events by name and category, then orders by start and ID. Venue and custom sorting apply to the returned page.
3. **Why sort by ID after start time?** It gives equal-time events a stable order. Offset pagination can still shift when inventory changes.
4. **Why fetch seat snapshots on the homepage?** The event list lacks a starting price. The client limits concurrent snapshot requests and caches the derived minimum.
5. **Can an estimate become stale?** Yes. The transaction calculates the authoritative total from database prices and returns the hold total.
6. **Why separate physical seats from event seats?** A001 can sell independently for two performances using the same hall.
7. **How do venue edits preserve existing bookings?** A revised layout can be created as a new venue copy. Existing events retain their physical mapping.
8. **What distinguishes a selected seat from a held seat?** Selection lives in React. A hold has a committed owner and expiry visible to other clients.
9. **Why store prices in cents?** Integer sums preserve exact currency amounts. Presentation converts cents to formatted dollars.
10. **Which code proves a customer can return to a ticket?** [checkout.spec.ts](../tests/e2e/checkout.spec.ts) completes checkout, signs out, signs back in and checks confirmed history.

### Concurrency and correctness

11. **Why is READ COMMITTED sufficient here?** Writers share a locking protocol, repeat critical reads after waits and rely on constraints. Isolation alone would leave read-check-write races.
12. **Why take a shared event lock?** Concurrent customers can proceed while an exclusive lifecycle or price change must wait.
13. **What protects a cap when seat IDs differ?** Both requests serialize on the same user row before counting active and confirmed quantities.
14. **Why FOR NO KEY UPDATE?** It serializes competing user updates while remaining compatible with foreign-key KEY SHARE locks.
15. **Why order seat locks in PostgreSQL?** Every process uses one ordering regardless of browser selection order or JavaScript sorting.
16. **What prevents a partial group reservation?** The engine checks the complete set and verifies update counts within one transaction. A failed write rolls back the group.
17. **Can hold items prove current ownership?** No. Items survive release. The current seat pointer and hold state determine ownership.
18. **Which holds count against the event cap?** The customer's live holds and confirmed quantities for that event, plus the proposed seats.
19. **What are the default global and event hold limits?** Configuration defaults to three active holds globally and twelve held seats per event. The event cap may be tighter.
20. **What happens when normal sales close during checkout?** New allocations stop. An existing valid hold can still finish.
21. **Why can a seat be available before its expiry job runs?** The engine checks the owner's expiry against database time independently of cleanup.
22. **How does the worker avoid freeing a newer owner's seat?** Cleanup locks the original set and updates only matching owner pointers.
23. **How does version mode detect races?** Conditional writes check observed seat versions in order. A mismatch causes a transaction retry.
24. **What if a Redis pre-lock expires during allocation?** PostgreSQL still enforces ownership. The optional lock only reduces competing work.
25. **Which strategy is allowed in production?** The configuration guard requires row locking and an HTTPS origin.

### Command replay and payments

26. **How is a request key scoped?** User and operation scope the key. The fingerprint binds it to the command data.
27. **Why sort seat IDs for the fingerprint?** Reordering the same requested set should not turn a replay into a different purchase.
28. **What happens if two identical requests arrive together?** The unique request insert waits for the first transaction. A committed result can then be replayed.
29. **Why retain conflicts?** A replay should reproduce the original decision even if the seat becomes free a moment later.
30. **Where does the browser retain an uncertain command key?** `useSubmit` stores it in session storage for the path, data and decline choice. A different browser does not share that storage.
31. **How long can replay be expected?** Maintenance removes request records older than seven days. Never assume indefinite replay.
32. **Can repricing change an existing checkout?** Hold items retain the original price. Confirmation checks their sum against the stored total.
33. **How is the deadline boundary handled?** The decision uses database time at millisecond precision. Equality is expired.
34. **What prevents two successful tickets for one event seat?** The ticket primary key identifies the event seat. Booking also requires a successful payment relationship.
35. **What would a real payment integration need?** Separate provider attempt IDs, verified callbacks, reconciliation and compensation for uncertain results. Keep network calls outside seat locks.

### Delivery, admission and recovery

36. **Why write an outbox row in the transaction?** A committed transition leaves durable work even if the API exits before publishing.
37. **How can two workers deliver concurrently?** Each claims up to 20 due rows with SKIP LOCKED and a 30-second lease.
38. **Does that guarantee exactly-once delivery?** No. A crash after publication can cause another publication. Stable IDs deduplicate jobs and notifications.
39. **What if BullMQ misses an expiry?** A PostgreSQL scan finds up to 64 overdue active holds per pass and calls the same finish logic.
40. **Why publish only an event ID?** Clients fetch authoritative state, so delayed messages cannot overwrite newer seats with stale payloads.
41. **How does the client recover after reconnect?** It rejoins the event room and refreshes on acknowledgement. Periodic queries provide another recovery path.
42. **Why WebSocket-only transport?** A persistent connection avoids routing successive long-poll requests across API replicas. Redis fans invalidations out to each replica.
43. **What fails when Redis is unavailable?** Login and protected admission can fail, outbox delivery waits and throttling degrades. Existing database sessions and ownership checks still work.
44. **Does queue admission guarantee a particular seat?** No. The short-lived token admits a user to compete for an event. Allocation still checks inventory and quotas.
45. **What limits waiting-room fairness?** A head customer must poll to claim capacity. Entries expire after ten minutes and admission tokens last 90 seconds. Redis loss can disrupt order.

### Security, operations and evidence

46. **How are sessions revoked?** The server stores a hash of the opaque cookie token. Removing session records invalidates the corresponding cookies.
47. **What reduces cross-site mutation risk?** The API checks the configured origin and JSON content type, alongside a strict same-site HttpOnly session cookie.
48. **Why protect admin endpoints in Express?** Hiding React controls cannot prevent a direct HTTP call. Server middleware checks administrator privileges.
49. **How does overload differ from seat contention?** A 409 indicates a business conflict here. A 429 or 503 can reject work before the transaction makes a seat decision.
50. **Which transaction errors are retried?** Explicit retry signals and recognized concurrency errors such as deadlock or serialization failure get up to two retries with jitter.
51. **How does a request budget reach SQL?** AsyncLocalStorage carries the deadline. The transaction wrapper bounds pool wait, transaction time and local PostgreSQL timeouts.
52. **How many connections should two APIs and two workers budget?** At ten per process, allow forty plus headroom for migrations, operators and other clients.
53. **What does readiness miss?** A successful PostgreSQL readiness check alone cannot prove Redis admission, notifications or worker progress. Inspect those separately.
54. **What does the invariant scan catch?** It compares quantities, item totals, tickets, payment and booking relationships, ownership and event caps. It cannot prove all possible future interleavings.
55. **Did 130.3 requests per second mean 130 sales per second?** No. The 100-user row-lock burst produced one hold and 99 conflicts. It excluded checkout.
56. **What would make a capacity claim credible?** An isolated monitored generator, sustained representative traffic, repeated trials and separate counts for bookings, conflicts, rejects and failures. Current local samples establish narrower behavior.

## Practice explaining the project

In two minutes, draw the browser, API, PostgreSQL, Redis and worker. Explain the one-seat race, then erase the worker and explain why the deadline still holds. Finish with one measured result and one limitation. Use the [benchmark table](../benchmarks/README.md) to check the units.
