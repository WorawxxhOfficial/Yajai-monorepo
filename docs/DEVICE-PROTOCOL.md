# Device protocol `/device/v1`

How the YaJai dispenser (ESP32 firmware, BRD 11) and the API talk. BRD section 10 holds the rules; this file
holds the details. The zod schemas in [`packages/contract/src/device.ts`](../packages/contract/src/device.ts)
are the exact shapes: when this file and the schemas disagree, the schemas win and this file is fixed.

`services/api/scripts/device-sim.ts` speaks this protocol the way the firmware must. The integration tests
(`services/api/test/devices.test.ts`, `refill.test.ts`) and the e2e test (`apps/web-app/e2e/device.e2e.ts`)
drive it, so anything the simulator does is tested against the real server.

## Making a device

```sh
DATABASE_URL=postgres://… PUBLIC_URL=https://app.example SERVER_URL=https://app.example \
  pnpm provision-device --count 3 --out provisioned
```

For each device this adds a row (only sha256 hashes of the claim code and secret are stored) and writes:

| File | Use |
|---|---|
| `provisioned/<deviceId>/secrets.h` | `DEVICE_ID`, `DEVICE_SECRET`, `SERVER_URL` for the firmware. Never commit (git-ignored). |
| `provisioned/stickers.pdf` | One 40 × 40 mm page per device: QR code of `PUBLIC_URL/#/pair?d=<id>&c=<code>` plus the id and code in text. |
| `provisioned/devices.csv` | Id and claim code of each device for the workshop log. No secrets. |

Ids look like `YJ-7Q3K`; claim codes are 6 characters. Both use letters and digits without `I`, `O`, `0`, `1`.
The secret is 32 random bytes, base64url (43 characters).

## Authentication and limits

Every request carries `Authorization: Device <deviceId>:<secret>`. A missing, malformed or wrong header is
`401 UNAUTHENTICATED`. Each device may make 120 requests a minute; more is `429 RATE_LIMITED`. Any accepted
request counts as "seen"; a device with no request for 3 minutes shows as offline.

Errors use the API's error body: `{ "error": { "code", "message", "details" } }`.

## Endpoints

### `GET /device/v1/config`

Everything the device needs to run on its own, kept in NVS:

| Field | Meaning |
|---|---|
| `configVersion` | Changes when anything below changes. |
| `serverTime` | Epoch milliseconds, to set the clock. |
| `schedule` | `HH:MM` for `morning`, `noon`, `evening`, `bedtime` (Asia/Bangkok). |
| `cycleStartDate` | Day 1 of the tray (`YYYY-MM-DD`), or null before the first refill. |
| `slots` | 28 numbers, slot 1 first: pills in each slot. `0` = empty, rotate past it. Slot `n` is day `⌊(n−1)/4⌋` of the cycle, round `(n−1) mod 4`. |
| `night` | Quiet hours `{ start, end }`. |
| `repeatAfterMinutes`, `silenceAfterMinutes` | The device's own repeat and stop-sound steps, in minutes after round start. |
| `closeAfterMinutes` | Per round: minutes after start when the round closes. The device must not dispense a closed round. |

An unpaired device gets the default schedule and 28 empty slots.

The version goes up when the device is paired or unpaired, when the round times or notification settings
change, and when a refill finishes. Editing a medication does not change it: the pills in the tray are the
old set until the next refill (the app says so on the tray).

### `POST /device/v1/status` (every 60 s)

Body: `{ fw, slot, trayHasPills, rssi, uptime, configVersion }`.
Answer: `{ refetchConfig, serverTime }`. `refetchConfig` is true when the device's `configVersion` is not the
server's; the device then calls `GET /config`.

### `POST /device/v1/events`

Body: `{ events: [...] }`, 1 to 50 events. Each event: `{ bootId, seq, at, type, payload }`.

- `bootId` is new at every power-on; `seq` counts from 0 within a boot. The server stores each
  `(device, bootId, seq)` once. Sending it again is fine: it is counted in `duplicates` and not applied again.
- `at` is when it happened on the device (ISO time).
- While offline the device keeps up to 200 events (oldest dropped first) and sends them later in order.

Answer: `{ accepted, duplicates }`. A malformed batch is `400 VALIDATION_FAILED` and nothing in it is stored.

| Type | Payload | What the server does |
|---|---|---|
| `pair_confirmed` | `{ pairingId }` | Binds the device to the patient if the pairing is this device's and still within its 60 s. The patient's previous device is released. |
| `refill_slot_ready` | `{ slot }` | The device stands at `slot` in refill mode; the app may go on if it is the slot being filled. |
| `dispensed` | `{ date, round, slot, byButton }` | Records the round as taken via the device, at `min(at, server now)`. |
| `round_alert`, `tray_picked`, `tray_timeout`, `snoozed`, `skipped_to_bin`, `homed` | see schema | Stored for history; phase 4 uses them for notifications. |
| `error` | `{ code, message }` | Audited as `device.error`. |

A business refusal (for example `dispensed` for a round the server already closed, or a late
`pair_confirmed`) is stored and audited (`device.dispensed_refused`, `device.event_refused`) but still
answered as accepted, so the device does not resend it forever. The device is the truth for the plate and
what it dropped; the server is the truth for the round's outcome (BRD 10).

### `GET /device/v1/commands?wait=25`

Long-poll. Answers at once when commands are waiting, otherwise waits up to `wait` seconds (max 25) and
answers `{ commands: [] }`. A command queued while the device waits is delivered within moments.

Each command: `{ id, type, payload, expiresAt }`. An expired command is never sent. A command that was sent
but not acknowledged is sent again after 60 s, until it expires. At most 20 commands per answer.

| Type | Payload | Device does | Expires after |
|---|---|---|---|
| `pair_confirm` | `{ pairingId, seconds }` | Blink and beep; on a button press within `seconds` send `pair_confirmed`. | 60 s |
| `refill_goto` | `{ slot }` | Enter refill mode, turn to `slot`, then send `refill_slot_ready`. | 5 min |
| `refill_end` | `{}` | Leave refill mode. | 5 min |
| `reload_config` | `{}` | `GET /config` now. | 1 h |
| `home` | `{}` | Turn to the start position, then send `homed`. | 5 min |
| `test_sound` | `{}` | Play the alert once. | 2 min |
| `dispense` | `{ date, round }` | Dispense that round now. | 2 min |
| `skip_slot` | `{ slot }` | Drop that slot into the bin. | 1 h |
| `snooze_until` | `{ date, round, until }` | Hold the alert until `until`. | 30 min |

### `POST /device/v1/commands/:id/ack`

Body: `{ "result": "ok" }` or `{ "result": "error", "reason": "…" }`. A failed command is audited as
`device.command_failed`. Acknowledging the same command again answers `ok` (the first answer may have been
lost); an unknown command or another device's command is `404 NOT_FOUND`.

## Flows

**Pairing (FR-PAIR-1…4).** The caregiver scans the sticker; the app posts `/api/v1/devices/claim`. A wrong code
counts; the 5th wrong code within an hour locks the device for an hour (`DEVICE_LOCKED`). An unknown id answers
like a wrong code. A right code creates a 60 s pairing and queues `pair_confirm`; the device beeps; the button
press sends `pair_confirmed`; the app, polling `/api/v1/pairing/:id`, sees `confirmed`. The device's config
version goes up, so its next status gets `refetchConfig: true`.

**Refill (FR-REF-1, FR-REF-2, BRD 4.8).** The app starts refill mode (device must be online). The server plans
the slots from today (rounds that already started today stay empty) and queues `refill_goto` for the first one.
The device turns and sends `refill_slot_ready`; only then does "next" work (`REFILL_DEVICE_NOT_READY` before).
Each step queues the next `refill_goto`. Finishing (only at the last slot, once ready) stores the new cycle,
queues `refill_end` and `reload_config`. Cancelling keeps the old cycle and queues `refill_end` then `home` (BRD 4.8).

**Unpairing (FR-PAIR-4).** The app's "ยกเลิกการจับคู่" frees the device, cancels an open refill and queues
`reload_config`, after which the device gets the unpaired config.

## Simulator

```sh
DEVICE_ID=YJ-7Q3K DEVICE_SECRET=… SERVER_URL=http://localhost:3000 pnpm device-sim
```

Boots (new `bootId`), fetches the config, sends status every 60 s, long-polls commands, presses the pairing
button and reaches each refill slot at once. In tests, `DeviceSim` runs over `app.inject` and every step
(button press, `dispense`, going offline) is called by hand.
