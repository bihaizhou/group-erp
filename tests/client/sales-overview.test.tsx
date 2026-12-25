import '@testing-library/jest-dom/vitest';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CompanyScopeContext } from '../../client/company/use-company-scope.js';
import { businessMonth } from '../../client/hooks/business-date.js';
import en from '../../client/locales/en-US.js';
import meta from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';
import SalesOverviewPage from '../../client/pages/execution/sales-overview.js';

vi.mock('#components/echart-box', () => ({ EChartBox: () => null }));

const labels = en.dashboard.sales.summary;
async function mount(masked = false) {
  const paths: string[] = [];
  const month = businessMonth();
  const previous = new Date(month + '-01T00:00:00Z');
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  await renderSettingsClient(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <CompanyScopeContext.Provider value={{ id: 'A', name: 'Plant A' }}>
        <SalesOverviewPage />
      </CompanyScopeContext.Provider>
    </QueryClientProvider>,
    {
      route: '/functions/sales/overview?subjectId=A',
      namespace: meta.name,
      namespaces: { [meta.name]: en },
      services: (app) => {
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        );
      },
      fetch: answerApi(({ path, query = {} }) => {
        paths.push(path);
        if (path === 'authorization/permissions')
          return { data: { unrestricted: true, permissions: [] } };
        if (path === 'page-field-visibility/effective')
          return {
            data: {
              configured: masked,
              visible: [],
              writable: [],
              fields: masked
                ? [
                    {
                      resource: 'sales.receivable',
                      field: 'status',
                      visible: false,
                      writable: false,
                    },
                  ]
                : [],
            },
          };
        if (path === 'sales/orders')
          return {
            data: [],
            meta: { total: query.status === 'pending' ? 4 : 15 },
          };
        if (path === 'sales/customerAvailability')
          return { data: [], meta: { total: 39 } };
        if (path === 'sales/receivables')
          return { data: [], meta: { total: query.status === 'open' ? 7 : 2 } };
        if (path === 'sales/market')
          return {
            data: {
              visible: true,
              connected: true,
              warehouses: [],
              lots: [],
              units: [],
            },
          };
        if (path === 'sales/market/inventory') return { data: [] };
        if (path === 'sales/futures')
          return { data: { mappings: [], symbols: [] } };
        if (path === 'sales/analytics')
          return {
            data: {
              priceMasked: masked,
              scope: 'company',
              subjectId: 'A',
              projectCards: [],
              summary: {
                unitName: 't',
                totalQty: 24,
                orderCount: 11,
                totalAmount: 13245.67,
                avgUnitPrice: null,
              },
              companyComparison: [
                {
                  subjectId: 'A',
                  companyName: 'Plant A',
                  quantity: 24,
                  shareOfGroupQtyPct: 100,
                  orderCount: 11,
                  amount: 13245.67,
                  avgUnitPrice: null,
                },
              ],
              monthlyTrend: [
                {
                  month: previous.toISOString().slice(0, 7),
                  amount: 900,
                  orderCount: 3,
                },
                { month, amount: 12345.67, orderCount: 8 },
              ],
            },
          };
        return { data: {} };
      }),
    },
  );
  return paths;
}
it('separates current company order months from open work, keeping order and receivable links scoped', async () => {
  await mount();
  const stats = within(await screen.findByRole('group', { name: /Plant A/ }));
  expect(await stats.findByText('12,345.67')).toBeVisible();
  expect(stats.getByText(labels.orders).parentElement).toHaveTextContent('8');
  expect(stats.getByText(labels.amount).parentElement).toHaveTextContent('900');
  expect(
    stats.getByText(en.dashboard.sales.metrics.pendingOrders).closest('a'),
  ).toHaveAttribute(
    'href',
    '/functions/sales/orders?status=pending&subjectId=A',
  );
  expect(
    stats.getByText(en.dashboard.sales.metrics.customers).parentElement,
  ).toHaveTextContent('39');
  const open = await stats.findByText('9');
  expect(open.closest('a')).toHaveAttribute(
    'href',
    '/functions/sales/receivables?subjectId=A',
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: labels.view_orders }));
  expect(
    await screen.findByText(en.dashboard.sales.recentOrders),
  ).toBeVisible();
  expect(screen.getByText(labels.amount)).toBeVisible();
  await user.click(screen.getByRole('tab', { name: labels.view_prices }));
  expect(await screen.findByText(labels.noPrices)).toBeVisible();
});
it('keeps totals for mixed products and makes a single project comparison optional', async () => {
  await mount();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('tab', { name: labels.view_analytics }),
  );
  const panel = en.enterprise.salesAnalytics;
  expect(await screen.findByText(panel.kpiAmount)).toBeVisible();
  expect(screen.queryByText(panel.kpiAvgPrice)).toBeNull();
  expect(screen.queryByText(panel.kpiPriceBand)).toBeNull();
  const toggle = screen.getByRole('button', { name: panel.horizontalTitle });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await user.click(toggle);
  expect(await screen.findByText(panel.horizontalDesc)).toBeVisible();
});
it('does not expose amounts or request counts for hidden receivable status', async () => {
  const paths = await mount(true);
  await screen.findByText(labels.noPrices);
  expect(screen.getByText(labels.orders)).toBeVisible();
  expect(screen.queryByText(labels.amount)).toBeNull();
  expect(screen.queryByText('12,345.67')).toBeNull();
  expect(screen.queryByText(labels.outstanding)).toBeNull();
  expect(paths).not.toContain('sales/receivables');
});
