import '@testing-library/jest-dom/vitest';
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
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import packageMetadata from '../../package.json' with { type: 'json' };
import en from '../../client/locales/en-US.js';
import ReceivablesPage from '../../client/pages/execution/receivables.js';

const copy = en.execution.receivables;
type Payment = {
  amount: string;
  method: string;
  reference: string;
  paidAt: string;
  requestKey: string;
};

type PaymentScenario = 'registered' | 'lost' | 'unconfirmed';

async function renderLedger(
  mode: PaymentScenario,
  access?: 'finance' | 'sales' | 'pageOnly',
) {
  const calls: Payment[] = [];
  const client = new QueryClient(),
    edits: unknown[] = [];
  let version = 1;
  const path = 'sales/receivables/receivable';
  const history =
    mode === 'registered'
      ? [
          {
            id: 'original-1',
            reference: 'BANK-001',
            amount: '200',
            paidAt: '2026-12-16',
            method: 'bank_transfer',
          },
        ]
      : [];
  const view = await renderWithApp(
    <AuthenticationProvider>
      <QueryClientProvider client={client}>
        <ReceivablesPage />
      </QueryClientProvider>
    </AuthenticationProvider>,
    {
      route: '/functions/sales/receivables?subjectId=company&id=receivable',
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
        if (request.path === 'authorization/permissions')
          return {
            data: {
              unrestricted: !access,
              permissions: [
                {
                  resource: { type: 'settings', id: 'finance' },
                  actions: ['manage'],
                },
                ...(access === 'pageOnly' || access === 'sales'
                  ? [
                      {
                        resource: { type: 'page', id: 'sales-orders' },
                        actions: ['access'],
                      },
                    ]
                  : []),
                ...(access === 'sales'
                  ? [
                      {
                        resource: { type: 'composite', id: 'sales.orders' },
                        actions: ['read'],
                      },
                    ]
                  : []),
              ],
            },
          };
        if (request.path === 'page-field-visibility/effective')
          return { data: { configured: false, visible: [], writable: [] } };
        if (request.path === path && request.method === 'PATCH') {
          edits.push(request.json);
          return { data: {} };
        }
        const row = {
          version,
          invoiceReference: version > 1 ? 'OTHER' : null,
          id: 'receivable',
          orderId: 'order',
          order: { code: 'SO-100' },
          documentId: 'shipment',
          document: { code: 'WH-100' },
          customer: { name: 'Customer' },
          status: history.length ? 'partially_paid' : 'open',
          priced: true,
          amount: '600',
          paidAmount: history.length ? '200' : '0',
          outstanding: history.length ? '400' : '600',
          currency: 'CNY',
        };
        if (request.method === 'GET' && request.path === 'sales/receivables')
          return { data: [row], meta: { total: 1 } };
        if (request.method === 'GET' && request.path === path)
          return { data: { ...row, payments: [...history] } };
        if (request.method === 'POST' && request.path === path + '/payments') {
          const input = request.json as Payment;
          calls.push(input);
          if (mode === 'lost' || calls.length > 1)
            history.push({ ...input, amount: '200', id: 'payment-id' });
          if (calls.length > 1)
            return { data: { replayed: false, payment: history[0] } };
          return new Response(null, { status: 502 });
        }
        return new Response(null, { status: 404 });
      }),
    },
  );
  const user = userEvent.setup();
  const register = await screen.findByRole('button', {
    name: copy.registerPayment,
  });
  await waitFor(() => expect(register).toBeEnabled());
  return {
    user,
    register,
    calls,
    view,
    edits,
    refresh: async () => {
      version++;
      await client.refetchQueries();
    },
  };
}

async function renderCollections(mode: PaymentScenario) {
  const { user, register, calls, view } = await renderLedger(mode);
  await user.click(register);
  const dialog = within(
    await screen.findByRole('dialog', { name: copy.registerPayment }),
  );
  const save = dialog.getByRole('button', { name: en.execution.save });
  const reference = dialog.getByLabelText(copy.reference, { exact: false });
  const amount = dialog.getByLabelText(copy.paymentAmount);
  await user.clear(amount);
  await user.type(amount, '200.00');
  return { user, calls, view, dialog, save, reference };
}

it.each(['finance', 'sales', 'pageOnly'] as const)(
  'only links to readable source ledgers (%s)',
  async (access) => {
    const { calls } = await renderLedger('registered', access);
    const details = within(
      screen.getByRole('dialog', { name: copy.detailTitle }),
    );
    expect(details.getByText('WH-100').closest('a')).toBeNull();
    expect(
      document.querySelector('a[href*="/warehouse/outbounds/"]'),
    ).toBeNull();
    if (access === 'sales')
      expect(
        await details.findByRole('link', { name: 'SO-100' }),
      ).toHaveAttribute(
        'href',
        '/functions/sales/orders/order?subjectId=company',
      );
    else expect(details.getByText('SO-100').closest('a')).toBeNull();
    expect(calls).toHaveLength(0);
  },
);

it('requires a receipt, shows the original after reload and allows a separate same-value receipt', async () => {
  const { user, calls, dialog, save, reference } =
    await renderCollections('registered');
  expect(save).toBeDisabled();
  await user.type(reference, ' ｂａｎｋ-0 01 ');
  expect(dialog.getByRole('alert')).toHaveTextContent('original-1');
  expect(save).toBeDisabled();
  await user.clear(reference);
  await user.type(reference, 'BANK-002');
  expect(save).toBeEnabled();
  expect(calls).toHaveLength(0);
});

it('recovers a committed receipt after a lost response without posting twice', async () => {
  const { user, calls, view, save, reference } =
    await renderCollections('lost');
  await user.type(reference, 'BANK-003');
  await user.click(save);
  await waitFor(() =>
    expect(view.toasts()).toContainEqual(
      expect.objectContaining({
        title: copy.recovered,
        description: expect.stringContaining('payment-id'),
      }),
    ),
  );
  const details = within(
    await screen.findByRole('dialog', { name: copy.detailTitle }),
  );
  expect(await details.findAllByText(/Receipt ID payment-id/)).toHaveLength(2);
  expect(calls).toHaveLength(1);
});

it('keeps the original values and key for a manual retry if the server has no receipt', async () => {
  const { user, calls, view, dialog, save, reference } =
    await renderCollections('unconfirmed');
  await user.type(reference, 'BANK-004');
  await user.click(save);
  expect(await dialog.findByText(en.handoff.retryPayment)).toBeVisible();
  expect(view.toasts()).toHaveLength(0);
  expect(reference).toHaveValue('BANK-004');
  await user.click(save);
  await waitFor(() =>
    expect(view.toasts()).toContainEqual(
      expect.objectContaining({ title: copy.saved }),
    ),
  );
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
  expect(calls[0].requestKey).toBeTruthy();
});

it('uses the version the accountant saw even if the cache refreshes while editing', async () => {
  const { user, edits, refresh } = await renderLedger('registered');
  await user.click(screen.getByRole('button', { name: copy.editDueDate }));
  const dialog = within(
    await screen.findByRole('dialog', { name: copy.editDueDateTitle }),
  );
  const input = dialog.getByLabelText(copy.invoiceReference);
  await user.type(input, 'INV-100');
  await act(refresh);
  expect(input).toHaveValue('INV-100');
  await user.click(dialog.getByRole('button', { name: en.execution.save }));
  await waitFor(() =>
    expect(edits).toEqual([
      expect.objectContaining({ invoiceReference: 'INV-100', version: 1 }),
    ]),
  );
});
