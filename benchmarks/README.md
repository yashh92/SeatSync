# Local Engineering Lab

Each file is a k6 handleSummary export. Unsuffixed files use ten virtual users and -100 uses one hundred. All are independent single bursts, one reservation request per authenticated user against one shared seat on a new 500-seat event. Single local HTTP listener, Windows, Ryzen 7 7840HS with 16 logical processors, Node 24, local PostgreSQL and Redis, pool size ten. No network transit, login, checkout or warmup in these samples. The 100-user runs used an isolated Redis logical database and a running reconciliation worker. All six invariant scans passed.

| Strategy | VUs | Requests/s | Median ms | p95 ms | p99 ms | Holds | Conflicts | Unexpected |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Row |10|47.0|103.2|175.6|204.0|1|9|0|
| Version |10|46.7|110.8|192.2|208.6|1|9|0|
| Redis |10|57.7|115.8|163.9|169.7|1|9|0|
| Row |100|130.3|528.8|732.9|751.8|1|99|0|
| Version |100|130.7|532.4|734.6|751.2|1|99|0|
| Redis |100|123.4|563.6|771.8|800.7|1|99|0|

These rates include expected HTTP 409 responses. They do not estimate sustainable throughput. The version implementation changed between the ten and hundred user trials to avoid version increments on rejected allocations. One sample per configuration cannot establish a winning strategy. The CLI imports results into the test database reports table. Configure VUS, STRATEGY (row, version, redis), MODE (hot, overlap, independent, mixed, pay, repeat) and optionally K6 with the executable path. Use a dedicated _test database and isolated Redis. Single-source throttling begins at 300 writes per minute and admission is bounded at 160 concurrent requests. Larger trials include overload responses. No public route runs k6.
