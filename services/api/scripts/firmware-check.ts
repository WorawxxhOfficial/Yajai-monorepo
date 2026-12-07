/**
 * Protocol check of the firmware's pure logic (BRD 11, phase 7): builds firmware/yajai-online/yajai_core.cpp
 * for this computer with a C++17 compiler (CXX, default g++), feeds it cases and compares every answer with
 * packages/domain, and every JSON body it would send with the contract schemas the server validates with.
 * Also runs the NVS store test and builds the other modules against the stand-ins in test/host. The network
 * module and the real board build only with arduino-cli (CI job `firmware`).
 *
 *   pnpm firmware-check
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ESCALATION, DEFAULT_SCHEDULE, DeviceEventSchema, DeviceEventsBodySchema, DeviceStatusBodySchema, ROUND_KEYS,
  type DeviceEventType,
} from '@yajai/contract';
import {
  addDays, addMinutes, dateKey, fmtTime, isNight, minutesBetween, roundCloseAt, roundStart, slotOfRound, viewRound,
} from '@yajai/domain';

const FIRMWARE = fileURLToPath(new URL('../../../firmware/yajai-online/', import.meta.url));
const failures: string[] = [];
const expectEqual = (what: string, got: string, want: string) => {
  if (got !== want) failures.push(`${what}: firmware says ${JSON.stringify(got)}, domain says ${JSON.stringify(want)}`);
};

const HOST_FLAGS = ['-std=gnu++17', '-Wall', '-Wextra', '-Werror', `-I${join(FIRMWARE, 'test/host')}`, `-I${FIRMWARE}`];

/** NVS event ring and slot progress on an in-memory NVS, then a build of the modules that touch pins. */
function hostModules(): void {
  const cxx = process.env.CXX ?? 'g++';
  const bin = join(mkdtempSync(join(tmpdir(), 'yajai-fw-')), 'store_test');
  execFileSync(cxx, [...HOST_FLAGS, '-o', bin, ...['test/store_test.cpp', 'store.cpp', 'yajai_core.cpp'].map((f) => join(FIRMWARE, f))], { stdio: 'inherit' });
  const out = execFileSync(bin, { encoding: 'utf8' }).trim();
  if (out !== 'ok') failures.push(`store test: ${out}`);
  for (const f of ['shared.cpp', 'hardware.cpp', 'dispenser.cpp']) {
    execFileSync(cxx, [...HOST_FLAGS, '-fsyntax-only', join(FIRMWARE, f)], { stdio: 'inherit' });
  }
}

function buildCore(): string {
  const bin = join(mkdtempSync(join(tmpdir(), 'yajai-fw-')), 'core_test');
  const cxx = process.env.CXX ?? 'g++';
  execFileSync(cxx, ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-o', bin, join(FIRMWARE, 'test/core_test.cpp'), join(FIRMWARE, 'yajai_core.cpp')], { stdio: 'inherit' });
  return bin;
}

interface Case { line: string; check: (answer: string) => void }

function slotCases(): Case[] {
  const out: Case[] = [];
  const start = '2026-12-28';
  for (let d = -2; d < 10; d++) {
    const date = addDays(start, d);
    for (const r of ROUND_KEYS) {
      const want = String(slotOfRound(start, date, r) ?? 0);
      out.push({ line: `slot ${start} ${date} ${r}`, check: (a) => expectEqual(`slot ${start} ${date} ${r}`, a, want) });
    }
  }
  for (let p = 0; p <= 29; p++) {
    out.push({ line: `steps ${p}`, check: (a) => expectEqual(`steps ${p}`, a, String(Math.round((p * 2048) / 29))) });
  }
  return out;
}

/** Reference walk (BRD 4.8 plate): slots with pills, not done, that reach the hole between `from` and `to`. */
function passedWant(from: number, to: number, pills: number[], mask: number): string {
  const out: number[] = [];
  if (from !== to) {
    for (let p = (from + 1) % 29; p !== to; p = (p + 1) % 29) {
      if (p !== 0 && (pills[p - 1] ?? 0) > 0 && ((mask >>> (p - 1)) & 1) === 0) out.push(p);
    }
  }
  return out.length === 0 ? '-' : out.join(',');
}

function plateCases(): Case[] {
  const out: Case[] = [{ line: 'turn', check: (a) => expectEqual('steps in a full turn', a, '2048') }];
  let seed = 7;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let i = 0; i < 60; i++) {
    const from = rand(29);
    const to = i < 5 ? from : rand(29);
    const pills = Array.from({ length: 28 }, () => (rand(3) === 0 ? 0 : rand(9)));
    const mask = rand(2 ** 28);
    const line = `passed ${from} ${to} ${pills.join('')} ${mask}`;
    const want = passedWant(from, to, pills, mask);
    out.push({ line, check: (a) => expectEqual(line, a, want) });
  }
  return out;
}

function timeCases(): Case[] {
  const out: Case[] = [];
  for (let i = 0; i < 48; i++) {
    const instant = new Date(Date.UTC(2026, 11, 31, 10, 0) + i * 37 * 60_000 + 13_000);
    const [h = 0, m = 0] = fmtTime(instant).split(':').map(Number);
    const sec = Math.floor(instant.getTime() / 1000);
    out.push({ line: `bkk ${sec}`, check: (a) => expectEqual(`bkk ${sec}`, a, `${dateKey(instant)} ${h * 60 + m}`) });
    const night = { start: DEFAULT_ESCALATION.nightStart, end: DEFAULT_ESCALATION.nightEnd };
    out.push({
      line: `night ${fmtTime(instant)} ${night.start} ${night.end}`,
      check: (a) => expectEqual(`night ${fmtTime(instant)}`, a, isNight(instant, night.start, night.end) ? '1' : '0'),
    });
  }
  for (const iso of ['2026-12-07T05:00:00.000Z', '2026-12-07T12:30:15+07:00', '2027-02-28T23:59:59Z']) {
    out.push({ line: `instant ${iso}`, check: (a) => expectEqual(`instant ${iso}`, a, String(Math.floor(Date.parse(iso) / 1000))) });
  }
  out.push({ line: 'instant 2026-12-07 05:00', check: (a) => expectEqual('instant malformed', a, 'bad') });
  for (const r of ROUND_KEYS) {
    const date = '2027-01-01';
    const start = roundStart(date, DEFAULT_SCHEDULE, r);
    out.push({ line: `epoch ${date} ${DEFAULT_SCHEDULE[r]}`, check: (a) => expectEqual(`epoch ${r}`, a, String(start.getTime() / 1000)) });
  }
  return out;
}

/** The device must agree with the server on when a round is open (BRD 4.2), given the config's closeAfter. */
function phaseCases(): Case[] {
  const out: Case[] = [];
  const date = '2026-12-07';
  for (const r of ROUND_KEYS) {
    const start = roundStart(date, DEFAULT_SCHEDULE, r);
    const close = minutesBetween(start, roundCloseAt(date, DEFAULT_SCHEDULE, r, DEFAULT_ESCALATION));
    for (const offset of [-30, -1, 0, 1, close - 1, close, close + 5]) {
      const now = addMinutes(start, offset);
      const state = viewRound(now, date, DEFAULT_SCHEDULE, r, DEFAULT_ESCALATION).state;
      const want = state === 'upcoming' ? 'upcoming' : state === 'alerting' ? 'open' : 'closed';
      out.push({
        line: `phase ${start.getTime() / 1000} ${close} ${now.getTime() / 1000}`,
        check: (a) => expectEqual(`phase ${r} ${offset}`, a, want),
      });
    }
  }
  return out;
}

function soundCases(): Case[] {
  const s = 1_800_000_000;
  const { repeatPatient: rep, finalCaregiver: sil } = DEFAULT_ESCALATION;
  const rows: [number, number, number, string][] = [
    [-60, 0, 0, '0'], [0, 0, 0, '1'], [59, 0, 0, '1'], [60, 0, 0, '0'], [rep * 60, 0, 0, '1'], [rep * 60, 1, 0, '0'],
    [0, 0, s + 600, '0'], [sil * 60, 0, 0, '0'],
  ];
  return rows.map(([off, night, snooze, want]) => ({
    line: `sound ${s} ${s + off} ${rep} ${sil} ${night} ${snooze}`,
    check: (a) => expectEqual(`sound +${off}s night=${night} snooze=${snooze}`, a, want),
  }));
}

function jsonCases(collect: unknown[]): Case[] {
  const types: DeviceEventType[] = [
    'round_alert', 'dispensed', 'tray_picked', 'tray_timeout', 'snoozed', 'skipped_to_bin', 'refill_slot_ready', 'pair_confirmed', 'homed', 'error',
  ];
  const text = (t: DeviceEventType) => (t === 'pair_confirmed' ? '3f2b8c1e-7a4d-4e2b-9c1a-5d6e7f8a9b0c' : t === 'error' ? 'stuck_plate' : '-');
  const events = types.map((t, i): Case => ({
    line: `event ${t} 9f3a1c2b7d4e ${i} 1796660995 2026-12-07 evening ${i + 1} ${i % 2} 10 ${text(t)}`,
    check: (a) => {
      const parsed = DeviceEventSchema.safeParse(JSON.parse(a));
      if (!parsed.success) failures.push(`event ${t}: ${parsed.error.message} in ${a}`);
      else collect.push(parsed.data);
    },
  }));
  const status: Case = {
    line: 'status yajai-online-1.0.0 0 0 -71 3600 7',
    check: (a) => {
      const parsed = DeviceStatusBodySchema.safeParse(JSON.parse(a));
      if (!parsed.success) failures.push(`status: ${parsed.error.message} in ${a}`);
    },
  };
  return [...events, status];
}

function main(): void {
  hostModules();
  const bin = buildCore();
  const events: unknown[] = [];
  const cases = [...slotCases(), ...plateCases(), ...timeCases(), ...phaseCases(), ...soundCases(), ...jsonCases(events)];
  const answers = execFileSync(bin, { input: cases.map((c) => c.line).join('\n') + '\n', encoding: 'utf8' }).trimEnd().split('\n');
  if (answers.length !== cases.length) failures.push(`expected ${cases.length} answers, got ${answers.length}`);
  cases.forEach((c, i) => c.check(answers[i] ?? ''));
  if (!DeviceEventsBodySchema.safeParse({ events }).success) failures.push('the events do not form a valid batch');
  if (failures.length > 0) {
    process.stderr.write(`firmware check FAILED (${failures.length}):\n${failures.map((f) => `  ${f}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`firmware check passed: store test ok, modules build, ${cases.length} cases agree with packages/domain and the device schemas\n`);
}

main();
