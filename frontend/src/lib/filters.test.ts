import { describe, expect, it } from 'vitest';
import type { Account } from '@/types/models';
import { filterAccounts, searchAccounts, sortAccounts } from './filters';

const accounts: Account[] = ['zeta', 'alpha', 'Alpha', 'bravo', 'echo'].map((username, i) => ({
  id: String(i),
  username,
  nickname: i === 0 ? '  Charlie  ' : '',
  userId: String(300 + i),
  cookie: '',
  cookieExpired: i === 1,
  createdAt: '2024-01-01T00:00:00Z',
  lastUsed: [null, '2023-10-09T15:30:00Z', 'invalid', '2024-01-01T00:00:00Z', '2023-10-09T17:30:00+02:00'][i],
  donutProfileId: null,
  donutProfilePendingDelete: false,
}));

describe('local roster ordering', () => {
  it('sorts by trimmed display name and preserves the filter order for ties', () => {
    const filtered = filterAccounts(accounts, 'valid-first');
    const sorted = sortAccounts(filtered, 'name');
    expect(sorted.map((a) => a.id)).toEqual(['2', '1', '3', '0', '4']);
    expect(searchAccounts(sorted, ' ALphA ')).toEqual([accounts[2], accounts[1]]);
    expect(searchAccounts(sorted, 'charlie')).toEqual([accounts[0]]);
    expect(searchAccounts(sorted, 'zeta')).toEqual([accounts[0]]);
    expect(searchAccounts(sorted, '304')).toEqual([accounts[4]]);
    expect(filtered.map((a) => a.id)).toEqual(['0', '2', '3', '4', '1']);
  });

  it('orders absolute times newest first, then missing or invalid dates, without mutating input', () => {
    expect(sortAccounts(accounts, 'lastUsed').map((a) => a.id)).toEqual(['3', '1', '4', '0', '2']);
    expect(accounts.map((a) => a.id)).toEqual(['0', '1', '2', '3', '4']);
    expect(sortAccounts(accounts, 'manual')).not.toBe(accounts);
  });
});
