import { describe, expect, it } from 'vitest';
import { grantTimes } from '../src/ui/grant-times.ts';

const day = 86400, created = 1_800_000_000;
describe('Client access grant times', () => {
  it('gives a manual token its fixed end', () => {
    expect(grantTimes({ manual: true, createdAt: created, expiresAt: created + 30 * day })).toEqual([{ label: 'expires', at: created + 30 * day }]);
  });
  it('says a grant without offline access simply ends with its access token', () => {
    expect(grantTimes({ manual: false, createdAt: created, expiresAt: created + 3601 })).toEqual([{ label: 'ends', at: created + 3601 }]);
  });
  it('shows an offline grant that was never renewed as ending if unused', () => {
    expect(grantTimes({ manual: false, createdAt: created, expiresAt: created + 90 * day + 1 })).toEqual([{ label: 'ends if unused', at: created + 90 * day + 1 }]);
  });
  it('derives the last renewal of an offline grant from its end', () => {
    expect(grantTimes({ manual: false, createdAt: created, expiresAt: created + 130 * day })).toEqual([{ label: 'last renewed', at: created + 40 * day }, { label: 'ends if unused', at: created + 130 * day }]);
  });
  it('reads a pre-upgrade grant listed by its refresh token as offline', () => {
    expect(grantTimes({ manual: false, createdAt: created, expiresAt: created + 50 * day })).toEqual([{ label: 'ends if unused', at: created + 50 * day }]);
  });
  it('says nothing without an end', () => {
    expect(grantTimes({ manual: false, createdAt: created })).toEqual([]);
  });
});
