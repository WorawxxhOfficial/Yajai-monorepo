# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, etc.) working in this repo. `CLAUDE.md` imports this file.

## Project

YaJai (ยาใจ) is a student project: an ESP32 pill dispenser + web app (PWA) + LINE bot that escalates missed
doses to family. The team is three M.4 students and a teacher with no tech background; the software advisor
owns the software side.

**Source of truth for behaviour: [`docs/BRD.md`](docs/BRD.md).** If code and the BRD disagree, the BRD wins.
If the BRD does not cover a case, do not guess: add it to BRD section 15 (open questions) and ask.
Hardware dimensions and pins: `YaJai_Project_Proposal_v1.0.pdf` section 8.4 (kept outside the repo).

## Layout

- `apps/web-prototype` — React 19 + TS + Vite + three.js. Team-facing exploded view of the device.
- `apps/web-app` — PWA for caregivers and patients. Screens read data only through the `ApiClient` + TanStack Query
  hooks in `src/api`; UI text lives in `src/messages.ts`. Demo data and the not-yet-migrated demo screens live in
  `src/demo` and are bundled only when `VITE_DEMO=1` (Vercel); `scripts/check-bundle.mjs` fails a normal build that
  contains them.
- `services/api` — Fastify 5 + Drizzle (Postgres; PGlite in tests). Migrations in `drizzle/`, repositories in
  `src/db/repositories`, rules called from `src/services`, routes in `src/routes`.
- `packages/contract` — zod schemas for every API body/response (`src/api/*`), the device protocol (`src/device.ts`),
  error codes (`src/errors.ts`) and the permission matrix as data (`src/permissions.ts`).
- `packages/domain` — pure business rules (BRD section 4), one module per rule group. Unit and property tests
  (fast-check) with vitest; coverage ≥ 95% lines; the suite also runs under a non-Bangkok `TZ`.
- `services/api/scripts` — `device-sim.ts` (speaks `/device/v1` like the firmware; tests drive it) and
  `provision-device.ts` (new devices: `secrets.h`, never committed, and 40×40 mm stickers). Protocol:
  [`docs/DEVICE-PROTOCOL.md`](docs/DEVICE-PROTOCOL.md).
- `services/api/src/worker` — background worker started by `main.ts`: plans reminders (BRD 4.3, 4.6) and sends them
  through `src/notify` (`LINE_MODE=log` keeps them in `/dev/outbox`). LINE webhook: `src/routes/lineWebhook.ts`.
- `services/api/src/oidc` — Google sign-in (FR-AUTH-2) behind the `GoogleOidc` interface; routes never call Google directly.
  `services/api/scripts/ops.ts` — operator commands (`reset-password`, `list-devices`, `export-patient`).
- `deploy/` — production stack (`compose.yml`, `Caddyfile`, `.env.example`, `backup/`); runbook in [`docs/DEPLOY.md`](docs/DEPLOY.md),
  smoke test `scripts/smoke.sh`. Images: `services/api/Dockerfile`, `apps/web-app/Dockerfile` (build from the repo root).
- `firmware/yajai-online` — ESP32 Arduino sketch (BRD 11; versions pinned in `sketch.yaml`). Pure logic in `yajai_core.*`
  (no Arduino calls), checked against `packages/domain` and the device schemas by `pnpm firmware-check`; pins and
  timing only in `config.h`; NVS in `store.*`; pins in `hardware.*`; round state machine in `dispenser.*` (core 1);
  network task in `net.*` (core 0). `secrets.h` comes from `provision-device` and is never committed.

## Conventions

- Package manager: pnpm workspaces (`pnpm@11.24.0`). Node 22 (`.nvmrc`).
- UI copy is Thai, plain and friendly. All UI strings of an app live in one messages module.
- Fonts: `Inter Variable` for Latin, `Anuphan` for Thai glyphs. Both from @fontsource.
- Colours: teal `#0E6A65`, warm cream `#F6F2EA`, orange `#E07A2F` for state/selection, sun `#F2C14E`.
- Time zone is always `Asia/Bangkok`. Dates are `YYYY-MM-DD` strings in Thai time; instants are ISO strings
  or `timestamptz`.
- Exploded view: 1 scene unit = 10 mm; part data only in `src/exploded/parts.ts`; no `transmission` materials
  or post-processing; respect `prefers-reduced-motion`; `?debug` exposes `window.__yajai`.

## No Bad Seed

Every line here becomes a pattern later agents copy. Build it right the first time.

### Project table

| | |
|---|---|
| Base branch | `main` (work on a feature branch, open a PR) |
| Install | `pnpm install --frozen-lockfile` |
| Lint | `pnpm lint` (zero warnings) |
| Type check | `pnpm typecheck` |
| Test | `pnpm test` |
| Build | `pnpm build` |
| Firmware | `pnpm firmware-check` (needs `g++`); `arduino-cli compile --profile yajai firmware/yajai-online` (CI) |
| Everything | `pnpm check` (run before every commit) |
| e2e (Playwright + axe, 390 and 1280 px) | `pnpm e2e` (needs Postgres; see `apps/web-app/playwright.config.ts`) |
| Review gate | `scripts/no-bad-seed/codex-gate.sh --uncommitted` |

### Golden references (follow their structure; do not copy a file just because it is nearby)

| Kind of work | Reference |
|---|---|
| Business rule | `packages/domain/src/transitions.ts` + `packages/domain/src/rules.test.ts` (refusals return a `Decision` with a contract error code) |
| Invariant / "can't be missing" | `required()` in `packages/domain/src/assert.ts` (never the `!` operator) |
| Shared type, constant or schema | `packages/contract/src/api/rounds.ts` (zod schema + inferred type, nothing else) |
| Screen | `apps/web-app/src/screens/RoundDetail.tsx` (data from query hooks, rules from `@yajai/domain`, text from `messages.ts`) |
| API route | `services/api/src/routes/patients.ts` (zod schemas from the contract, `requireUser` + `requireAccess` first, logic in `src/services`) |
| DB access | `services/api/src/db/repositories/rounds.ts` (Drizzle only, row lock inside the caller's transaction) |
| Migration | `services/api/drizzle/0000_init.sql` (generated by drizzle-kit from `src/db/schema.ts`, checks in SQL) |
| Integration test | `services/api/test/rounds.test.ts` (PGlite with real migrations, `TestClock`, HTTP through `app.inject`) |
| Query hook | `apps/web-app/src/api/hooks.ts` (one `ApiClient`, keys in `api/keys.ts`, idempotency key per press) |
| Device endpoint | `services/api/src/routes/device.ts` + `src/services/deviceProtocol.ts` (`requireDevice` first, refusals audited not thrown, commands through `CommandQueue` and woken after commit). **Proposed in phase 3; the advisor approves before it is reused.** |
| Worker, notifier | `services/api/src/worker/escalation.ts` + `sender.ts` + `src/notify/notifier.ts` (planner writes rows under a per-patient advisory lock, rows unique per send, sender leases and retries; only the `Notifier` talks to LINE/push). **Proposed in phase 4; the advisor approves before it is reused.** |

### One way to do each job

| Job | The one way |
|---|---|
| Business rules | functions in `packages/domain`; never re-implemented in screens, routes or SQL |
| Validation of outside input | zod schemas in `packages/contract`, used by both client and server |
| Server data access | Drizzle in `services/api/src/db` repositories; no raw SQL strings outside them |
| Client data fetching | the single `ApiClient` + TanStack Query hooks; no `fetch` in components |
| Sending LINE / Web Push | the `Notifier` interface; never call the LINE SDK from routes |
| Config / secrets | env parsed once by a zod schema at start-up; never `process.env` elsewhere |
| Errors to the client | `{ error: { code, message, details } }` with `code` from the contract enum |
| Logging | the Fastify/pino logger with request id; `console.warn/error` only in browser code |
| Time | helpers in `packages/domain/src/time.ts` (always Asia/Bangkok, never the host time zone); never `new Date()` inside a rule (pass `now` in) |
| Demo data | only behind `VITE_DEMO=1` via the demo `ApiClient`; never in a production path |

If the existing way is wrong, stop and propose replacing it everywhere. Never add a second way.

### While writing

- No silent failures: no empty `catch`, no swallowed promise errors, no `!`, `as any`, `@ts-ignore`,
  `eslint-disable` without a reason on the same line.
- Validate every outside input (HTTP body, query, params, LINE webhook, device events, env, localStorage).
  Handle every error result.
- Check permissions on every API endpoint, server side (BRD 9.4). Hiding a button is not access control.
- No unbounded work in hot paths: bounded loops, no N+1 queries, paginated lists, indexed lookups.
- Functions about 60 lines or less (lint warns at 80; components at 140 because of JSX); honest names.
- No dead or commented-out code, no placeholder data in production paths, no TODO without an issue link.
- Never edit a test to make it pass; never loosen lint, type, or coverage settings.
- Never log secrets, tokens, passwords, or health notes.

### Tests, in the same change

- Unit test for every rule and every edge case listed in the BRD.
- Bug fix: a regression test that fails on the old code.
- Property/invariant tests for permissions, state machines (round outcomes), slot arithmetic and caps.
- Integration test (PGlite) whenever DB, worker, webhook or device protocol is touched.
- e2e (Playwright) for user flows, at 390 px and 1280 px wide.

### Bug found: pull the whole plant

Root cause → search the repo for every copy of the same pattern → fix them all in this change → add a test
or lint rule so it cannot come back → write cause, why checks missed it, and where else it was found in the PR.

### Before saying done

Run `pnpm check`, then the review gate. Fix every P0/P1 the gate reports (max 3 rounds). If Codex is not
available, review the diff yourself with `scripts/no-bad-seed/review-prompt.md` and say plainly that no
Codex review ran. Never say "done", "tested" or "verified" for anything you did not actually run.
