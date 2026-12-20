import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  TestI18nProvider,
  createTestI18nRuntime,
} from '@nocobase/i18n/testing';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { MobileApprovalBar } from '../../client/components/approval-timeline.js';
import ExecutionAction from '../../client/pages/execution/action.js';
import PurchaseAction from '../../client/pages/procurement/requests/detail/action.js';
import IssueAction from '../../client/pages/requisitions/requests/detail/action.js';
import WorkflowActionPage from '../../client/pages/people/workflow-action.js';
import enUS from '../../client/locales/en-US.js';

const runtime = await createTestI18nRuntime({
  application: { namespace: '@nocobase/app-template-default', resources: enUS },
});
const api = { request: vi.fn() };
vi.mock('@nocobase/app-client', async (original) => ({
  ...(await original<typeof import('@nocobase/app-client')>()),
  useApiClient: () => api,
  useNavigationGuard: () => undefined,
  useToaster: () => ({ show: vi.fn() }),
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useCan: () => ({ can: true, isPending: false }),
  useAuthorizationRevision: () => 0,
}));
vi.mock('@nocobase/app-plugin-authentication/client', async (original) => ({
  ...(await original<
    typeof import('@nocobase/app-plugin-authentication/client')
  >()),
  useAuthentication: () => ({ session: null }),
}));

const lines = ['Clay', 'Limestone', 'Bauxite'].map((name, index) => ({
  id: String(index),
  requestedQuantity: '50',
  quantity: '50',
  baseQuantity: '50',
  baselineQuantity: '49',
  actualQuantity: '51',
  identificationStatus: 'identified',
  amount: '15.00',
  materialSnapshot: { name, unitName: 'kg', baseUnitName: 'kg' },
}));
const row = {
  id: 'r1',
  code: 'PO-007',
  name: 'Transfer case',
  status: 'pending',
  revision: 5,
  lifecycleVersion: 3,
  totalAmount: '45.00',
  currency: 'CNY',
  reason: 'Project expansion',
  usage: 'Updated draft text',
  submittedVersionId: 'v1',
  versions: [
    {
      id: 'v1',
      contentVersion: 2,
      payload: {
        head: { usage: 'Original purpose', neededOn: '2027-06-09' },
        requester: { name: 'Original requester' },
        lines,
      },
    },
  ],
  display: {
    warehouse: { name: 'South store' },
    destinationWarehouse: { name: 'North store' },
    partner: { name: 'Trade partner' },
    requester: { name: 'Current requester' },
  },
  lines,
  data: {
    type: 'transfer',
    explanation: 'Change of assignment',
    effectiveDate: '2027-06-10',
  },
};
type Call = { path: string; method?: string; json?: unknown };
const writes = () =>
  api.request.mock.calls
    .map(([call]) => call as Call)
    .filter(({ method }) => method === 'POST');

function openAction(
  domain: 'procurement' | 'requisitions' | 'execution' | 'people',
  action: 'approve' | 'return',
  options: {
    width?: number;
    hidden?: string[];
    allowed?: boolean;
    stage?: 'sign' | 'signed' | 'unassigned' | 'final' | 'offline';
    restricted?: boolean;
    path?: string;
  } = {},
) {
  vi.stubGlobal('innerWidth', options.width ?? 390);
  vi.stubGlobal('matchMedia', () => ({
    matches: window.innerWidth < 768,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const allowed = options.allowed ?? true;
  api.request.mockImplementation(async ({ path }: Call) => {
    if (path === 'approvals/timeline') {
      if (options.stage === 'offline') throw new Error('offline');
      return {
        data: {
          instance: options.stage
            ? {
                id: 'wf1',
                stageId: 's1',
                status: 'pending',
                currentStageIndex: 0,
                totalStages: options.stage === 'final' ? 1 : 2,
                canApprove:
                  options.stage === 'sign' || options.stage === 'final',
                canReturn: options.stage === 'final',
                alreadySigned: options.stage === 'signed',
                hasNextStage: options.stage !== 'final',
                remainingApprovers: [{ id: 'next', name: 'Stock reviewer' }],
              }
            : null,
          stages: [{ name: 'Quantity check', mode: 'all' }],
          history: [],
        },
      };
    }
    if (path === 'approvals/stage-advance')
      return { data: { stageAdvanced: false, readyForFinalApprove: false } };
    if (path === 'page-field-visibility/effective')
      return {
        data: {
          configured: true,
          fields: (options.hidden ?? []).map((key) => ({
            field: key.slice(key.lastIndexOf('.') + 1),
            resource: key.slice(0, key.lastIndexOf('.')),
            visible: false,
          })),
        },
      };
    if (path.endsWith('/capabilities'))
      return {
        data: {
          recordRevision: 5,
          lifecycleVersion: 3,
          actions: { [action]: { visible: true, enabled: allowed } },
        },
      };
    if (path === 'people/options') return { data: {} };
    return {
      data: {
        ...row,
        linesRestricted: options.restricted,
        workflow: { available: [{ name: action, allowed }] },
      },
    };
  });
  const [base, param, Page] = (
    {
      execution: [
        options.path ?? '/functions/procurement/orders',
        'id',
        ExecutionAction,
      ],
      people: ['/functions/personnel/changes', 'recordId', WorkflowActionPage],
      procurement: [
        '/functions/procurement/requests',
        'requestId',
        PurchaseAction,
      ],
      requisitions: [
        '/functions/requisitions/requests',
        'requestId',
        IssueAction,
      ],
    } as const
  )[domain];
  return render(
    <TestI18nProvider runtime={runtime}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[`${base}/r1/actions/${action}`]}>
          <Routes>
            <Route path={`${base}/:${param}`}>
              <Route index element={<p>Back at detail</p>} />
              <Route
                path={`actions/:${domain === 'execution' ? 'action' : 'transition'}`}
                element={<Page />}
              />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </TestI18nProvider>,
  );
}
afterEach(() => {
  api.request.mockReset();
  vi.unstubAllGlobals();
});

it('only offers permitted decisions and blocks repeat taps while busy', () => {
  const approve = vi.fn();
  const back = vi.fn();
  const bar = (visible: boolean, busy: boolean) => (
    <TestI18nProvider runtime={runtime}>
      <MobileApprovalBar
        visible={visible}
        busy={busy}
        onApprove={approve}
        onReject={busy ? back : undefined}
      />
    </TestI18nProvider>
  );
  const view = render(bar(false, false));
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  view.rerender(bar(true, false));
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  expect(approve).toHaveBeenCalledOnce();
  expect(
    screen.queryByRole('button', { name: 'Return' }),
  ).not.toBeInTheDocument();
  view.rerender(bar(true, true));
  expect(screen.getByRole('button', { name: 'Return' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
});

for (const domain of ['procurement', 'requisitions'] as const) {
  it(`${domain} previews the frozen submission and fills an editable comment without submitting`, async () => {
    openAction(domain, 'approve', { width: 767 });
    expect(await screen.findByText('Original requester')).toBeVisible();
    expect(screen.getByText('Original purpose')).toBeVisible();
    expect(screen.getByText('2027-06-09')).toBeVisible();
    expect(screen.getByText('Clay')).toBeVisible();
    expect(screen.queryByText('Updated draft text')).not.toBeInTheDocument();
    const version = screen.getByRole('button', {
      name: /View all items \(3\)/u,
    });
    fireEvent.click(version);
    expect(await screen.findByText('Bauxite')).toBeVisible();
    fireEvent.click(version);
    fireEvent.click(screen.getByRole('button', { name: 'Use “Approved”' }));
    const input = screen.getByRole('textbox', { name: /Approval comment/u });
    expect(input).toHaveValue('Approved');
    expect(writes()).toHaveLength(0);
    fireEvent.change(input, { target: { value: 'Checked stock' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByText('Back at detail');
    expect(writes()).toEqual([
      expect.objectContaining({
        path: `${domain}/requests/r1/approve`,
        json: {
          version: 5,
          lifecycleVersion: 3,
          requestKey: expect.any(String),
          reason: 'Checked stock',
        },
      }),
    ]);
  });
  it(`${domain} does not reveal hidden fields in the mobile preview`, async () => {
    const resource =
      domain === 'procurement' ? 'purchase.request' : 'issue.request';
    openAction(domain, 'approve', {
      hidden: ['usage', 'requester', 'neededOn'].map((k) => `${resource}.${k}`),
    });
    await screen.findByText('Clay');
    for (const text of [
      'Original purpose',
      'Original requester',
      'Current requester',
      '2027-06-09',
    ]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
  });
  it(`${domain} requires a reason and explicit confirmation before a return`, async () => {
    openAction(domain, 'return');
    const input = await screen.findByRole('textbox', {
      name: /Reason for return/u,
    });
    const button = screen.getByRole('button', { name: 'Return' });
    fireEvent.click(button);
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(input, { target: { value: 'Check quantities' } });
    fireEvent.click(button);
    const confirm = await screen.findByRole('alertdialog');
    expect(writes()).toHaveLength(0);
    fireEvent.click(
      within(confirm).getByRole('button', { name: 'Confirm return' }),
    );
    await screen.findByText('Back at detail');
    expect(writes()).toHaveLength(1);
    expect(writes()[0].json).toMatchObject({ reason: 'Check quantities' });
  });
}

it('shows the total and two material lines before a mobile order decision', async () => {
  openAction('execution', 'approve');
  expect(await screen.findByText(/45.00 CNY/u)).toBeVisible();
  expect(screen.getByText('Trade partner')).toBeVisible();
  expect(screen.getByText('Clay')).toBeVisible();
  expect(screen.queryByText('Bauxite')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'View all items (3)' }));
  expect(screen.getByText('Bauxite')).toBeVisible();
  const comment = screen.getByRole('textbox');
  expect(comment).toHaveValue('Approved');
  expect(writes()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await screen.findByText('Back at detail');
  expect(writes()[0].json).toMatchObject({
    reason: 'Approved',
    version: 5,
    lifecycleVersion: 3,
  });
});

it('keeps the execution return confirmation and applies detail field policy to the summary', async () => {
  openAction('execution', 'return', {
    hidden: [
      'execution.document.line.unitPrice',
      'execution.document.warehouse',
    ],
  });
  await screen.findByText('Clay');
  expect(screen.queryByText(/CNY/u)).not.toBeInTheDocument();
  expect(screen.queryByText('South store')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Please recount' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Return for changes' }));
  const confirm = await screen.findByRole('alertdialog');
  expect(confirm).not.toHaveTextContent('South store');
  expect(writes()).toHaveLength(0);
  fireEvent.click(
    within(confirm).getByRole('button', { name: 'Return for changes' }),
  );
  await screen.findByText('Back at detail');
  expect(writes()).toHaveLength(1);
});

it('keeps the execution footer disabled and restricted lines private', async () => {
  openAction('execution', 'approve', { allowed: false, restricted: true });
  await screen.findByText('Trade partner');
  expect(screen.queryByText('Clay')).not.toBeInTheDocument();
  expect(screen.queryByText(/CNY/u)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
});

it('shows the destination of a stock transfer and keeps sales terms off the preview', async () => {
  openAction('execution', 'approve', {
    path: '/functions/warehouse/transfers',
  });
  expect(await screen.findByText('North store')).toBeVisible();
  expect(screen.getByText('South store')).toBeVisible();
  expect(screen.queryByText('Trade partner')).not.toBeInTheDocument();
  expect(screen.queryByText(/CNY/u)).not.toBeInTheDocument();
});

it('distinguishes count results from the baseline and honours a hidden baseline', async () => {
  openAction('execution', 'return', {
    path: '/functions/warehouse/counts',
    hidden: ['execution.document.line.baselineQuantity'],
  });
  await screen.findByText('Clay');
  expect(screen.getAllByText(/51 kg/u)).toHaveLength(2);
  expect(screen.queryByText(/49 kg/u)).not.toBeInTheDocument();
  expect(screen.queryByText(/50 kg/u)).not.toBeInTheDocument();
});

it('keeps the desktop order dialog and its original business reason at 768px', async () => {
  openAction('execution', 'approve', { width: 768 });
  const input = await screen.findByRole('textbox');
  expect(input).toHaveValue('Project expansion');
  expect(screen.queryByText('Clay')).not.toBeInTheDocument();
});

it('retains the personnel candidate decision and field policy', async () => {
  openAction('people', 'approve', { hidden: ['people.change.explanation'] });
  expect(await screen.findByText('2027-06-10')).toBeVisible();
  expect(screen.queryByText('Change of assignment')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Use “Approved”' }));
  expect(writes()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0].json).toMatchObject({
    version: 3,
    transition: 'approve',
    reason: 'Approved',
  });
});

it('does not offer personnel actions to an ineligible reviewer', async () => {
  openAction('people', 'approve', { allowed: false });
  await screen.findByRole('dialog');
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Approve' }),
  ).not.toBeInTheDocument();
  expect(writes()).toHaveLength(0);
});

for (const [area, domain] of [
  ['procurement', 'pr'],
  ['requisitions', 'requisition'],
  ['execution', 'po'],
] as const) {
  it(
    'records one ' + domain + ' signature without a final business write',
    async () => {
      openAction(area, 'approve', { stage: 'sign', allowed: false });
      await screen.findByText(/Quantity check/u);
      fireEvent.change(screen.getByRole('textbox'), {
        target: { value: 'Quantity verified' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
      await screen.findByText('Back at detail');
      expect(writes()).toEqual([
        expect.objectContaining({
          path: 'approvals/stage-advance',
          json: {
            domain,
            entityId: 'r1',
            expectedStageId: 's1',
            comment: 'Quantity verified',
          },
        }),
      ]);
    },
  );
  it(
    'sends the expected stage with final ' + domain + ' approval',
    async () => {
      openAction(area, 'approve', { stage: 'final' });
      await screen.findByText(/Quantity check/u);
      fireEvent.change(screen.getByRole('textbox'), {
        target: { value: 'Ready' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
      await screen.findByText('Back at detail');
      expect(writes()).toEqual([
        expect.objectContaining({
          path: expect.stringMatching(/[/]approve$/u),
          headers: { 'x-approval-stage': 's1' },
        }),
      ]);
    },
  );
}
it.each(['signed', 'unassigned', 'offline'] as const)(
  'blocks review when the stage is %s even with a native grant',
  async (stage) => {
    openAction('procurement', 'approve', { stage });
    if (stage === 'offline') await screen.findByRole('alert');
    else await screen.findByText(/Quantity check/u);
    const approve = screen.getByRole('button', { name: 'Approve' });
    expect(approve).toBeDisabled();
    fireEvent.click(approve);
    expect(writes()).toEqual([]);
  },
);
