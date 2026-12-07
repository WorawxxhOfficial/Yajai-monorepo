/**
 * Work that runs after a response was sent (the LINE webhook answers within 1 second, FR-LINE-4). Failures are
 * logged, never lost silently; `drain()` waits for everything in flight (shutdown, tests).
 */
export interface BackgroundLog { error: (o: object, msg: string) => void }

export class Background {
  private readonly inFlight = new Set<Promise<void>>();

  run(log: BackgroundLog, what: string, task: () => Promise<void>): void {
    const p = task()
      .catch((err: unknown) => log.error({ err }, `${what} failed`))
      .finally(() => { this.inFlight.delete(p); });
    this.inFlight.add(p);
  }

  async drain(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight]);
  }
}
