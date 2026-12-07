/**
 * Turns "this step is due" into notification rows: one per address, with the rendered message stored so a
 * retry after a restart sends exactly the same thing (BRD 4.3 rule 7).
 */
import type { DateKey, RoundKey, StepKind } from '@yajai/contract';
import { groupRoundSummary, scheduleOn, STEP_CHANNELS, STEP_RECIPIENTS, underCap } from '@yajai/domain';
import type { NewNotification, NotificationRow } from '../db/repositories/notifications';
import type { PatientRow } from '../db/repositories/patients';
import type { Deps } from '../deps';
import {
  caregiverReminder, groupReminder, patientReminder, pushPayload, type RoundContext,
} from '../notify/messages';
import type { LineMessage } from '../notify/notifier';
import { medsOfRound, type PatientContext } from '../services/rounds';
import type { Address, Recipients } from './recipients';

export type Audience = 'private' | 'group';

/** What a message about one round may say to this audience: groups get no phone and, by default, no drug names. */
export function roundContext(
  deps: Deps, patient: PatientRow, ctx: PatientContext, date: DateKey, round: RoundKey, now: Date, audience: Audience,
): RoundContext {
  const meds = medsOfRound(ctx, date, round);
  const summary = groupRoundSummary(meds, round, { hideDrugNames: audience === 'group' ? ctx.settings.hideDrugNames : false });
  return {
    patientId: patient.id, patientName: patient.displayName, phone: audience === 'group' ? null : patient.phone,
    date, round, time: scheduleOn(ctx.schedules, date)[round], pills: summary.pills, drugNames: summary.drugNames,
    appUrl: deps.env.PUBLIC_URL, postbackKey: deps.env.postbackKey, now,
  };
}

/** A message for each channel: LINE messages, or a push payload. */
export interface Rendered {
  line?: LineMessage[];
  push?: unknown;
}

export interface Outgoing {
  date: DateKey;
  round: RoundKey;
  step: string;
  /** reminders count against the per-round cap; close-out, taken, urgent and device notes do not */
  reminder: boolean;
}

/** One row per address that has a message for its channel. */
export function rowsFor(patientId: string, o: Outgoing, addresses: readonly Address[], r: Rendered, now: Date): NewNotification[] {
  const rows: NewNotification[] = [];
  for (const a of addresses) {
    const message = a.channel === 'line' ? r.line : r.push;
    if (message === undefined) continue;
    rows.push({
      patientId, date: o.date, round: o.round, step: o.step, reminder: o.reminder,
      recipientKind: a.kind, channel: a.channel, recipient: a.recipient, person: a.person, message, nextAttemptAt: now,
    });
  }
  return rows;
}

type LadderStep = Exclude<StepKind, 'close'>;

/** The message of a ladder step, rendered for its audience (BRD 4.3 table). */
function renderStep(step: LadderStep, priv: RoundContext, group: RoundContext, minutesLate: number): Rendered {
  switch (step) {
    case 'device': return { push: pushPayload('device', priv) };
    case 'repeat': return { line: patientReminder(priv) };
    case 'group': return { line: groupReminder(group, minutesLate) };
    case 'caregiver': case 'final':
      return { line: caregiverReminder(priv, minutesLate, step === 'final'), push: pushPayload(step, priv) };
  }
}

/** Reminder steps already written to one person in this round: the cap counts steps, not channels (rule 4). */
function stepsPerPerson(written: readonly NotificationRow[]): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const n of written) {
    if (!n.reminder) continue;
    const set = m.get(n.person) ?? new Set<string>();
    set.add(n.step);
    m.set(n.person, set);
  }
  return m;
}

export interface StepInput {
  step: LadderStep;
  minutesLate: number;
  priv: RoundContext;
  group: RoundContext;
}

/** Rows for one ladder step: its recipients, on its channels, minus anyone at their cap. */
export function stepRows(
  patientId: string, s: StepInput, recipients: Recipients, written: readonly NotificationRow[], now: Date,
): NewNotification[] {
  const kinds = STEP_RECIPIENTS[s.step];
  const channels = STEP_CHANNELS[s.step];
  const perPerson = stepsPerPerson(written);
  const addresses = kinds.flatMap((k) => recipients[k])
    .filter((a) => channels.includes(a.channel) && underCap(a.kind, perPerson.get(a.person)?.size ?? 0));
  const o = { date: s.priv.date, round: s.priv.round, step: s.step, reminder: true };
  return rowsFor(patientId, o, addresses, renderStep(s.step, s.priv, s.group, s.minutesLate), now);
}
