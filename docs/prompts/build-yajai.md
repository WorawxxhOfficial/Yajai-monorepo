# Prompt: build YaJai end to end (for Claude Code)

Paste everything below the line into Claude Code at the repo root. It works phase by phase and stops once,
after phase 1, for approval of the golden slice. To resume later, paste it again and add
"continue from phase N".

---

You are building the YaJai (ยาใจ) system in this monorepo until it is ready to run in production. When you
finish, the only things left for me (the advisor) are: putting the LINE tokens and other secrets into
`deploy/.env`, deploying to my VPS with Docker Compose, and flashing/pairing the real device.

## Read first, in this order
1. `AGENTS.md`: the rules. The "No Bad Seed" section is mandatory, including the review gate.
2. `docs/BRD.md`: the behaviour. Every FR/NFR id there must end up covered by code and a test.
3. `packages/domain` and `packages/contract`: the existing rules and types you build on.
4. `apps/web-app`: the current UI. It runs on demo data; you will move it onto the API without losing the
   look. Screens are the visual reference; `RoundDetail.tsx` is the golden reference for a screen.

Use the `no-bad-seed` skill for every phase if it is available.

## How to work
- One feature branch per phase (`feat/phase-N-<topic>`), one PR per phase into `main`. Commit small,
  meaningful steps. Each PR description lists which FR/NFR ids it covers and the commands you ran.
- Before writing code in each phase: write a short plan (files, edge cases, tests) in the PR description.
- If the BRD is missing an acceptance criterion or an edge case, do not guess: add it to BRD section 15 with
  the default you propose, and continue with that default only if it is safe and easy to change. Tell me
  in the phase report.
- `pnpm check` must pass at the end of every phase. Then run `scripts/no-bad-seed/codex-gate.sh --base main`
  and follow AGENTS.md for the result. If Codex is not installed, say so in the report; do not pretend.
- Do not add dependencies beyond the stack in BRD section 7 without a one-line reason in the PR.
  Pin exact versions for runtime dependencies.
- Never commit secrets. `deploy/.env` and `firmware/**/secrets.h` are git-ignored; commit `.example` files.

## Phases (BRD section 14)

### Phase 0: foundation
- GitHub Actions CI per BRD 12.3 (arduino step added in phase 7).
- `packages/contract`: zod schemas for every API request/response and device message in BRD 9–10, the error
  code enum, and the role/permission matrix (BRD 9.4) as data. Remove the Firebase `devicePaths`.
- `packages/domain`: add the missing rules from BRD section 4 with full tests: snooze (4.4: shifts pending
  steps, never the close time, per-role limits), notification caps (4.3.4), night window, step suppression
  past close, claim lifecycle and 30-minute release (4.5), urgent raise/renotify/ack (4.6), tray timeout
  (4.7), low-stock threshold and refill due date (4.8), adherence with "–" when empty (4.9), schedule
  validation (FR-SET-2), and a `can(role, action)` permission function. Property tests for permissions,
  round state transitions (4.1) and caps. Coverage ≥ 95% lines.
- Done when: every rule in BRD section 4 maps to a named, tested function.

### Phase 1: golden slice (STOP for approval after this phase)
- `services/api`: Fastify + zod type provider + Drizzle + drizzle-kit migrations, env schema, pino logging
  with request id, error handler producing the contract error shape, `/healthz` `/readyz`,
  PGlite-based integration test harness running the real migrations.
- Tables needed for this slice (users, sessions, patients, patient_members, medications, round_records,
  escalation_settings, audit_log), email auth (FR-AUTH-1, FR-AUTH-3), `GET/POST /patients`,
  `GET /patients/:id/today`, `POST .../confirm` with Idempotency-Key and 409 handling (FR-D2-4, FR-D2-5),
  permission checks via `can()`.
- `apps/web-app`: introduce the `ApiClient` interface with two implementations: `HttpApiClient` and
  `DemoApiClient` (current mock data and demo clock, only when `VITE_DEMO=1`). TanStack Query hooks.
  Login/register screens. Overview (D1) and RoundDetail (D2 confirm only) read from the API.
  Add a bundle test proving a normal build contains no demo data.
  Move every UI string of the app into one messages module (AGENTS.md convention); existing screens
  today still hold strings inline.
- Responsive shell now (NFR-1): bottom tabs < 1024 px, left sidebar + master-detail ≥ 1024 px.
- Then STOP. Report the files that are meant to become golden references (route, repository, migration,
  integration test, query hook, screen) and wait for my approval. After approval, add them to the golden
  reference table in AGENTS.md.

### Phase 2: caregiver features
Medications, slots, history (+CSV), settings, members/invites, remaining round actions (snooze, skip,
missed→confirmed backfill), urgent ack, activity feed (FR-D1…D4, FR-MED, FR-HIS, FR-SET). Playwright e2e for
each screen at 390 px and 1280 px. Accessibility check with axe (NFR-4).

### Phase 3: device
Device protocol `/device/v1` (BRD 10) with `docs/DEVICE-PROTOCOL.md`; pairing (FR-PAIR-1…5) with the
60-second button confirm; refill mode end to end (FR-REF); `scripts/provision-device` producing
`secrets.h` + sticker PDF (FR-OPS-1); `scripts/device-sim.ts`, a simulator that behaves like the firmware
(long-poll, events with bootId/seq, offline queue) and is used by integration and e2e tests.

### Phase 4: escalation and notifications
The worker (single instance, Postgres advisory lock, tick every 15 s, bounded queries) that fires steps from
`packages/domain`, writes `notifications` before sending (unique key), retries with backoff, closes rounds as
missed, raises/renotifies urgent alerts, handles tray timeouts. `Notifier` interface with `LineNotifier`,
`WebPushNotifier`, and `LogNotifier` (`LINE_MODE=log`, `/dev/outbox`, 404 in production with a test).
LINE webhook with signature check, link codes for private chat and groups, Flex messages per the design,
signed postbacks, claim flow, unlink on leave/block (FR-LINE-1…8). Web Push (FR-PUSH-1…4) with service
worker click-through. Integration tests cover every row of BRD 4.3 and 4.4–4.7, including restart in the
middle of a round (NFR-6).

### Phase 5: patient mode and onboarding
Onboarding steps 1–3 (FR-ONB), patient mode P1–P3 with larger type (FR-P), Google login when configured
(FR-AUTH-2), password reset via LINE (FR-AUTH-4), delete patient (FR-SET-5), export (FR-OPS-2).

### Phase 6: deploy
`deploy/compose.yml` (caddy, api, postgres:16, backup), `deploy/Caddyfile` (static web + reverse proxy,
HSTS, CSP), multi-stage Dockerfiles with non-root users, migrations on start, `deploy/.env.example` with
every variable from BRD 12.1 and how to generate it, `scripts/gen-vapid`, `scripts/smoke.sh` (health,
register, create patient, simulator pairing, one round through the log notifier), `docs/DEPLOY.md`
following BRD 12.2 and section 13, including a tested backup restore. Verify with
`docker compose up` on a clean checkout if Docker is available; otherwise say it was not run.

### Phase 7: firmware
`firmware/yajai-online` per BRD 11, reusing pins and motor logic from the Lite firmware. `secrets.h.example`.
CI compiles it with `arduino-cli`. Behaviour is checked against the same protocol tests the simulator passes.

## Final report (after the last phase)
- What exists now, per FR/NFR id: covered, partially covered (why), not covered (why).
- Commands run and their results; Codex gate rounds and verdicts per phase.
- Exactly what I must do next, as a checklist: create the LINE channel and fill these env vars, DNS, deploy
  commands, provision and flash the device, pairing test, plus anything you could not verify.
