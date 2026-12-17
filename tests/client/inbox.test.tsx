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

function renderInbox(route = '/inbox', respond?: (request: ApiCall) => unknown) {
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

it.each(['countersign', 'advance', 'approve', 'reject', 'proxy', 'legacy'] as const)(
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
    const view = await renderInbox('/inbox?tab=approvals&domain=period_reopen', (request) => {
      if (request.path === 'approvals/pending') {
        const items = calls.length ? [] : [task];
        return { data: { total: items.length, items, countsByDomain: { period_reopen: items.length } } };
      }
      if (request.method === 'POST' && (request.path.startsWith('approvals/') || request.path === endpoint)) {
        calls.push(request);
        return {
          data: {
            completed: step === 'approve' || step === 'reject' || step === 'legacy',
            stageAdvanced: step === 'advance',
            nextStageName: step === 'advance' ? 'Director' : null,
            status: step === 'reject' ? 'closed' : step === 'approve' || step === 'legacy' ? 'open' : 'reopen_pending',
          },
        };
      }
    });
    const copy = enterprise.inbox;
    const reject = step === 'reject';
    const label = reject ? copy.rejectOne : copy.approveOne;
    fireEvent.click(await screen.findByRole('button', { name: label }));
    if (reject) {
      fireEvent.change(await screen.findByPlaceholderText(copy.rejectReasonPlaceholder), {
        target: { value: 'Required document missing' },
      });
      fireEvent.click(screen.getByRole('button', { name: copy.confirmReject }));
    }
    await waitFor(() => expect(view.toasts()).toHaveLength(1));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      path: step === 'proxy' ? 'approvals/proxy-decision' : endpoint,
      method: 'POST',
      json: {
        decision: reject ? 'reject' : 'approve',
        ...(step === 'legacy' ? {} : { expectedStageIndex: task.workflow.currentStageIndex }),
      },
    });
    if (step === 'legacy') expect(calls[0]?.json).not.toHaveProperty('expectedStageIndex');
    const title = {
      countersign: copy.reopenCountersigned,
      proxy: copy.reopenCountersigned,
      advance: copy.stageAdvanced.replace('{{stage}}', 'Director'),
      approve: copy.approvedDone,
      legacy: copy.approvedDone,
      reject: copy.rejectedDone,
    }[step];
    expect(view.toasts()[0]).toMatchObject({ type: 'success', title });
    await waitFor(() => expect(screen.queryByText(task.title)).not.toBeInTheDocument());
  },
);
