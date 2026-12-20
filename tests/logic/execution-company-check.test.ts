import type { DatabaseManager } from '@nocobase/db';
import { beforeEach, expect, it, vi } from 'vitest';
import { currentCompanyForUser } from '../../server/providers/company-identity.js';
import {
  executionCompanyForCheck,
  withExecutionCompanyCheck,
} from '../../server/providers/execution-company-check.js';

vi.mock('../../server/providers/company-identity.js', () => ({
  currentCompanyForUser: vi.fn(),
}));

const lookup = vi.mocked(currentCompanyForUser);
const db = {} as DatabaseManager;
const user = { type: 'user', id: 'alice' };
const read = () => executionCompanyForCheck(db, 'Asia/Shanghai', user);

beforeEach(() => {
  lookup.mockReset();
  lookup.mockImplementation(async (_db, _tz, actor) => actor.id);
});

it('shares one identity read for concurrent and sequential collection checks in a single decision', async () => {
  await withExecutionCompanyCheck(async () => {
    expect(await Promise.all(Array.from({ length: 75 }, read))).toEqual(
      Array(75).fill('alice'),
    );
    expect(await read()).toBe('alice');
  });
  expect(lookup).toHaveBeenCalledTimes(1);
  lookup.mockResolvedValue(null);
  expect(await withExecutionCompanyCheck(read)).toBeNull();
  expect(await read()).toBeNull();
  expect(await read()).toBeNull();
  expect(lookup).toHaveBeenCalledTimes(4);
});

it('separates parallel decisions, users, databases, time zones and non-user principals', async () => {
  const otherDb = {} as DatabaseManager;
  await Promise.all([
    withExecutionCompanyCheck(async () => {
      expect(await read()).toBe('alice');
      const other = { type: 'user', id: 'bob' };
      expect(await executionCompanyForCheck(db, 'Asia/Shanghai', other)).toBe(
        'bob',
      );
      await executionCompanyForCheck(otherDb, 'Asia/Shanghai', other);
      await executionCompanyForCheck(otherDb, 'UTC', other);
      await executionCompanyForCheck(otherDb, 'UTC', {
        ...other,
        type: 'team',
      });
    }),
    withExecutionCompanyCheck(async () => {
      expect(await read()).toBe('alice');
      expect(await read()).toBe('alice');
    }),
  ]);
  expect(lookup).toHaveBeenCalledTimes(6);
});

it('propagates a failed identity lookup and retries on the next decision', async () => {
  lookup.mockRejectedValueOnce(new Error('unavailable'));
  await expect(withExecutionCompanyCheck(read)).rejects.toThrow('unavailable');
  expect(await withExecutionCompanyCheck(read)).toBe('alice');
  expect(lookup).toHaveBeenCalledTimes(2);
});
