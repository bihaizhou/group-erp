import { companyNames } from '../../client/company/company-labels.js';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CompanyScopeContext } from '../../client/company/use-company-scope.js';
import { shiftDate } from '../../client/pages/operations/performance-model.js';
import { businessDate } from '../../client/hooks/business-date.js';
import {
  defaultMetric,
  type Board,
} from '../../client/pages/operations/product-model.js';
import { describe, expect, it, vi, test } from 'vitest';
import en from '../../client/locales/en-US.js';
import type { OperationsOverview } from '../../client/pages/operations/model.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

vi.mock('#components/echart-box', () => ({
  EChartBox: ({ exportFileName }: { exportFileName?: string }) => (
    <div data-testid={`echart-${exportFileName ?? 'chart'}`} />
  ),
}));

const { default: OperationsOverviewPage } =
  await import('../../client/pages/operations/overview.js');

function makeOverview(
  overrides: Partial<OperationsOverview> = {},
): OperationsOverview {
  return {
    date: '2026-12-17',
    subjectId: 'sub-a',
    subjectName: 'Company Alpha',
    subjectCode: 'ALPHA',
    subjectType: 'company',
    production: null,
    warehouse: null,
    hse: null,
    sales: null,
    procurement: null,
    people: null,
    issues: { open: 3, overdue: 1 },
    maintenance: null,
    downtime: null,
    units: [],
    notes: {
      salesConnected: true,
      procurementConnected: true,
      peopleConnected: true,
      peopleScope: 'active_primary_assignment',
      maskedSources: [
        'hse',
        'production',
        'warehouse',
        'sales',
        'procurement',
        'people',
      ],
      truncated: [],
    },
    ...overrides,
  };
}

async function renderOverview({
  summary,
  performance = false,
  companies,
  board,
  pages = ['operations-overview', 'operations-issues', 'operations-targets'],
}: {
  summary: OperationsOverview;
  performance?: boolean;
  companies: OperationsOverview[];
  pages?: string[];
  board?: Board;
}) {
  const requests: string[] = [];
  await renderSettingsClient(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false } },
        })
      }
    >
      <CompanyScopeContext.Provider
        value={{ id: '', projects: board?.companies ?? [] }}
      >
        <OperationsOverviewPage />
      </CompanyScopeContext.Provider>
    </QueryClientProvider>,
    {
      route: '/functions/operations/overview',
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      services: (app) => {
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        );
      },
      fetch: answerApi(({ path, query }) => {
        if (performance && path === 'operations/performance') {
          const { date, horizon, subjectId } = query;
          const projects = companies
            .filter((p) => !subjectId || p.subjectId === subjectId)
            .map((p) => {
              const work = {
                reports: 2,
                processed: 100,
                metal: 3,
                sand: 40,
                runtime: 120,
                stopped: 10,
              };
              return {
                id: p.subjectId,
                name: p.subjectName,
                code: p.subjectCode,
                shifts: [
                  { ...work, shift: 'day', unitId: 'line-1', drafts: 0 },
                ],
                days: [{ date, intake: 140, pending: 0, work }],
                target: 2000,
                rateTarget: 3,
                ledger: {
                  revenue: 1000,
                  cost: 100,
                  shipments: 700,
                  paid: 550,
                  disposal: 300,
                  purchases: 10,
                  feed: 100,
                  net: 140,
                },
              };
            });
          return {
            data: {
              date,
              horizon,
              projects,
              access: {
                production: true,
                targets: true,
                ledger: true,
                shifts: true,
              },
            },
          };
        }
        requests.push(path);
        if (path === 'authorization/permissions') {
          return {
            data: {
              unrestricted: false,
              permissions: pages.map((id) => ({
                resource: { type: 'page', id },
                actions: ['access'],
              })),
            },
          };
        }
        if (path === 'page-field-visibility/effective') {
          return {
            data: { configured: false, visible: [], writable: [], fields: [] },
          };
        }
        if (path === 'operations/product-board' && board)
          return { data: board };
        if (path === 'operations/overview') {
          return { data: summary };
        }
        if (path === 'operations/company-overview') {
          return { data: { date: summary.date, items: companies } };
        }
        if (path === 'slag/trends') {
          return { data: { days: 14, series: [] } };
        }
        return new Response(null, { status: 404 });
      }),
    },
  );
  return { requests, user: userEvent.setup() };
}

describe('OperationsOverviewPage permission-scoped visibility', () => {
  it('hides all unauthorized source modules instead of rendering masked placeholders', async () => {
    const summary = makeOverview();
    const companies = [
      makeOverview({
        subjectId: 'sub-a',
        subjectName: 'Company Alpha',
        issues: { open: 3, overdue: 1 },
      }),
      makeOverview({
        subjectId: 'sub-b',
        subjectName: 'Company Beta',
        issues: { open: 1, overdue: 0 },
      }),
    ];
    const { requests, user } = await renderOverview({ summary, companies });

    expect(await screen.findByText(en.operations.riskTitle)).toBeVisible();
    expect(screen.getByText(en.operations.issueOpen)).toBeVisible();
    expect(
      screen.getByText(en.operations.riskDescriptionIssuesOnly),
    ).toBeVisible();
    expect(screen.getByText(en.operations.notesScoped)).toBeVisible();

    // Unauthorized modules must not appear at all, and no "No permission" placeholders.
    expect(screen.queryByText(en.operations.maskedHint)).toBeNull();
    expect(screen.queryByText(en.operations.maskedTitle)).toBeNull();
    expect(screen.queryByText(en.operations.processed)).toBeNull();
    expect(screen.queryByText(en.operations.unitRanking)).toBeNull();
    expect(screen.queryByText(en.operations.stockTitle)).toBeNull();
    expect(screen.queryByText(en.operations.tradeTitle)).toBeNull();
    expect(screen.queryByText(en.operations.peopleEquipmentTitle)).toBeNull();
    expect(requests).not.toContain('slag/trends');

    // Switch to the company comparison tab.
    await user.click(
      screen.getByRole('tab', { name: en.operations.viewCompanies }),
    );
    expect(await screen.findByText('Company Alpha')).toBeVisible();
    expect(screen.getByText('Company Beta')).toBeVisible();
    expect(
      screen.getByText(
        `${en.operations.companiesTotal} · ${en.operations.issueOpen}`,
      ),
    ).toBeVisible();

    expect(screen.queryByText(en.operations.maskedHint)).toBeNull();
    expect(
      screen.queryByText(
        `${en.operations.companiesTotal} · ${en.operations.processed}`,
      ),
    ).toBeNull();
    expect(screen.queryByTestId('echart-company-output-comparison')).toBeNull();
    expect(screen.queryByText(en.operations.stockMetal)).toBeNull();
    expect(screen.queryByText(en.operations.salesOpen)).toBeNull();
    expect(screen.queryByText(en.operations.procurementOpen)).toBeNull();
    expect(screen.queryByText(en.operations.hazardsOpen)).toBeNull();
  });

  it('shows only authorized cards and sub-sections for partial module grants', async () => {
    const partial = makeOverview({
      production: {
        reports: 2,
        processed: '120',
        metal: '15',
        sand: '80',
        metalRate: '12.5',
      },
      hse: {
        incidentsOpen: 0,
        hazardsOpen: 2,
        hazardsOverdue: 1,
        certificatesExpiring90: 0,
      },
      maintenance: { openOrders: 4 },
      downtime: { open: 1, minutesToday: 45 },
      units: [
        {
          unitId: 'u-1',
          unitName: 'Line 1',
          reports: 2,
          processed: '120',
          metal: '15',
          sand: '80',
          metalRate: '12.5',
        },
      ],
      notes: {
        salesConnected: true,
        procurementConnected: true,
        peopleConnected: true,
        peopleScope: 'active_primary_assignment',
        maskedSources: ['warehouse', 'sales', 'procurement', 'people'],
        truncated: [],
      },
    });
    const { requests } = await renderOverview({
      summary: partial,
      companies: [partial],
      pages: [
        'operations-overview',
        'operations-issues',
        'operations-targets',
        'production-shift-reports',
        'production-equipment',
        'hse-hazards',
      ],
    });

    expect(await screen.findByText('Line 1')).toBeVisible();
    await waitFor(() => expect(requests).toContain('slag/trends'));
    expect(screen.getByText(en.operations.equipmentCardTitle)).toBeVisible();
    expect(screen.getByText(en.operations.maintenanceOpen)).toBeVisible();
    expect(screen.getByText(en.operations.hazardsOpen)).toBeVisible();

    // Unauthorized warehouse/sales/procurement/people sections stay hidden.
    expect(screen.queryByText(en.operations.maskedHint)).toBeNull();
    expect(screen.queryByText(en.operations.stockTitle)).toBeNull();
    expect(screen.queryByText(en.operations.tradeTitle)).toBeNull();
    expect(screen.queryByText(en.operations.peopleActive)).toBeNull();
    expect(screen.queryByText(en.operations.peopleEquipmentTitle)).toBeNull();
  });

  it('renders all cross-module cards when every source is authorized', async () => {
    const full = makeOverview({
      production: {
        reports: 1,
        processed: '100',
        metal: '10',
        sand: '70',
        metalRate: '10.0',
      },
      warehouse: {
        receiptDraft: 1,
        receiptPending: 0,
        receiptPosted: 2,
        stockMetal: '50',
        stockSand: '200',
        stockConfigured: true,
      },
      hse: {
        incidentsOpen: 1,
        hazardsOpen: 0,
        hazardsOverdue: 0,
        certificatesExpiring90: 0,
      },
      sales: { openOrders: 5, shippedToday: 2 },
      procurement: { openOrders: 3, receivedToday: 1 },
      people: { active: 42, production: 28 },
      maintenance: { openOrders: 1 },
      downtime: { open: 0, minutesToday: 0 },
      notes: {
        salesConnected: true,
        procurementConnected: true,
        peopleConnected: true,
        peopleScope: 'active_primary_assignment',
        maskedSources: [],
        truncated: [],
      },
    });
    await renderOverview({
      summary: full,
      companies: [full],
      pages: [
        'operations-overview',
        'operations-issues',
        'operations-targets',
        'warehouse-overview',
        'sales-overview',
        'procurement-overview',
        'people-personnel-overview',
        'production-equipment',
        'production-shift-reports',
      ],
    });

    expect(await screen.findByText(en.operations.stockTitle)).toBeVisible();
    expect(screen.getByText(en.operations.tradeTitle)).toBeVisible();
    expect(screen.getByText(en.operations.peopleEquipmentTitle)).toBeVisible();
    expect(screen.getByText(en.operations.notes)).toBeVisible();
    expect(screen.queryByText(en.operations.maskedHint)).toBeNull();
  });
});

test('new products, user-defined metrics and filters follow the selected company', async () => {
  const date = shiftDate(businessDate(), -1);
  const month = date.slice(0, 7);
  const { user } = await renderOverview({
    summary: makeOverview(),
    companies: ['One', 'Two'].map((subjectId) =>
      makeOverview({
        subjectId,
        subjectName: 'Project ' + subjectId,
        subjectType: 'company',
        date,
        production: {
          reports: 2,
          processed: '100',
          metal: '88',
          metalRate: '88',
          sand: '1',
        },
      }),
    ),
    board: {
      date,
      periods: [month],
      access: { production: true, manage: false, sales: false, stock: false },
      catalog: ['A', 'B'].map((id) => ({
        id,
        name: 'Product ' + id,
        code: id,
        unit: 't',
        active: true,
      })),
      companies: ['One', 'Two'].map((name, i) => ({
        id: name,
        code: name,
        name: 'Project ' + name,
        shortName: name,
        version: 1,
        layout: {
          categories: ['Class A', 'Class B'],
          products: ['A', 'B'].map((id) => ({
            id,
            category: 'Class ' + id,
            visible: !i || id === 'B',
          })),
          metrics: [
            {
              ...defaultMetric('output', 'Output per 1,000'),
              op: '/',
              right: 'processed',
              factor: 1000,
            },
            defaultMetric('price', 'Private price'),
          ],
        },
        products: ['A', 'B'].map((id) => ({
          id,
          type: '',
          day: null,
          stock: null,
          symbol: null,
          series: [
            { month, processed: 100, output: id === 'A' ? 1 : 2 + 2 * i },
          ],
        })),
      })),
    },
  });
  expect(await screen.findByText('Output per 1,000')).toBeVisible();
  expect(screen.getByText('30.000')).toBeVisible();
  await user.click(screen.getByLabelText(en.operations.board.company));
  const search = await screen.findByLabelText(en.companyScope.searchCompany);
  await user.type(search, 'project one');
  expect(screen.queryByRole('option', { name: 'Two' })).toBeNull();
  await user.click(await screen.findByRole('option', { name: 'One' }));
  expect(screen.queryByText('Private price')).toBeNull();
  expect(screen.getByText('10.000')).toBeVisible();
  await user.selectOptions(
    screen.getByLabelText(en.operations.board.category),
    'Class B',
  );
  expect(screen.queryByText('Product A')).toBeNull();
  expect(screen.getByText('20.000')).toBeVisible();
  await user.click(screen.getByLabelText(en.operations.board.company));
  await user.click(await screen.findByRole('option', { name: 'Two' }));
  expect(screen.queryByText('Product A')).toBeNull();
  expect(screen.queryByText(en.operations.board.settings)).toBeNull();
  await user.click(
    screen.getByRole('tab', { name: en.operations.viewCompanies }),
  );
  expect(await screen.findByRole('heading', { name: 'Two' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'One' })).toBeNull();
  expect(screen.getByText('40.000')).toBeVisible();
  await user.click(screen.getByLabelText(en.operations.board.company));
  await user.click(
    await screen.findByRole('option', { name: en.operations.allProjects }),
  );
  expect(await screen.findByRole('heading', { name: 'One' })).toBeVisible();
  expect(screen.getAllByText('Product B')).toHaveLength(2);
  expect(screen.getAllByText('Product A')).toHaveLength(1);
  expect(screen.getByText('20.000')).toBeVisible();
  expect(screen.queryByText(en.operations.metal)).toBeNull();
  expect(screen.queryByText(en.operations.metalRate)).toBeNull();
  await user.click(screen.getByRole('button', { name: /summary for One/ }));
  expect(
    await screen.findByRole('button', { name: en.operations.backToCompanies }),
  ).toBeVisible();
  expect(screen.getByLabelText(en.operations.board.company)).toHaveTextContent(
    'One',
  );
  await user.click(
    screen.getByRole('button', { name: en.operations.backToCompanies }),
  );
  expect(await screen.findByRole('heading', { name: 'Two' })).toBeVisible();
  expect(screen.getByLabelText(en.operations.board.company)).toHaveTextContent(
    en.operations.allProjects,
  );
});

test('shows the project matrix, line details, period controls and cost basis without losing scope', async () => {
  const date = shiftDate(businessDate(), -1);
  const companies = ['One', 'Two'].map((subjectId) =>
    makeOverview({ subjectId, subjectName: 'Plant ' + subjectId, date }),
  );
  const summary = makeOverview({
    date,
    subjectId: null,
    subjectName: null,
    units: [
      {
        unitId: 'line-1',
        unitName: 'Sorting 1',
        reports: 1,
        processed: '100',
        metal: '3',
        sand: '40',
        metalRate: '3',
      },
    ],
    production: {
      reports: 1,
      processed: '100',
      metal: '3',
      sand: '40',
      metalRate: '3',
    },
  });
  const { user } = await renderOverview({
    performance: true,
    summary,
    companies,
    pages: [
      'operations-overview',
      'operations-targets',
      'production-shift-reports',
      'finance-overview',
    ],
    board: {
      date,
      periods: [date.slice(0, 7)],
      access: { production: true, stock: false, sales: false, manage: false },
      catalog: [],
      companies: companies.map((c) => ({
        id: c.subjectId!,
        name: c.subjectName!,
        shortName: c.subjectId === 'Two' ? 'North' : undefined,
        code: c.subjectId!,
        version: 0,
        layout: null,
        products: [],
      })),
    },
  });
  const l = en.operations.insights;
  expect(await screen.findByText(l.overview)).toBeVisible();
  expect(screen.getAllByRole('tab')).toHaveLength(5);
  const project = screen.getByRole('button', { name: 'North' });
  await user.hover(screen.getByText('North'));
  expect(
    await screen.findByText('Plant Two', {
      selector: '[data-slot="tooltip-content"]',
    }),
  ).toBeVisible();
  await user.unhover(screen.getByText('North'));
  expect(screen.getByText('North')).toHaveAttribute(
    'aria-description',
    'Plant Two',
  );
  await user.click(project);
  expect(await screen.findByText(l.shiftTitle)).toBeVisible();
  expect(screen.getByText('Sorting 1')).toBeVisible();
  expect(screen.getByLabelText(en.operations.board.company)).toHaveTextContent(
    'North',
  );
  await user.click(
    screen.getByRole('button', { name: en.operations.allProjects }),
  );
  expect(await screen.findByText(l.overview)).toBeVisible();
  await user.click(screen.getByRole('tab', { name: l.cost }));
  expect(
    await screen.findByText(l.recognition, { exact: false }),
  ).toBeVisible();
  await user.click(screen.getByRole('tab', { name: l.production }));
  await user.click(await screen.findByRole('button', { name: l.year }));
  expect(await screen.findByRole('button', { name: l.year })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.queryByText(l.target)).toBeNull();
});

test('company captions keep full names, distinguish duplicate labels and search by code', () => {
  const map = companyNames([
    { id: '1', code: 'A01', name: 'One Limited', shortName: '  North ' },
    { id: '2', code: 'B02', name: 'Two Limited', shortName: 'North' },
    { id: '3', name: 'Three Limited', shortName: ' ' },
  ]);
  expect(map.get('1')).toMatchObject({
    label: 'North · A01',
    full: 'One Limited',
    search: 'north one limited a01',
  });
  expect(map.get('2')?.label).toBe('North · B02');
  expect(map.get('3')?.label).toBe('Three Limited');
});
