// What Client access says about when a grant ends. A manual token has a fixed
// end. An OAuth grant with offline access is listed until 90 days after its
// last refresh (studio#245), so that refresh is its end less 90 days; one
// without offline access ends with its one-hour access token. The listing
// carries no offline flag, so the two are told apart by how far the end lies
// from the grant's creation. A grant from before studio#245 can end sooner than
// 90 days after it was created and still be renewed, so it reads as offline.
const IDLE_SECONDS = 90 * 86400, ACCESS_SECONDS = 3600, SLACK_SECONDS = 60;

export type GrantTime = { label: 'expires' | 'ends' | 'last renewed' | 'ends if unused'; at: number };

export function grantTimes(row: { manual: boolean; createdAt: number; expiresAt?: number | null }): GrantTime[] {
  if (!row.expiresAt) return [];
  if (row.manual) return [{ label: 'expires', at: row.expiresAt }];
  if (row.expiresAt - row.createdAt <= ACCESS_SECONDS + SLACK_SECONDS) return [{ label: 'ends', at: row.expiresAt }];
  const renewed = row.expiresAt - IDLE_SECONDS;
  return [...renewed > row.createdAt + SLACK_SECONDS ? [{ label: 'last renewed' as const, at: renewed }] : [], { label: 'ends if unused', at: row.expiresAt }];
}
