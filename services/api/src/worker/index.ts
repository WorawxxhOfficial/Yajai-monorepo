/**
 * The background worker (BRD 7.1): every 15 seconds it plans each patient's messages, then sends what is due.
 * It runs inside the API process; the per-patient advisory lock and the row leases make a second process safe.
 */
import type { FastifyBaseLogger } from 'fastify';
import { patientPage } from '../db/repositories/patients';
import { SEND_BATCH } from '../db/repositories/notifications';
import type { Deps } from '../deps';
import { planPatient } from './escalation';
import { sendDue, type SendReport } from './sender';

export const TICK_MS = 15_000;
const PATIENT_PAGE = 100;
/** Send batches per tick; what is left waits for the next tick. */
const SEND_BATCHES_MAX = 10;

export interface TickReport extends SendReport { planned: number; skipped: number; errors: number }

export class Worker {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(private readonly deps: Deps, private readonly log: FastifyBaseLogger) {}

  start(intervalMs = TICK_MS): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.tick()
        .catch((err: unknown) => this.log.error({ err }, 'worker tick failed'))
        .finally(() => { this.running = null; });
    }, intervalMs);
  }

  /** Stop ticking and wait for the tick in progress. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** One pass: plan every patient (each in its own transaction, so one failure does not stop the rest), then send. */
  async tick(): Promise<TickReport> {
    const report: TickReport = { planned: 0, skipped: 0, errors: 0, sent: 0, failed: 0, retrying: 0 };
    let after: string | null = null;
    for (;;) {
      const page = await patientPage(this.deps.database.db, after, PATIENT_PAGE);
      for (const patient of page) {
        try {
          const now = this.deps.clock.now();
          const n = await this.deps.database.db.transaction((tx) => planPatient(this.deps, tx, patient, now));
          if (n === null) report.skipped++;
          else report.planned += n;
        } catch (err) {
          report.errors++;
          this.log.error({ err, patient: patient.id }, 'planning a patient failed');
        }
      }
      const last = page[page.length - 1];
      if (!last || page.length < PATIENT_PAGE) break;
      after = last.id;
    }
    for (let i = 0; i < SEND_BATCHES_MAX; i++) {
      const r = await sendDue(this.deps, this.log);
      report.sent += r.sent; report.failed += r.failed; report.retrying += r.retrying;
      if (r.sent + r.failed + r.retrying < SEND_BATCH) break;
    }
    return report;
  }
}
