import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import WarehouseOverviewPage from '../../client/pages/execution/warehouse-overview.js';

const state = vi.hoisted(() => ({
  read: true,
  create: false,
  subjectId: 'warehouse-a',
  count: vi.fn(() => ({})),
}));

vi.mock('@nocobase/i18n/client', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useCan: ({ action }: { action: string }) => ({
    can: action === 'read' ? state.read : state.create,
  }),
}));
vi.mock('react-router', () => ({
  useSearchParams: () => [new URLSearchParams({ subjectId: state.subjectId })],
}));
vi.mock('#components/page-container', () => ({ PageContainer: () => null }));
vi.mock('#components/module-dashboard/index', () => ({
  useDashboardCount: state.count,
  useDashboardRefresh: () => ({}),
  useDashboardList: () => ({}),
  DashboardMetricGrid: () => null,
  DashboardMetric: () => null,
  DashboardRefresh: () => null,
  DashboardTodoCard: () => null,
  DashboardTableCard: () => null,
  DashboardViewAll: () => null,
}));
vi.mock('#components/page-header', () => ({ PageHeader: () => null }));
vi.mock('#components/module-charts', () => ({
  WarehouseOverviewCharts: () => null,
}));

it('fetches both warehouse draft counts only for a selected company and a document reader with create access', () => {
  for (const [read, create, subjectId] of [
    [true, false, 'warehouse-a'],
    [true, true, 'warehouse-a'],
    [false, true, 'warehouse-a'],
    [true, true, ''],
  ] as const) {
    Object.assign(state, { read, create, subjectId });
    state.count.mockClear();
    renderToStaticMarkup(createElement(WarehouseOverviewPage));
    for (const direction of ['inbound', 'outbound']) {
      expect(state.count).toHaveBeenCalledWith(
        'warehouse',
        direction + 'Documents',
        'warehouse/documents',
        { subjectId, direction, projection: 'links' },
        Boolean(subjectId) && read,
      );
      expect(state.count).toHaveBeenCalledWith(
        'warehouse',
        direction === 'inbound' ? 'draftInbounds' : 'draftOutbounds',
        'warehouse/documents',
        { subjectId, direction, projection: 'links', status: 'draft' },
        Boolean(subjectId) && read && create,
      );
    }
  }
});
