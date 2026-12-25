import { realtimeClientToken } from '@nocobase/app-client';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import {
  answerApi,
  renderWithApp,
  type ApiCall,
} from '@nocobase/app-testing/client';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import packageMetadata from '../../package.json' with { type: 'json' };
import locales from '../../client/locales/index.js';
import { enterprise } from '../../client/locales/enterprise-en.js';
import { TooltipProvider } from '../../client/components/ui/tooltip';
import InboxPage from '../../client/pages/inbox.tsx';

const messages = [
  {
    id: 'm1',
    deliveryId: 'd1',
    notificationId: 'n1',
    title: 'Weekly report is ready',
    body: 'The sales report for week 40 is ready.',
    createdAt: '2026-10-01T08:00:00.000Z',
  },
  {
    id: 'm2',
    deliveryId: 'd2',
    notificationId: 'n2',
    title: 'Backup finished',
    body: 'All databases were backed up.',
    readAt: '2026-10-01T09:00:00.000Z',
    createdAt: '2026-10-01T07:00:00.000Z',
  },
];

const api = vi.fn(({ path }: ApiCall) => {
  if (path === 'notificationInApp/unreadCount') return { data: { count: 2 } };
  if (path === 'notificationInApp/messages')
    return { data: messages, meta: {} };
  if (path === 'notificationInApp/messages/m1/markRead') {
    return { data: { ...messages[0], readAt: '2026-10-01T10:00:00.000Z' } };
  }
  return new Response(null, { status: 404 });
});

function renderInbox(
  route = '/inbox',
  respond?: (request: ApiCall) => unknown,
) {
  return renderWithApp(
    <AuthenticationProvider>
      <TooltipProvider>
        <InboxPage />
      </TooltipProvider>
    </AuthenticationProvider>,
    {
      route,
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: locales },
      fetch: answerApi((request) => respond?.(request) ?? api(request)),
      services: (app) => {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({
            data: { user: { id: 'user-1' }, session: { id: 'session-1' } },
          }),
        });
        // Keep realtime hooks real while preventing a WebSocket connection in this page test.
        const realtime = app.container.resolve(realtimeClientToken);
        vi.spyOn(realtime, 'watch').mockReturnValue({ close: vi.fn() });
        vi.spyOn(realtime, 'subscribe').mockReturnValue(vi.fn());
        vi.spyOn(realtime, 'onOpen').mockReturnValue(vi.fn());
      },
    },
  );
}

it('shows the self-service overtime facts without a link to a restricted ledger', async () => {
  await renderInbox('/inbox?tab=approvals&view=initiated', ({ path }) => {
    if (path === 'approvals/pending') return { data: { total: 0, items: [] } };
    if (path === 'approvals/initiated')
      return {
        data: {
          total: 1,
          items: [
            {
              id: 'instance',
              entityId: 'overtime',
              domain: 'overtime',
              code: 'OT-1',
              title: 'Shift handoff',
              status: 'approved',
              canOpenDetail: false,
              detailUrl: '/functions/production/overtime',
              overtime: {
                businessDate: '2026-12-20',
                hours: '2.50',
                type: 'weekend',
                compensation: 'comp_off',
              },
            },
          ],
        },
      };
  });
  expect(await screen.findByText('Weekend overtime')).toBeVisible();
  expect(screen.getByText('Time off in lieu')).toBeVisible();
  expect(screen.getByText('2.50 h')).toBeVisible();
  expect(screen.getByText('2026-12-20')).toBeVisible();
  expect(screen.getByText(enterprise.inbox.toggleTimeline)).toBeVisible();
  expect(screen.queryByText(enterprise.inbox.openDetail)).toBeNull();
});

it("lists the plugin's messages as notifications and marks one read when it is opened", async () => {
  await renderInbox();
  expect(
    await screen.findByRole('heading', { name: /Notifications/u }),
  ).toBeInTheDocument();
  expect(screen.getByText('Backup finished')).toBeInTheDocument();
  // The first message is shown, and opening it marks it read.
  expect(
    screen.getByRole('heading', { name: 'Weekly report is ready', level: 2 }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getAllByText('Weekly report is ready')[0]!);
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      path: 'notificationInApp/messages/m1/markRead',
      method: 'POST',
    }),
  );
});

it.each([
  'countersign',
  'advance',
  'approve',
  'reject',
  'proxy',
  'legacy',
] as const)(
  'sends one decision for a period reopen from the inbox (%s)',
  async (step) => {
    const endpoint = 'finance/periods/period-1/reopen-decision';
    const calls: ApiCall[] = [];
    const task = {
      id: 'period-1',
      domain: 'period_reopen',
      code: '2026-10',
      title: 'October adjustment',
      companyName: 'Plant A',
      detailUrl: '/functions/finance?subjectId=company',
      approveEndpoint: endpoint,
      rejectEndpoint: endpoint,
      approveBodyKind: 'period_reopen',
      workflow: {
        instanceId: 'instance-1',
        ...(step === 'legacy' ? {} : { supportsPeriodStageCheck: true }),
        totalStages: step === 'legacy' ? 1 : 2,
        currentStageIndex: step === 'approve' ? 1 : 0,
        currentStageName: 'Finance',
        hasNextStage: step !== 'approve' && step !== 'legacy',
        needsProxyDecision: step === 'proxy',
      },
    };
    const view = await renderInbox(
      '/inbox?tab=approvals&domain=period_reopen',
      (request) => {
        if (request.path === 'approvals/pending') {
          const items = calls.length ? [] : [task];
          return {
            data: {
              total: items.length,
              items,
              countsByDomain: { period_reopen: items.length },
            },
          };
        }
        if (
          request.method === 'POST' &&
          (request.path.startsWith('approvals/') || request.path === endpoint)
        ) {
          calls.push(request);
          return {
            data: {
              completed:
                step === 'approve' || step === 'reject' || step === 'legacy',
              stageAdvanced: step === 'advance',
              nextStageName: step === 'advance' ? 'Director' : null,
              status:
                step === 'reject'
                  ? 'closed'
                  : step === 'approve' || step === 'legacy'
                    ? 'open'
                    : 'reopen_pending',
            },
          };
        }
      },
    );
    const copy = enterprise.inbox;
    const reject = step === 'reject';
    const label = reject ? copy.rejectOne : copy.approveOne;
    fireEvent.click(await screen.findByRole('button', { name: label }));
    if (reject) {
      fireEvent.change(
        await screen.findByPlaceholderText(copy.rejectReasonPlaceholder),
        {
          target: { value: 'Required document missing' },
        },
      );
      fireEvent.click(screen.getByRole('button', { name: copy.confirmReject }));
    }
    await waitFor(() => expect(view.toasts()).toHaveLength(1));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      path: step === 'proxy' ? 'approvals/proxy-decision' : endpoint,
      method: 'POST',
      json: {
        decision: reject ? 'reject' : 'approve',
        ...(step === 'legacy'
          ? {}
          : { expectedStageIndex: task.workflow.currentStageIndex }),
      },
    });
    if (step === 'legacy')
      expect(calls[0]?.json).not.toHaveProperty('expectedStageIndex');
    const title = {
      countersign: copy.reopenCountersigned,
      proxy: copy.reopenCountersigned,
      advance: copy.stageAdvanced.replace('{{stage}}', 'Director'),
      approve: copy.approvedDone,
      legacy: copy.approvedDone,
      reject: copy.rejectedDone,
    }[step];
    expect(view.toasts()[0]).toMatchObject({ type: 'success', title });
    await waitFor(() =>
      expect(screen.queryByText(task.title)).not.toBeInTheDocument(),
    );
  },
);

it.each([true, false])(
  'records one vote and respects document row access for a partial countersign (proxy %s)',
  async (proxy) => {
    const calls: ApiCall[] = [];
    const task = {
      id: 'order-1',
      domain: 'po',
      code: 'PO-1',
      title: 'Order to countersign',
      companyName: 'Plant A',
      detailUrl: '/functions/procurement/orders/order-1',
      canOpenDetail: !proxy,
      approveEndpoint: 'procurement/orders/order-1/approve',
      approveBodyKind: 'execution',
      workflow: {
        instanceId: 'instance-1',
        stageId: 'vote-1',
        totalStages: 2,
        currentStageIndex: 0,
        currentStageName: 'Warehouse',
        hasNextStage: true,
        needsProxyDecision: proxy,
      },
    };
    const view = await renderInbox('/inbox?tab=approvals', (request) => {
      if (request.path === 'approvals/pending') {
        const items = calls.length ? [] : [task];
        return {
          data: {
            total: items.length,
            items,
            countsByDomain: { po: items.length },
          },
        };
      }
      if (request.method === 'POST') {
        calls.push(request);
        return {
          data: {
            completed: false,
            stageAdvanced: false,
            readyForFinalApprove: false,
          },
        };
      }
    });
    const copy = enterprise.inbox;
    const approve = await screen.findByRole('button', {
      name: copy.approveOne,
    });
    expect(Boolean(screen.queryByText(copy.openDetail))).toBe(!proxy);
    fireEvent.click(approve);
    await waitFor(() => expect(view.toasts()).toHaveLength(1));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      path: proxy ? 'approvals/proxy-decision' : 'approvals/stage-advance',
      json: { expectedStageId: task.workflow.stageId },
    });
    expect(view.toasts()[0]).toMatchObject({
      type: 'success',
      title: copy.waitingForSigners,
    });
  },
);

it('keeps batches scoped to document type and requires an explanation for returns', async () => {
  const calls: ApiCall[] = [];
  const items = ['pr', 'requisition'].map((domain) => ({
    id: 'same-id',
    domain,
    code: domain.toUpperCase(),
    title: domain,
    companyName: 'Plant',
    detailUrl: '/',
    approveBodyKind: 'demand',
    approveEndpoint: domain + '/approve',
    rejectEndpoint: domain + '/return',
  }));
  await renderInbox('/inbox?tab=approvals', (request) => {
    if (request.path === 'approvals/pending')
      return { data: { items, total: 2, countsByDomain: {} } };
    if (request.method === 'POST') {
      calls.push(request);
      return { data: {} };
    }
  });
  fireEvent.click(await screen.findByRole('checkbox', { name: 'PR' }));
  expect(
    screen.getByRole('checkbox', { name: 'REQUISITION' }),
  ).not.toBeChecked();
  const reject = screen.getByRole('button', {
    name: enterprise.inbox.batchReject.replace('{{count}}', '1'),
  });
  expect(reject).toBeDisabled();
  fireEvent.change(
    screen.getByPlaceholderText(enterprise.inbox.batchReasonLabel),
    { target: { value: 'Missing quantity' } },
  );
  fireEvent.click(reject);
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({
    path: 'pr/return',
    json: { reason: 'Missing quantity' },
  });
});

it('confirms a mobile decision in context and keeps rule editing out of the inbox', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  try {
    const calls: ApiCall[] = [];
    const item = {
      id: 'r',
      code: 'PR-8',
      domain: 'pr',
      title: 'Parts',
      companyName: 'Plant A',
      detailUrl: '/functions/procurement/requests/r',
      approveBodyKind: 'demand',
      approveEndpoint: 'pr/approve',
    };
    await renderInbox('/inbox?tab=approvals', (request) => {
      if (request.path === 'approvals/pending')
        return { data: { items: [item], total: 1, countsByDomain: { pr: 1 } } };
      if (request.method === 'POST') {
        calls.push(request);
        return { data: {} };
      }
    });
    const approve = await screen.findByRole('button', {
      name: enterprise.inbox.approveOne,
    });
    expect(screen.queryByText(enterprise.inbox.tabRules)).toBeNull();
    expect(screen.queryByText(enterprise.inbox.tabDelegations)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(approve);
    expect(calls).toHaveLength(0);
    const confirm = await screen.findByRole('button', {
      name: enterprise.mobileNav.confirm,
    });
    expect(screen.getByRole('dialog')).toHaveTextContent('PR-8');
    fireEvent.click(confirm);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      path: 'pr/approve',
      json: { reason: enterprise.inbox.approveOne },
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('offers the remaining work when a home shortcut now points to an empty queue', async () => {
  const item = {
    id: 'remaining',
    domain: 'requisition',
    code: 'IR-20',
    title: 'Shift supplies',
    companyName: 'Plant',
    detailUrl: '/',
    approveBodyKind: 'demand',
    approveEndpoint: 'requisition/approve',
  };
  await renderInbox('/inbox?tab=approvals&domain=pr', (request) => {
    if (request.path === 'approvals/pending') {
      return {
        data: { items: [item], total: 1, countsByDomain: { requisition: 1 } },
      };
    }
  });
  const button = await screen.findByRole('button', {
    name: enterprise.inbox.showRemaining,
  });
  expect(screen.queryByText(enterprise.inbox.noPending)).toBeNull();
  fireEvent.click(button);
  expect(await screen.findByText(item.title)).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(
    screen.getByRole('button', { name: enterprise.inbox.approveOne }),
  ).toBeVisible();
});

it('never presents a mixed order as a single stock or price even from a legacy response', async () => {
  const items = [1, 2].map((lineCount) => ({
    id: String(lineCount),
    code: 'PR-' + lineCount,
    title: 'Order ' + lineCount,
    domain: 'pr',
    detailUrl: '/',
    companyName: 'Plant',
    context: {
      lineCount,
      onHandQty: lineCount === 2 ? '8.90' : '8.00',
      lastPoUnitPrice: '3.50',
    },
  }));
  await renderInbox('/inbox?tab=approvals', ({ path }) => {
    if (path === 'approvals/pending')
      return { data: { total: 2, items, countsByDomain: { pr: 2 } } };
  });
  expect(await screen.findByText(/8\.00/)).toBeVisible();
  expect(screen.queryByText(/8\.90/)).toBeNull();
  expect(screen.getAllByText(/3\.50/)).toHaveLength(1);
});

it('offers only the decisions a preliminary co-signer can actually complete', async () => {
  const task = {
    id: 'step-1',
    domain: 'pr',
    code: 'PRE-1',
    title: 'Inspection kit',
    companyName: 'Plant A',
    detailUrl: '/',
    approveBodyKind: 'demand',
    approveEndpoint: 'pr/approve',
    rejectEndpoint: 'pr/return',
    workflow: {
      needsProxyDecision: true,
      canReturn: false,
      hasNextStage: true,
      currentStageIndex: 0,
      totalStages: 2,
      currentStageName: 'Preliminary check',
    },
  };
  await renderInbox('/inbox?tab=approvals', ({ path }) => {
    if (path === 'approvals/pending')
      return {
        data: {
          items: [
            task,
            { ...task, id: 'step-2', code: 'PRE-2', title: 'Inspection tools' },
          ],
          total: 2,
          countsByDomain: { pr: 2 },
        },
      };
  });
  expect(await screen.findByText(task.title)).toBeVisible();
  expect(
    screen.getAllByRole('button', { name: enterprise.inbox.approveOne })[0],
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: enterprise.inbox.rejectOne }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: task.code }));
  expect(
    screen.getByRole('button', {
      name: enterprise.inbox.batchReject.replace('{{count}}', '0'),
    }),
  ).toBeDisabled();
});
it('keeps handoff on the warehouse document when its business reviewer is fixed', async () => {
  const task = {
    id: 'stock-id',
    domain: 'inbound',
    code: 'WH-11',
    title: 'Bearing return',
    companyName: 'Plant',
    detailUrl: '/',
    approveBodyKind: 'execution',
    approveEndpoint: 'wh/approve',
    rejectEndpoint: 'wh/return',
    workflow: {
      useBusinessHandoff: true,
      currentStageIndex: 0,
      totalStages: 1,
    },
  };
  await renderInbox('/inbox?tab=approvals', ({ path }) => {
    if (path === 'approvals/pending')
      return {
        data: { items: [task], total: 1, countsByDomain: { inbound: 1 } },
      };
  });
  expect(await screen.findByText(task.title)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: enterprise.inbox.transfer }),
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: enterprise.inbox.addSigner }),
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: enterprise.inbox.pushDingtalk }),
  ).toBeNull();
});

it('shows DingTalk nudge only on pending initiated requests, never on pending-me queue', async () => {
  await renderInbox('/inbox?tab=approvals&view=initiated', ({ path }) => {
    if (path === 'approvals/pending') return { data: { total: 0, items: [] } };
    if (path === 'approvals/initiated')
      return {
        data: {
          total: 1,
          items: [
            {
              id: 'init-1',
              entityId: 'pr-1',
              domain: 'pr',
              code: 'PR-100',
              title: 'Bearing order',
              status: 'pending',
              totalStages: 1,
              currentStageIndex: 0,
              currentStageName: 'Review',
              detailUrl: '/functions/procurement/requests/pr-1',
              createdAt: '2026-12-20T08:00:00.000Z',
            },
          ],
        },
      };
  });
  expect(
    await screen.findByRole('button', { name: enterprise.inbox.pushDingtalk }),
  ).toBeVisible();
});
