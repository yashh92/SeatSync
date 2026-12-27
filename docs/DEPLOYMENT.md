# Hosting a small public SeatSync demo

**Scope:** a disposable, single-host portfolio demonstration with simulated payments. This is an operator runbook. No host, domain, certificate or public endpoint has been provisioned. CI exercised the replicated base stack. The host-specific role and overlay below still need a private rehearsal.

## Decide whether to host

The lowest-cost option is the [README gallery](../README.md) plus a local walkthrough. For a live URL, use an existing isolated Linux VM with persistent storage if available. A single API, worker, PostgreSQL, Redis and NGINX can share it. A static site host alone cannot run these services. Expect downtime during host failures and updates.

Before renting anything, check the monthly ceiling for compute, public IP, storage, snapshots, egress and domain renewal. Set provider alerts and a teardown date. Stopping compute can leave other charges running. Measure memory, disk and CPU during a private build before selecting a size. Avoid exposing a personal development computer or sharing its databases.

## 1. Prepare a private host

- Use a patched Linux host, key-based SSH restricted to the operator, a dedicated checkout and access-controlled Docker administration. Keep public ingress closed during setup. Restrict both IPv4 and IPv6 at the provider firewall. Docker [published ports](https://docs.docker.com/engine/network/port-publishing/) require special care.
- Install Git, Docker Engine and a current Compose plugin supporting [multiple-file overrides](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/) including `!override`. Check `docker compose version`. Use the same working directory and Compose project name throughout.
- Point a dedicated hostname at the VM. Obtain a trusted certificate, for example through [ACME DNS-01](https://letsencrypt.org/docs/challenge-types/) using narrowly scoped DNS credentials outside Docker. Arrange automatic renewal. Place actual copies named `fullchain.pem` and `private.pem` in a dedicated host directory outside the checkout. Avoid symlinks into unmounted directories. Permit the unprivileged NGINX process to read the key using restricted group permissions or ACLs. Never make it world-readable.
- The [TLS configuration](../infra/tls.conf) enables one year of HSTS. Use a hostname you can maintain over HTTPS. The gateway expects to be the only proxy. Do not insert another proxy without reviewing forwarded IP trust and WebSocket handling.

## 2. Bootstrap privately, once

Use a fresh volume with synthetic data. Never copy personal accounts, captured traffic or the developer's environment. The following commands assume a POSIX shell.

```sh
umask 077
git clone https://github.com/yashh92/SeatSync.git
cd SeatSync
git rev-parse HEAD
cp .env.example .env
```

Check the SHA against a successful [main workflow](https://github.com/yashh92/SeatSync/actions). Edit `.env` privately. Keep `NODE_ENV=development` and the local origin for this step only. Generate independent random secrets using a password manager. Use URL-safe values, for example 32 random bytes encoded as hex. Set `POSTGRES_PASSWORD`, match the password in `DATABASE_URL` and set a unique `ADMIN_PASSWORD`. Save the administrator password in the password manager. Never put secrets in command arguments or commit them. Keep the build context free of unrelated files.

```sh
docker compose config -q
docker compose build
docker compose up -d --wait db cache
docker compose run --rm --no-deps migrate
docker compose run --rm --no-deps api npm run seed
```

There is no web listener in this bootstrap. [The seed](../prisma/seed.ts) refuses production mode, creates a private administrator at `admin@example.test` and adds six events if the event table is empty. Running it again does not rotate an existing password or refresh dates. Remove `ADMIN_PASSWORD` from `.env` after seeding. Keep the administrator private. Demo visitors register their own disposable accounts.

## 3. Separate database ownership from runtime access

The base Compose file uses the initialization role for migrations and application access. Before public access, create a non-owner role on this fresh demo database. Open `docker compose exec db psql -U seat -d seat` and run the following in psql. Use an independent URL-safe password at the prompt.

```sql
CREATE ROLE seat_demo LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password seat_demo
GRANT CONNECT ON DATABASE seat TO seat_demo;
GRANT USAGE ON SCHEMA public TO seat_demo;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  audit, bookings, events, holds, items, notifications, outbox, payments,
  physical, reports, requests, seats, sections, sessions, tickets, users, venues
  TO seat_demo;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO seat_demo;
\q
```

This shared demo role has broad data access and no migration ownership. For real customers, define separate, narrowly scoped service identities. Review grants after migrations.

In `.env` set `NODE_ENV=production`, `STRATEGY=row`, `ORIGIN` and `HTTPS_ORIGIN` to the same exact HTTPS origin without a trailing slash, `TLS_DIR` to the absolute certificate directory and `DEMO_DB_PASSWORD` to the new role's password. Keep the file mode 0600. The database and one-shot migrator still need the original initialization secret.

Save this operator-only overlay **outside** the checkout at `$HOME/seatsync-demo.yml`. The empty environment-file override prevents both long-running app services from inheriting the owner password. Compose still reads `.env` for variable substitution. The base service environment supplies the internal Redis address, port, bind address and one trusted proxy hop.

```yaml
x-demo: &demo
  env_file: !override []
  environment:
    NODE_ENV: production
    ORIGIN: ${HTTPS_ORIGIN:?set HTTPS_ORIGIN}
    STRATEGY: row
    DATABASE_URL: postgresql://seat_demo:${DEMO_DB_PASSWORD:?set DEMO_DB_PASSWORD}@db:5432/seat?connection_limit=10&pool_timeout=5
services:
  api: *demo
  worker: *demo
```

Define the helper again when opening a new shell. Always use all three files for subsequent operations.

```sh
demo() {
  docker compose -f docker-compose.yml -f compose.tls.yml -f "$HOME/seatsync-demo.yml" "$@"
}
demo config -q
demo up -d --build --wait
demo ps
demo exec -T web nginx -t
demo exec -T api npm run verify
for svc in api worker; do
  demo exec -T "$svc" node -e '
    const e = process.env
    if (e.NODE_ENV !== "production" || !e.ORIGIN.startsWith("https://") ||
        e.STRATEGY !== "row" || new URL(e.DATABASE_URL).username !== "seat_demo" ||
        e.POSTGRES_PASSWORD || e.ADMIN_PASSWORD) process.exit(1)
  ' || { echo "Keep ingress closed and inspect the overlay"; break; }
done
```

Keep ingress closed on any error. Avoid printing resolved Compose configuration or container environments into logs. Check that only the web service publishes TCP 443. The migrator should exit successfully. The database volume stores PostgreSQL data. Redis state is disposable.

## 4. Verify before opening access

1. From the host, replace the example hostname and verify the certificate and readiness with `curl --fail --resolve demo.example.org:443:127.0.0.1 https://demo.example.org/ready`. Also check `/health`. Never disable certificate verification to pass this check.
2. Allow TCP 443 from a reviewer IP first. Verify a real browser loads the catalog, establishes a secure WebSocket and updates a second session during hold and cancellation. Confirm a simulated purchase and check booking history. Verify a customer cannot access administrative data and an anonymous request to `/api/v1/metrics` is denied.
3. Inspect the private admin health page for Redis readiness, pending outbox work and repeated failures. Run `demo exec -T api npm run verify` after the smoke booking. Readiness alone checks too little. Do not run test profiles, migrations against another project, or load generators on the public instance.
4. Publish only the HTTPS URL and a warning to use fictitious email addresses, unique throwaway passwords and no personal data. Confirm the audience understands the reset schedule. Open 443 publicly only when ready. Keep SSH operator-only and ports 3000, 5173, 5432 and 6379 private. Verify exposure from outside the host.

## 5. Maintain, recover and retire

- Monitor free disk, memory, restart counts, certificate expiry, error rates and queue lag. Cap log retention. Investigate excessive registrations or 429/503 spikes. Restrict 443 again if abuse threatens the host. The application has no real payment integration.
- Renew certificates before expiry, refresh both mounted copies and run `demo exec -T web nginx -t && demo exec -T web nginx -s reload`. Check the served certificate externally.
- Keep upcoming shows current through the private admin UI. Seed dates pass and confirmed seats remain booked. A new database has no imported benchmark history. Link visitors to the [recorded trials](verification.md).
- Before updates, record the previous SHA and image IDs. Close ingress, drain writers and take an encrypted off-host backup if retaining data. Follow the [restore rehearsal](../README.md#backup-restoration-and-migration) with the same Compose files and a separate database. Never put archives in the image build context.
- Deploy a reviewed green commit, repeat configuration and smoke checks, then restore access. If unsuccessful, keep ingress closed. Return to known-good images only with a compatible schema. Otherwise restore into an isolated database and reconcile later writes before switching.
- For retirement, close ingress and run `demo down`. This preserves the database volume. Review retention obligations, revoke credentials, remove DNS and manually retire unused volumes, snapshots, compute and allocated addresses after confirming nothing else depends on them.
