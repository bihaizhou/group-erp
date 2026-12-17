import { expect, it, vi } from 'vitest';
import { supplierCompanyAllowed } from '../../client/pages/procurement/dashboard-access.js';

it('enables supplier totals for the exact selected subject on a later authorized page', async () => {
  const load = vi.fn(async (page: number, pageSize: number) => ({
    data:
      page === 1
        ? Array.from({ length: pageSize }, (_, i) => ({ id: 'other-' + i }))
        : [{ id: 'selected' }],
    meta: { pageSize, total: pageSize + 1 },
  }));
  expect(await supplierCompanyAllowed('selected', load)).toBe(true);
  expect(load.mock.calls).toEqual([
    [1, 100],
    [2, 100],
  ]);
});

it('leaves the supplier card hidden without a matching subject or a selection', async () => {
  const load = vi.fn(async () => ({
    data: [{ id: 'group', name: 'selected' }],
    meta: { pageSize: 100, total: 1 },
  }));
  expect(await supplierCompanyAllowed('', load)).toBe(false);
  expect(load).not.toHaveBeenCalled();
  expect(await supplierCompanyAllowed('selected', load)).toBe(false);
  expect(load).toHaveBeenCalledOnce();
});

it('stops reading on a match and propagates a failed permission lookup', async () => {
  const load = vi.fn(async () => ({
    data: [{ id: 'selected' }],
    meta: { pageSize: 1, total: 2 },
  }));
  expect(await supplierCompanyAllowed('selected', load)).toBe(true);
  expect(load).toHaveBeenCalledOnce();
  await expect(
    supplierCompanyAllowed('other', async () => {
      throw new Error('Scope unavailable');
    }),
  ).rejects.toThrow('Scope unavailable');
});
