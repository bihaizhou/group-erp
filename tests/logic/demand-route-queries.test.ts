// @vitest-environment node
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import {
  demandDetailCovered,
  demandListVisible,
  demandQueryKey,
  invalidateDemandQueries,
} from '../../client/lib/demand-route-queries.js';

for (const [area, domain] of [
  ['procurement', 'purchase'],
  ['requisitions', 'issue'],
] as const) {
  const list = `/functions/${area}/requests`;
  const detail = list + '/r1';

  it(`${area} defers covered list and detail reads while keeping approval and governance dialogs live`, () => {
    expect(demandListVisible(list + '/', list)).toBe(true);
    for (const path of [
      list + '/new',
      list + '/edit/r1',
      detail,
      detail + '/edit',
      detail + '/copy/lines/l1/select',
      detail + '/lines/l1/governance/retry',
    ]) {
      expect(demandListVisible(path, list)).toBe(false);
    }
    for (const child of [
      'copy/',
      'edit',
      'edit/lines/l1/select',
      'copy/lines/l1/select',
      'related/r2',
      'related/r2/versions/v1',
      'versions/v1',
    ]) {
      expect(demandDetailCovered(detail + '/' + child, detail + '/')).toBe(
        true,
      );
    }
    for (const child of [
      '',
      '/',
      '/actions/approve',
      '/lines/l1/governance/retry',
      '/editor',
      '0/edit',
    ]) {
      expect(demandDetailCovered(detail + child, detail)).toBe(false);
    }
    const related = detail + '/related/r2';
    expect(demandDetailCovered(related, related)).toBe(false);
    expect(demandDetailCovered(related + '/versions/v1', related)).toBe(true);
  });

  it(`${area} refetches each request under its own page policy and refreshes hidden views on return`, async () => {
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const path = 'requests/r1';
    const view = demandQueryKey(domain, path, {});
    const edit = demandQueryKey(domain, path, {}, area + '-requests-edit');
    const listEdit = demandQueryKey(
      domain,
      path,
      {},
      area + '-requests-list-edit',
    );
    const copy = demandQueryKey(domain, path, {}, area + '-requests-new');
    const rows = demandQueryKey(domain, 'requests', {
      subjectId: 'a',
      page: 1,
    });
    const other = demandQueryKey(
      domain === 'purchase' ? 'issue' : 'purchase',
      path,
      {},
    );
    const original = { data: { id: 'r1', code: 'A1' } };
    const privateFields = {
      data: { ...original.data, notes: 'visible on edit only' },
    };
    cache.setQueryData(view, original);
    cache.setQueryData(edit, privateFields);
    cache.setQueryData(copy, original);
    cache.setQueryData(rows, { data: [original.data] });
    cache.setQueryData(other, original);
    const lifecycle = [
      ['approval-timeline', domain, 'request-1'],
      ['unified-approvals-pending'],
      ['unified-approvals-initiated'],
    ];
    for (const key of lifecycle) cache.setQueryData(key, { status: 'pending' });
    expect(cache.getQueryData(listEdit)).toBeUndefined();
    expect(cache.getQueryData(view)).toEqual(original);

    const read = vi.fn(async () => ({
      data: { ...original.data, code: 'A2' },
    }));
    const options = { queryKey: view, queryFn: read, staleTime: Infinity };
    const observer = new QueryObserver(cache, { ...options, enabled: false });
    const stop = observer.subscribe(() => undefined);
    try {
      await invalidateDemandQueries(cache, domain);
      expect(read).not.toHaveBeenCalled();
      for (const key of lifecycle)
        expect(cache.getQueryState(key)?.isInvalidated).toBe(true);
      for (const key of [view, edit, copy, rows]) {
        expect(cache.getQueryState(key)?.isInvalidated).toBe(true);
      }
      expect(cache.getQueryState(other)?.isInvalidated).toBe(false);
      expect(cache.getQueryData(rows)).toEqual({ data: [original.data] });
      expect(cache.getQueryData(edit)).toEqual(privateFields);
      observer.setOptions({ ...options, enabled: true });
      await vi.waitFor(() =>
        expect(observer.getCurrentResult().data?.data.code).toBe('A2'),
      );
      expect(cache.getQueryData(view)).toEqual({
        data: { id: 'r1', code: 'A2' },
      });
      await invalidateDemandQueries(cache, domain);
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      cache.clear();
    }
  });
}
