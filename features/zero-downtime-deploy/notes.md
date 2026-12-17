# Zero-downtime deploy — notes

What shipped, and why it is this way. Asked 2026-11-30: « each deployment stops the prod app for some time; the
new version goes up when it is ready ».

## What a clinic saw, measured

Deploy #101 (2026-11-30, `343189b5`), from the workflow log and `docker inspect` on the VPS:

| Time (UTC) | Event |
|---|---|
| 09:39:51 | `certs`, `postgres`, `pitr`, `backup` recreated — none of them had changed |
| 09:39:53 | old API stopped — from here nothing answers `/api` |
| 09:40:17 | database healthy again, new API started |
| 09:40:24 | new API answering |

≈ 31 s with nothing behind the proxy. Caddy's `lb_try_duration 45s` held the requests rather than 502ing, so the
symptom was a frozen app, not errors; `/health` (no hold, by design) returned 502. Every deploy from #83
(2026-10-27) to #101 shows the same « Recreate » list.

## Two causes

**1. Every deploy restarted the database.** The deploy ran `docker compose build certs postgres backup pitr` each
time. With the containerd image store, BuildKit attaches a provenance attestation that carries the build's own
time, so a fully-cached rebuild of byte-identical layers gets a **new image ID**: `clinic-internal-certs:1` kept
config `sha256:1e40e059…` on 11-29 and 11-30 while its ID went `b06121dc…` → `c447a4a4…`. Compose compares the
image ID it labelled the container with, so it recreated all four — `postgres` included — and the API had no
database until it came back. `minio` and `caddy` (pulled, never built) were never recreated, which is what
isolated the cause. Reproduced locally with compose 2.40.3 (the server's version) and `COMPOSE_BAKE=false` (the
server has no buildx plugin, so it uses the internal builder).

Switching the attestation off would NOT have been enough: the deploy's `docker builder prune --filter until=168h`
drops build cache by creation age, so about once a week the rebuild re-downloads packages into new layers — a
genuinely different image, and the same restart. The image's « Created » dates on the VPS show exactly that
(certs rebuilt 11-29 with no change to `deploy/certs/`).

**2. Stop-then-start is all compose can do here.** `container_name:` pins one container per service, so
`up -d` stops the old one and then starts the new one. Even without cause 1 that leaves the API's stop
(1–17 s: Hangfire's 15 s shutdown) plus its boot (~10 s) with nothing answering.

## What shipped

| Piece | Does |
|---|---|
| `deploy/build-local-images.sh` | hashes each infra service's build section + context (tar with sorted names, zeroed times/owners); builds only when no image already carries `<repo>:src-<hash>`; builds a shared image once (postgres/pitr) |
| `deploy/swap-service.sh` | per app service: stand-in via `compose run -d --no-deps --use-aliases --name <name>-standin` → wait for ITS healthcheck → `up -d --no-deps --wait` the real one → stop + remove the stand-in |
| `.github/scripts/breaking-migrations.sh` | lists migrations added between the live image's commit and the new one whose `Up()` drops / renames / alters; the workflow then deploys stop-first |
| `deploy-hosted.yml` | `stop_first` input; decision step; build script; swap; one converging `up` over `$prod_services` |
| `docker-compose.hosted.yml` | `start_interval: 1s` on api / web / console healthchecks |

Measured on a local copy of the topology (Caddy with the same `lb_try` block → a Node service that listens only
after 8 s and drains 3 s on SIGTERM, requests every 100 ms on three routes):

| | held routes: failed / >1 s / slowest | `/health` (no hold): failed |
|---|---|---|
| old `up -d` | 0 / 192 / 15.7 s | 124 of 166 |
| `swap-service.sh` | 0 / 0 / 136 ms | 0 of 223 |

Also exercised: an unchanged service is skipped (« nothing to swap »); a new version that never turns healthy
exits 1 with the stand-in removed and the old version still serving.

## Decisions worth knowing before changing it

- **`compose run`, not a second service and not `--scale`.** `--scale` is refused with `container_name:`, and
  dropping `container_name:` breaks ~40 `docker exec clinic-api-prod …` in docs, skills and the workflow. A
  stand-in service in an overlay would need `extends`, which reads one file — so it would miss the registry
  overlay's `image:` and restate it. `compose run` takes the service exactly as merged from every `-f`.
- **No Caddyfile change.** The stand-in answers to the service's own DNS name (`--use-aliases`); a dial to a
  container that stopped listening is refused and Go's dialer moves to the next address at once. Editing the
  Caddyfile would itself recreate Caddy on the deploy that ships it (`config-freshness.sh`).
- **The stand-in is checked by the service's own healthcheck.** No second readiness probe to keep in step; a
  service without one is refused rather than swapped blind.
- **A backfill is stop-first too, not only a drop or a rename.** The new API migrates while the old one still
  serves, so an `UPDATE`/`INSERT`/`DELETE` (or `InsertData`…) in `Up()` passes over the rows that exist when it
  runs and misses the ones the old code writes in the seconds after — left wrong with no error (e.g.
  `AddInstallmentIsAutoRaised` would leave an échéance raised meanwhile marked as typed by a dentist). Missed by
  the first version of the detector, found on review: 22 of 199 migrations carry one, 14 of them not already
  caught by the schema rule. Held by `A_Backfill_Migration_Is_Flagged_By_The_Detector`, which reads the
  script's own pattern.
- **The API was already built to run twice.** `MigrationLock` (advisory, the loser waits) serialises the
  stand-in's and the real container's migrations, and Hangfire's Postgres storage hands each job to one server.
  The relay jobs run only on the PC de secours.
- **Compose decides « changed »** (`up --dry-run` → « Recreate »). A dry run that cannot answer is treated as
  « swap »: a needless swap costs a boot, a skipped one costs the gap.
- **A failed real container leaves the stand-in RUNNING** and fails the deploy — it is the only thing still
  answering. The next deploy stops a leftover before starting a new one.
- **Unknown live commit ⇒ stop-first.** A freeze is the cheaper mistake than errors from old code on a new
  schema. The detector is deliberately coarse (any `AlterColumn`, even one that only relaxes nullability).
- **Not deployed by this change.** The first deploy carrying it finds no `src-` tag, rebuilds the four infra
  images once and therefore restarts postgres one last time — deploy it in the evening.

## Still not zero, stated

- **Old and new versions answer together** for ~1–2 s (stand-in healthy → old one receives SIGTERM). SignalR
  clients may need a reconnect attempt if negotiate and connect land on different instances; they retry.
- **Next.js exits on SIGTERM without draining** (`web`, `console`), so a page request in flight at that instant
  can still 502. Rare at clinic traffic; it was already true.
- **A Caddyfile change recreates Caddy** (~1 s of refused connections): the file is a single-file bind mount,
  so a reload would read the old inode. Mounting the directory instead would allow `caddy reload`.
- **A deliberate change under `deploy/postgres/`** still restarts the database. That is the point of it.
