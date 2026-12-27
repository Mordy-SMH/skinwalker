/**
 * Move one step towards showing only `active`, or the default pose for `null`.
 * Shares always add up to the same whole, so changing animation halfway through
 * a change never makes the body jump. What is missing from 1 is the default pose.
 */
export function blend<T>(shares: Map<T, number>, active: T | null, step: number): void {
  let others = 0;
  for (const [key, share] of shares) if (key !== active) others += share;
  // The active one's share, or the default pose's.
  const from = active === null ? 1 - others : (shares.get(active) ?? 0);
  const to = Math.min(from + step, 1);
  const shrink = from < 1 ? (1 - to) / (1 - from) : 0;
  for (const [key, share] of shares) if (key !== active) shares.set(key, share * shrink);
  if (active !== null) shares.set(active, to);
}
