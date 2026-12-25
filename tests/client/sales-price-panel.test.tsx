import { answerApi } from '@nocobase/app-testing/client';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { renderSettingsClient } from '../helpers/settings-client.js';
import en from '../../client/locales/en-US.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import {
  compareProduct,
  indexed,
  monthlyChange,
  priceStats,
} from '../../client/pages/execution/sales-price-model.js';
import type { SalesProject } from '../../client/pages/execution/use-sales-analytics.js';

vi.mock('#components/echart-box', () => ({
  EChartBox: ({
    option,
  }: {
    option: { series: { name: string; lineStyle: { width: number } }[] };
  }) => (
    <div data-testid='price-lines'>
      {option.series.map((s) => (
        <span key={s.name}>
          {s.name}:{s.lineStyle.width}
        </span>
      ))}
    </div>
  ),
}));
const { SalesProjectCards } =
  await import('../../client/pages/execution/sales-project-cards.js');
function fixture(id: string, unit = 't'): SalesProject {
  const values = [100, 120, null];
  return {
    id,
    code: id,
    name: 'Company ' + id,
    shortName: id,
    monthly: [],
    orderCount: 2,
    amount: 220,
    avgUnitPrice: 110,
    quantities: [],
    products: ['cu', 'sand'].map((sku) => ({
      id: sku,
      code: sku,
      name: sku,
      unit,
      symbol: sku === 'cu' ? 'CU0' : null,
      trend: values.map((v, i) => ({
        month: '2026-0' + (i + 1),
        price: v,
        avg: null,
        amount: v,
        qty: v === null ? null : 1,
        pricedQty: v === null ? null : 1,
        perTon: null,
      })),
    })),
  };
}
it('normalizes mass before comparing prices and preserves missing periods and incompatible benchmarks', () => {
  const a = fixture('A'),
    b = fixture('B', 'kg'),
    c = fixture('C', 'box');
  const model = compareProduct([a, b, c], a.products[0]);
  expect(model.incompatible).toBe(1);
  expect(model.symbol).toBe('CU0');
  expect(model.rows[1].prices).toEqual([100000, 120000, null]);
  expect(model.rows[1].quantities).toEqual([0.001, 0.001, null]);
  expect(priceStats(model.rows[0], [200, 200, 225], 1)).toMatchObject({
    price: 120,
    delta: 20,
    ratio: 60,
  });
  expect(priceStats(model.rows[0], [200, 200, 225], 1).gap).toBeCloseTo(20);
  expect(priceStats(model.rows[0], [200, 200, 225], 2).gap).toBeNull();
  expect(monthlyChange([0, 10], 1)).toBeNull();
  b.products[0].symbol = 'AL0';
  expect(compareProduct([a, b], a.products[0]).symbol).toBeNull();
  expect(
    indexed([
      [null, 10, 12],
      [8, 20, null],
    ]),
  ).toEqual({
    base: 1,
    values: [
      [null, 100, 120],
      [40, 100, null],
    ],
  });
  expect(
    indexed([
      [null, 10],
      [20, null],
    ]).base,
  ).toBe(-1);
});

async function mount(masked = false, showAverageReference = false) {
  const requests: string[] = [];
  const projects = ['A', 'B', 'C', 'D'].map((x) => fixture(x));
  await renderSettingsClient(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SalesProjectCards
        subjectId='A'
        showAverageReference={showAverageReference}
      />
    </QueryClientProvider>,
    {
      namespace: packageMetadata.name,
      services: (app) => {
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        );
      },
      namespaces: { [packageMetadata.name]: en },
      route: '/functions/sales/overview?subjectId=A',
      fetch: answerApi(({ path, query }) => {
        requests.push(path);
        if (path === 'sales/analytics')
          return {
            data: {
              months: Number(query.months),
              projectCards: projects,
              priceMasked: masked,
            },
          };
        if (path === 'sales/futures/quotes')
          return {
            data: {
              quotes: {
                monthly: { '2026-01': 200, '2026-02': 201, '2026-03': 210 },
                lastDate: '2026-03-10',
              },
            },
          };
        return { data: [] };
      }),
    },
  );
  return requests;
}
it('plots a single benchmark and one line per checked company and keeps an explicit empty selection', async () => {
  const user = userEvent.setup(),
    requests = await mount();
  const lines = () => within(screen.getByTestId('price-lines')).getByText;
  const names = () => screen.getByTestId('price-lines').children.length;
  await waitFor(() => expect(names()).toBe(4));
  expect(lines()('A:1.25')).toBeTruthy();
  await user.click(screen.getByRole('checkbox', { name: 'D' }));
  expect(names()).toBe(5);
  await user.click(screen.getByRole('button', { name: 'Clear' }));
  expect(names()).toBe(1);
  await user.click(screen.getByRole('checkbox', { name: 'B' }));
  expect(names()).toBe(2);
  await user.click(screen.getByRole('button', { name: '2026-02' }));
  expect(screen.getByText('2026-02 · Project prices')).toBeTruthy();
  await user.selectOptions(screen.getByRole('combobox'), 'sand');
  expect(names()).toBe(1);
  expect(lines()('B:1.25')).toBeTruthy();
  expect(requests.filter((v) => v === 'sales/futures/quotes')).toHaveLength(1);
});
it('leaves the price panel and quote requests out of a masked session', async () => {
  const requests = await mount(true);
  await screen.findByText('A');
  expect(screen.queryByTestId('price-lines')).toBeNull();
  expect(requests).not.toContain('sales/futures/quotes');
});
it('overlays a dashed all-project average reference line when showAverageReference is enabled', async () => {
  localStorage.clear();
  await mount(false, true);
  await waitFor(() =>
    expect(screen.getByTestId('price-lines').children.length).toBe(5),
  );
  expect(
    within(screen.getByTestId('price-lines')).getByText(
      `${en.dashboard.sales.pricing.avgRef}:1.5`,
    ),
  ).toBeTruthy();
});
