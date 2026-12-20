import { apiClientToken } from '@nocobase/app-client';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import packageMetadata from '../../package.json' with { type: 'json' };
import en from '../../client/locales/en-US.js';
import Weighbills from '../../client/pages/production/weighbills.js';
import Finance from '../../client/pages/finance/index.js';

async function renderHandoff(mode: 'intake' | 'settle', warehouseOnly = false) {
  const writes: unknown[] = [];
  const requests: string[] = [];
  const record = {
    id: 'record',
    subjectId: 'company',
    businessDate: '2026-12-16',
    amount: '1400.00',
    sourceChannel: 'device',
    plateNo: 'TEST01',
    netTons: '30',
    dryTons: '25',
    moisturePct: '15',
    status: 'recorded',
    weighbillNo: 'WBD-TEST',
    sourceName: 'Facility A',
    settlementMode: 'disposal_fee',
  };
  const view = await renderWithApp(
    <AuthenticationProvider>
      <QueryClientProvider client={new QueryClient()}>
        {mode === 'intake' ? <Weighbills /> : <Finance />}
      </QueryClientProvider>
    </AuthenticationProvider>,
    {
      route:
        '/functions/' +
        (mode === 'intake' ? 'production/weighbills' : 'finance') +
        '?subjectId=company',
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      services: (app) => {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({ data: null }),
        });
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
      fetch: answerApi((request) => {
        requests.push(request.path);
        if (request.path === 'authorization/permissions')
          return {
            data: {
              unrestricted: !warehouseOnly,
              permissions: warehouseOnly
                ? [
                    {
                      resource: {
                        type: 'composite',
                        id: 'warehouse.documents',
                      },
                      actions: ['create'],
                    },
                  ]
                : [],
            },
          };
        if (request.path === 'page-field-visibility/effective')
          return { data: { configured: false, visible: [], writable: [] } };
        if (request.path === 'slag/weighbills') {
          const row = writes.length
            ? {
                ...record,
                stockDocumentId: 'receipt',
                stockDocumentStatus: 'draft',
              }
            : record;
          return { data: { items: [row] } };
        }
        if (request.path === 'finance/payables') {
          const row = {
            ...record,
            payableNo: 'FIN-TEST',
            sourceType: 'slag_weighbill',
            direction: 'receivable',
            counterpartyName: record.sourceName,
            status: 'partial',
            paidAmount: '100.00',
          };
          return { data: { items: [row] } };
        }
        if (request.method === 'POST') {
          writes.push(request.json);
          return { data: record };
        }
        if (['finance/summary', 'finance/analytics'].includes(request.path))
          return { data: null };
        return { data: { items: [] } };
      }),
    },
  );
  return { view, writes, requests };
}

it('labels a pending device draft and replaces its action after handoff', async () => {
  const { view, writes, requests } = await renderHandoff('intake');
  const ui = en.production.weighbillUi;
  try {
    await screen.findByText(ui.awaitingInboundDraft);
    const action = await screen.findByRole('button', {
      name: ui.actionInboundDraft,
    });
    await waitFor(() =>
      expect(requests).toEqual(
        expect.arrayContaining([
          'slag/options',
          'slag/source-prices',
          'slag/weighbills/plate-defaults',
        ]),
      ),
    );
    await userEvent.click(action);
    await screen.findByText(ui.inboundDraftBadge);
    expect(screen.queryByText(ui.awaitingInboundDraft)).toBeNull();
    expect(writes).toHaveLength(1);
  } finally {
    view.unmount();
  }
});

it('keeps trends collapsed for the settlement operator until explicitly expanded', async () => {
  const { view } = await renderHandoff('settle');
  try {
    await screen.findByRole('button', { name: en.finance.center.actionSettle });
    const trend = screen.getByRole('button', { name: en.handoff.trend });
    expect(trend.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(trend);
    expect(trend.getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(trend);
    expect(trend.getAttribute('aria-expanded')).toBe('false');
  } finally {
    view.unmount();
  }
});

it('sends the amount seen before confirming a partial settlement', async () => {
  const { view, writes } = await renderHandoff('settle');
  const copy = en.finance.center;
  try {
    await userEvent.click(
      await screen.findByRole('button', { name: copy.actionSettle }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: copy.confirmSettle }),
    );
    await waitFor(() =>
      expect(writes).toEqual([
        expect.objectContaining({ expectedPaidAmount: '100.00', amount: 1300 }),
      ]),
    );
  } finally {
    view.unmount();
  }
});

it('submits a settlement only once when a second submit arrives before rendering', async () => {
  const { view, writes } = await renderHandoff('settle');
  const copy = en.finance.center;
  try {
    await userEvent.click(
      await screen.findByRole('button', { name: copy.actionSettle }),
    );
    const confirm = await screen.findByRole('button', {
      name: copy.confirmSettle,
    });
    const form = confirm.closest('form')!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: copy.confirmSettle }),
      ).toBeNull(),
    );
    expect(writes).toEqual([
      expect.objectContaining({ expectedPaidAmount: '100.00', amount: 1300 }),
    ]);
  } finally {
    view.unmount();
  }
});

it('describes the warehouse handoff without claiming approval permission', async () => {
  const { view, requests } = await renderHandoff('intake', true);
  try {
    expect(
      await screen.findByText(en.production.weighbillUi.warehouseHint),
    ).toBeVisible();
    expect(screen.queryByText(en.common.readOnlyApprove)).toBeNull();
    expect(screen.queryByText(en.production.weighbillUi.newBtn)).toBeNull();
    expect(requests.filter((path) => path.startsWith('slag/'))).toEqual([
      'slag/weighbills',
    ]);
    expect(
      screen.getByText(en.production.weighbillUi.actionInboundDraft),
    ).toBeVisible();
  } finally {
    view.unmount();
  }
});
