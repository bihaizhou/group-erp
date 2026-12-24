import { expect, it, vi } from 'vitest';
import type { DatabaseManager } from '@nocobase/db';
import { scopedReferences } from '../../server/providers/scoped-references.js';
import { pageFieldPoliciesFor } from '../../server/providers/page-field-visibility.js';

it('indexes scoped results by key, without inferring missing rows or relying on order', async () => {
  const findMany = vi.fn().mockResolvedValue([
    { id: 'b', name: 'B' },
    { id: 'a', name: 'A' },
  ]);
  const findOne = vi.fn();
  const result = await scopedReferences({ findMany, findOne }, [
    'a',
    'b',
    'b',
    'c',
    undefined,
  ]);
  expect(findMany).toHaveBeenCalledOnce();
  expect(findOne).not.toHaveBeenCalled();
  expect(result.get('b')?.name).toBe('B');
  expect(result.has('c')).toBe(false);
  await scopedReferences({ findMany, findOne }, []);
  expect(findMany).toHaveBeenCalledOnce();
});

it('bounds the number of keys per read and deduplicates across the entire page', async () => {
  const findMany = vi.fn().mockResolvedValue([]);
  const keys = Array.from({ length: 401 }, (_, i) => String(i));
  await scopedReferences({ findMany, findOne: vi.fn() }, [...keys, ...keys]);
  expect(findMany.mock.calls.map(([options]) => options.limit)).toEqual([
    201, 201, 2,
  ]);
});

it('preserves restricted account projections when the join key is not visible', async () => {
  const findMany = vi.fn().mockResolvedValue([{ name: 'Visible' }]);
  const findOne = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ name: 'Visible' });
  const people = await scopedReferences(
    { findMany, findOne },
    ['hidden', 'visible', 'visible'],
    'accountId',
  );
  expect(findOne.mock.calls).toEqual([
    [{ filter: { accountId: 'hidden' } }],
    [{ filter: { accountId: 'visible' } }],
  ]);
  expect(people.has('hidden')).toBe(false);
  expect(people.get('visible')).toEqual({ name: 'Visible' });
});

function policies(roles: string[], pages: ReturnType<typeof vi.fn>) {
  const assignments = vi
    .fn()
    .mockResolvedValue(roles.map((permissionSetKey) => ({ permissionSetKey })));
  const db = {
    repository: (name: string) => {
      if (name === 'authorizationPermissionSetAssignments')
        return { findMany: assignments };
      if (name === 'appPageFieldVisibilities') return { findMany: pages };
      if (name === 'appFieldPolicies')
        return { findMany: vi.fn().mockResolvedValue([]) };
      throw new Error(name);
    },
  } as unknown as DatabaseManager;
  return { db, assignments };
}
const user = { type: 'user', id: 'reviewer' };
const price = {
  permissionSetKey: 'a',
  pageKey: 'sales-orders-edit',
  resource: 'line',
  field: 'price',
  visible: true,
  writable: true,
};

it('uses one assignment read, merges aliases restrictively and inherits per set before union', async () => {
  const pages = vi
    .fn()
    .mockResolvedValue([
      price,
      {
        ...price,
        pageKey: 'sales-orders-detail-edit',
        visible: false,
        writable: false,
      },
      { ...price, pageKey: 'sales-orders-new', field: 'ignore' },
      {
        ...price,
        pageKey: 'sales-orders-copy',
        permissionSetKey: 'b',
        writable: false,
      },
    ]);
  const { db, assignments } = policies(['a', 'b'], pages);
  expect(
    await pageFieldPoliciesFor(db, user, 'sales-orders-list-edit'),
  ).toEqual([{ resource: 'line', field: 'price', access: 'visible' }]);
  expect(pages).toHaveBeenCalledOnce();
  expect(assignments).toHaveBeenCalledOnce();
  assignments.mockResolvedValueOnce([{ permissionSetKey: 'a' }]);
  expect(await pageFieldPoliciesFor(db, user, 'sales-orders-edit')).toEqual([
    { resource: 'line', field: 'price', access: 'hidden' },
  ]);
  expect(pages).toHaveBeenCalledTimes(2);
});

it('never treats a truncated batch as complete and preserves the next set’s restrictions', async () => {
  const pages = vi
    .fn()
    .mockResolvedValueOnce(Array(501).fill(price))
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      {
        ...price,
        permissionSetKey: 'b',
        pageKey: 'sales-orders',
        visible: false,
        writable: false,
      },
    ]);
  const { db } = policies(['a', 'b'], pages);
  expect(await pageFieldPoliciesFor(db, user, 'sales-orders')).toEqual([
    { resource: 'line', field: 'price', access: 'hidden' },
  ]);
  expect(pages).toHaveBeenCalledTimes(3);
});
