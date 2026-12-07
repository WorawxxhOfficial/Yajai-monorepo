/**
 * Wakes a device's waiting long-poll when a command is queued for it (BRD 10). In-process only: the
 * long-poll also re-reads the database every few seconds, so this is a speed-up, never the only path.
 */
export class DeviceWake {
  private readonly waiters = new Map<string, Set<() => void>>();

  notify(deviceId: string): void {
    const set = this.waiters.get(deviceId);
    if (!set) return;
    this.waiters.delete(deviceId);
    for (const wake of set) wake();
  }

  /** Resolves on `notify`, after `ms`, or when `signal` aborts (the device hung up). */
  wait(deviceId: string, ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const set = this.waiters.get(deviceId) ?? new Set<() => void>();
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        set.delete(done);
        if (set.size === 0 && this.waiters.get(deviceId) === set) this.waiters.delete(deviceId);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done, { once: true });
      set.add(done);
      this.waiters.set(deviceId, set);
    });
  }

  /** Waiting long-polls, for tests and the status page. */
  get waiting(): number {
    let n = 0;
    for (const s of this.waiters.values()) n += s.size;
    return n;
  }
}
