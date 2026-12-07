import {
  ALERT_CAPS, type DateKey, type EscalationSettings, type RecipientKind, type RoundKey, type RoundOutcome, type StepKind,
} from '@yajai/contract';

/** Who each ladder step goes to (BRD 4.3 table). `close` sends no reminder. */
export const STEP_RECIPIENTS: Readonly<Record<StepKind, readonly RecipientKind[]>> = {
  device: ['patient'],
  repeat: ['patient'],
  caregiver: ['caregiver'],
  group: ['group'],
  final: ['caregiver'],
  close: [],
};

/**
 * Per-round reminder cap per recipient (BRD 4.3 rule 4): patient 2, caregiver 3, group 1.
 * `alreadySent` counts reminders to this one recipient in this round; close-out messages do not count.
 */
export const underCap = (kind: RecipientKind, alreadySent: number) => alreadySent < ALERT_CAPS[kind];

/** The idempotency key of one send (BRD 4.3 rule 7): unique (patient, date, round, step, recipient). */
export const notificationKey = (patientId: string, date: DateKey, round: RoundKey, step: string, recipient: string) =>
  `${patientId}|${date}|${round}|${step}|${recipient}`;

/**
 * Once a round has an outcome and its group was told, the group gets a close-out message (BRD 4.3 rule 1).
 * It does not count against the cap.
 */
export const needsGroupCloseMessage = (outcome: RoundOutcome | null, groupNotified: boolean) =>
  outcome !== null && groupNotified;

/** Short "taken" message to the group, only when the setting is on (BRD 4.3 rule 5). */
export const shouldNotifyGroupOnTaken = (s: Pick<EscalationSettings, 'notifyGroupOnTaken'>, outcome: RoundOutcome) =>
  s.notifyGroupOnTaken && (outcome === 'on_time' || outcome === 'late' || outcome === 'confirmed');

export interface GroupRoundSummary {
  pills: number;
  /** null when drug names are hidden */
  drugNames: string[] | null;
}

/**
 * What a group message may say about a round (BRD 4.3 rule 6): the pill count, and drug names only when
 * `hideDrugNames` is off. Health notes and medication notes are never part of it, whatever the settings.
 */
export function groupRoundSummary(
  meds: readonly { name: string; perDose: number; rounds: readonly RoundKey[] }[],
  round: RoundKey,
  s: Pick<EscalationSettings, 'hideDrugNames'>,
): GroupRoundSummary {
  const inRound = meds.filter((m) => m.rounds.includes(round));
  return {
    pills: inRound.reduce((n, m) => n + m.perDose, 0),
    drugNames: s.hideDrugNames ? null : inRound.map((m) => m.name),
  };
}

/** Channels each ladder step uses (BRD 4.3 table "ช่องทาง"); the device's own sound is not a message. */
export const STEP_CHANNELS: Readonly<Record<Exclude<StepKind, 'close'>, readonly ('line' | 'push')[]>> = {
  device: ['push'],
  repeat: ['line'],
  caregiver: ['line', 'push'],
  group: ['line'],
  final: ['line', 'push'],
};

/**
 * Steps to write now: for each recipient kind only the newest due step, and only if it was not written yet.
 * An older step that never went out (server down) is dropped, so a restart late in a round sends one message
 * per recipient, not the whole ladder (BRD Q23). `written` holds step kinds already written for this round.
 */
export function stepsToSend<S extends { kind: StepKind }>(due: readonly S[], written: ReadonlySet<string>): S[] {
  const newest = new Map<RecipientKind, S>();
  for (const st of due) for (const kind of STEP_RECIPIENTS[st.kind]) newest.set(kind, st);
  return [...new Set(newest.values())].filter((st) => !written.has(st.kind));
}

/** A "taken" note goes to the group only soon after the outcome, so turning the setting on never floods (BRD Q24). */
export const TAKEN_NOTE_WINDOW_MINUTES = 30;

export const takenNoteDue = (outcomeAt: Date, now: Date) =>
  now >= outcomeAt && now.getTime() - outcomeAt.getTime() <= TAKEN_NOTE_WINDOW_MINUTES * 60_000;
