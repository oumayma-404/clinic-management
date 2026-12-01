# `e2e/` — the hot-path gate

The money, fiche and devis paths, exercised end to end. **135 tests across 18 spec files**; scenario ids match
[`features/e2e-hot-paths/scenarios.md`](../features/e2e-hot-paths/scenarios.md), so a red line in the log points
straight at the row describing it.

## Why this exists at all

Two gates already run on every push, and **neither can see any of this**.

- **`api`'s unit suite structurally cannot.** `api/CLAUDE.md` says it plainly: nothing in `UnitTests` touches a
  database. Every tier-0 scenario here is « this figure is right on the screen you touched and wrong on the four
  you did not » — a fiche's payment reaching la caisse on the *séance's* own day, a plan dropped whole from
  « Créances » by the devis→note bridge, an odontogram asserting an implant from a step 1 of 2. Those are facts
  about the reads over the database, and the only way to hold them is to run the product.
- **`web`'s gate cannot either.** `tsc --noEmit` + `check:responsive` + `next build` all passed while every
  `Completed` treatment plan threw during render and its workspace showed **nothing**. Only a browser saw it.
  That is `PLAN-01`.

## Running it locally

Needs the stack up: Docker (postgres + minio), the API on :5000, `web` on :3000.

### ⚠️ Serve `web` with the **standalone** server, not `npm run start` and not `next dev`

```bash
cd web && npm run build
cp -r .next/static  .next/standalone/.next/static     # build does not copy these
cp -r public        .next/standalone/public
PORT=3000 node .next/standalone/server.js
```

Both of the obvious alternatives break a long run, **and neither says so**:

- **`npm run start`** — `next.config.ts` sets `output: 'standalone'`. `next start` prints « "next start" does
  not work with "output: standalone" configuration », **binds anyway**, reports « Ready in 630ms », serves a
  few requests, and then **exits silently**. Measured 2026-09-11: the readiness poll went green, ~35 tests
  passed, the server vanished, and every later browser test failed with `net::ERR_CONNECTION_REFUSED` — which
  the report renders as **ten product defects** (seven `XCUT-09`, `PLAN-04`, `EDIT-06`, `EDIT-07`). Nothing in
  the server log says it died.
- **`next dev`** — degrades. Measured twice: a dev server serving `Jest worker encountered 2 child process
  exceptions, exceeding retry limit` on every route, which renders in a screenshot as a Next.js error overlay
  and in the report as five failed money tests. It also **respawns and steals :3000** if a watcher is running,
  so check *which* process is listening before trusting a run:
  ```powershell
  (Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object -First 1).OwningProcess
  ```

### Serve it on a port nothing else wants

```bash
HOSTNAME=127.0.0.1 PORT=3100 node .next/standalone/server.js
CLINIC_ORIGIN=http://localhost:3100 npx playwright test
```

⚠️ **:3000 is contested on a developer machine**, and losing that fight does not look like losing a fight.
Measured 2026-09-11: an editor task kept respawning `next dev` on :3000 minutes after it was killed, so three
separate runs were served by a process that was not the one under test — and one of them **hung the first
browser test for 2.1 hours** before the shared session died and the remaining **93 tests failed in ~40 ms
each**, which reads as a catastrophic product regression. `CLINIC_ORIGIN` exists for exactly this
(`lib/env.ts`); a port nobody else claims removes the whole class.

⚠️ And `HOSTNAME` matters: the standalone server otherwise binds the machine's **hostname**, so it answers on
`http://DESKTOP-XXXX:3100` and `localhost` is refused — which presents as `ERR_CONNECTION_REFUSED` against a
server that is plainly running and printing « Ready ».

The rule behind all of it: **verify the environment before believing any result**
(`.claude/rules/verification.md` § 6). Of 14 failures in the 2026-09-11 pass, **13 were the harness or the
environment** and one was a stale locator. Zero were the product.

```bash
cd e2e
npm install
npx playwright install chromium      # once; the local run prefers real Chrome via `channel`
npx playwright test                  # the whole gate
npx playwright test --grep @t0       # tier-0 only
npx playwright test specs/fiche-money.spec.ts
npx playwright show-report .artifacts/report
```

### Credentials

⚠️ **None are in this repository, on purpose.** This codebase's own convention is explicit — `appsettings.json`
carries « SECRET — do NOT commit a value here » — and a password in a git history is
permanent, survives a change of repository visibility, and here belongs to an **admin** on a database of
real-shaped patient data. `lib/env.ts` therefore reads them, in order, from:

1. **the environment** — `CLINIC_EMAIL`, `CLINIC_PASSWORD`, `CLINIC_ID`, and `CLINIC_TOTP_SECRET` **only if the account
   turned the optional second factor on** (a developer's enrolled dev admin). What CI supplies.
2. **`e2e/credentials.local.json`** — git-ignored. `cp credentials.local.example.json credentials.local.json`
   and fill it in.

With neither, the suite **fails at setup with these instructions** rather than signing in as nobody and
reporting a green run. On a developer machine the values are the throwaway dev admin recorded in
`~/.claude/skills/clinic-browser/SKILL.md`.

### ⚠️ Loosen the rate limiter, or the tail of a full run 429s

The auth window is **30 attempts per five minutes per account**, and the browser half exchanges a token
(`/bff/auth/token` → `/api/auth/refresh`, an `/api/auth/*` call) on **every navigation**. A full pass passes 30
in about ninety seconds, and the 429 that follows reads exactly like a broken endpoint. Measured: `CAT-05` and
`STEP-04/05` failed at the end of a full run and both passed in isolation.

`RateLimiting.cs` exposes the keys for precisely this — « so an unusually busy cabinet can be loosened ». Start
the API with:

```bash
RateLimiting__Auth__PermitLimit=2000 \
RateLimiting__Auth__AddressPermitLimit=5000 \
RateLimiting__Api__PermitLimit=5000 \
  dotnet run --project api/ClinicManagement.API
```

CI's `e2e` job sets the same three. `ClinicApi` also honours `Retry-After` on top, so a genuine limit is still
backed off rather than hidden — but the burst is an artefact of the harness, not of the product, and it should
not be the thing under test.

### Afterwards, on a shared database

```bash
docker exec -i clinic-postgres psql -U clinic_user -d clinic_management < cleanup.sql
```

A full pass creates ~65 fixture patients with their invoices, payments and plans, and those land in the **same**
caisse, « Créances » and dashboard you read all day. One run is a nuisance; five is 300 patients and the day's
figures stop meaning anything. CI bootstraps an empty database per run, so it never needs this.

## Running it against a fresh database (what CI does)

```bash
# 1. Start the API — this is also what APPLIES THE MIGRATIONS.
#    ⚠️ Order matters: `provision-clinic` intercepts before the web host boots, so run first on an empty
#       database it fails with « relation "Users" does not exist ».
dotnet run --project api/ClinicManagement.API

# 2. A clinic and its first administrator, through the product's own operator verb.
dotnet run --project api/ClinicManagement.API -- provision-clinic \
    --name "Cabinet E2E" --admin-email e2e.runner@cabinet-e2e.tn --admin-name "Dr E2E"

# 3. Spend the one-time password, seed the catalogue.
node e2e/bootstrap.mjs --temp-password '<the printed password>'
#    → prints CLINIC_EMAIL / CLINIC_PASSWORD / CLINIC_ID
```

The second factor is optional and off by default (`features/sign-in-without-authenticator/`), so the bootstrapped
account is never enrolled and step 3 is e-mail + password only; a 429 from the auth rate limiter is waited out.

## Read-only mode — the deploy smoke

```bash
CLINIC_E2E_READONLY=1 \
CLINIC_ORIGIN=https://… CLINIC_API=https://…/api \
CLINIC_EMAIL=… CLINIC_PASSWORD=… [CLINIC_TOTP_SECRET=…] \
  npx playwright test
```

Skips every `@mutating` spec — most of the suite — because a practice's real ledger is not a fixture. What runs
is `smoke-readonly.spec.ts` plus the `XCUT-09` route checks: does every hot-path screen render *inside the
application*, does it raise no render crash, does the page scroller still clip its own absolutes, and do the
money reads **agree with each other**. Compared read-against-read, never against a literal, so it works on any
database with any amount of real money in it.

`deploy-hosted.yml` runs this after `/health` and `verify-schema`, as a **warning, not a gate**: by then the
deploy is already serving, so failing the workflow rolls nothing back.

## How a test is built

**Arrange over the API · act in the browser · assert on the coupled reads.**

```
api.startTreatment(…)              arrange — the wire, because arranging « a plan bridged to a live
arrange.fiche(…)                             note that has collected 800 of 1 000 » through the UI is a
                                             dozen dialogs, and the scenario under test would be consumed
                                             by its own setup

gotoApp(page, '/patients/…')        act — always the real gesture. Half the defects this suite exists for
page.getByLabel(…).fill(…)                live entirely in the client: a field the server also imposes,
                                          a `plan.items[0]`, a `setError` that poisons a form for good

api.billingSummary(patientId)       assert — on the FIGURE, on every surface that should have moved,
api.receivables(); api.caisse()             never on a toast
```

## Things that will bite you

Each cost real time in the pass that produced this suite; each is also documented at its call site.

| | |
|---|---|
| `workers: 1` is **load-bearing** | half of what is asserted is a clinic-wide total; two tests billing concurrently make each other's expected figure wrong. Parallelising does not make it fast, it makes it lie |
| One browser **page** per worker | the BFF rotates its refresh cookie on every `/bff/auth/token` and `PreviousCredentialHash` **detects** a replay rather than forgiving it. Two holders of the original cookie end the session ~20 s in — green early, « element not found » late |
| Never `page.goto` directly | use `gotoApp()`. On the login page most assertions pass **vacuously**: it is short, does not scroll, and raises no console error. Seven `XCUT-09` checks once reported green from there |
| Never name a catalogue act or its tarif | use `protocolAct` / `singleSeanceAct` / `procedureWhere`. Seven tests green on the developer's catalogue failed on a freshly seeded one, all of them looking like product defects |
| `/odontogram` is a **bare array** | not `{ items }`. `chart.items ?? []` makes « nothing is charted » always true |
| The caisse window is `fromDay`/`toDay` | **an unknown query parameter is ignored, never refused**, so `fromDate` silently returns *today* |
| The ledger field is `movements` | not `items` |
| `treatmentPlanId` is required **beside** `treatmentPlanItemId` | and its refusal is the *same sentence* the real `plan.items[0]` defect produces |
| A collapsed act card renders **no** price input | only the armed one does; counting inputs measures how many cards are open |
| A 429 is the limiter working | `ClinicApi` backs off on `Retry-After`. Do not shorten it |
| Don't debug against a long-lived `next dev` | one up 11½ hours served `Jest worker encountered 2 child process exceptions` on every route. CI runs a production build |
| Never run two Playwright processes at once | they share `outputDir`, so one deletes the traces the other is writing and the second reports `ENOENT` failures that have nothing to do with the tests. Three « failures » of a 14-minute run were exactly this |
