/** The only place the server reads the wall clock. Tests pass a fixed or stepping clock instead. */
export interface Clock {
  now: () => Date;
}

export const systemClock: Clock = { now: () => new Date() };
