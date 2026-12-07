/**
 * The one way to turn "should never be missing" into a checked invariant.
 * Use instead of the non-null assertion `!`: a broken invariant throws with a message
 * instead of failing later with "cannot read properties of undefined".
 */
export function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Missing required value: ${what}`);
  return value;
}
