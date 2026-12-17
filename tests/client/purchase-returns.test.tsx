import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import packageMetadata from '../../package.json' with { type: 'json' };
import en from '../../client/locales/en-US.js';
import { PurchaseReturnDialog } from '../../client/pages/finance/purchase-returns.js';

const copy = en.finance.returns;
async function showDialog(
  mode: 'paid' | 'partial' | 'readonly' | 'lost' | 'unconfirmed',
) {
  const calls: Record<string, string>[] = [];
  const refresh = vi.fn();
  await renderWithApp(
    <QueryClientProvider client={new QueryClient()}>
      <PurchaseReturnDialog
        subjectId='company'
        canManage={mode !== 'readonly'}
        close={() => {}}
        refresh={refresh}
      />
    </QueryClientProvider>,
    {
      route: '/finance',
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      fetch: answerApi((request) => {
        if (request.path !== 'finance/purchaseReturns')
          return new Response(null, { status: 404 });
        if (request.method === 'POST') {
          calls.push(request.json as Record<string, string>);
          return mode === 'lost' || mode === 'unconfirmed'
            ? new Response(null, { status: 502 })
            : { data: { replayed: false } };
        }
        const current = mode === 'unconfirmed' ? undefined : calls[0];
        return {
          data: {
            items: [
              {
                id: 'ret',
                date: '2025-04-01',
                code: 'RET-01',
                receiptNo: 'RC-01',
                orderNo: 'PO-01',
                supplier: 'Supplier',
                payableNo: 'AP-01',
                payableId: 'original',
                originalAmount: '12000.00',
                paidAmount: '12000.00',
                outstanding: '0.00',
                issue: '',
                total: '1200.00',
                due: current ? '0.00' : calls.length ? '600.00' : '1200.00',
                handled: current ? '1200.00' : '0.00',
                reduce: mode === 'partial' ? '100.00' : '0.00',
                options: [
                  {
                    id: 'target',
                    no: 'AP-2',
                    date: '2025-04-03',
                    balance: '800.00',
                  },
                  {
                    id: 'small',
                    no: 'AP-3',
                    date: '2025-04-03',
                    balance: '200.00',
                  },
                ],
                history: current
                  ? [
                      {
                        id: 'reg',
                        method: current.method,
                        amount: current.amount,
                        date: current.businessDate,
                        evidence: current.evidence,
                        targetNo: '',
                      },
                    ]
                  : [],
              },
            ],
          },
        };
      }),
    },
  );
  await screen.findByText(copy.voucherReview);
  return { user: userEvent.setup(), calls, refresh };
}

it('checks the selected offset limit and requires evidence', async () => {
  const { user, calls } = await showDialog('paid');
  expect(screen.getByLabelText(/Amount \(up/)).toHaveValue('1200.00');
  await user.selectOptions(screen.getByLabelText(copy.method), 'offset');
  const submit = screen.getByRole('button', { name: copy.offset });
  expect(submit).toBeDisabled();
  await user.selectOptions(screen.getByLabelText(copy.target), 'target');
  const amount = screen.getByLabelText(/Amount \(up to ¥800/);
  expect(amount).toHaveValue('800.00');
  await user.clear(amount);
  await user.type(amount, '800.01');
  expect(screen.getByRole('alert')).toHaveTextContent(copy.invalid);
  expect(submit).toBeDisabled();
  await user.clear(amount);
  await user.type(amount, '800');
  expect(submit).toBeDisabled();
  await user.type(screen.getByLabelText(copy.evidence), 'SIM-1');
  expect(submit).toBeEnabled();
  await user.selectOptions(screen.getByLabelText(copy.target), 'small');
  expect(amount).toHaveValue('800');
  expect(submit).toBeDisabled();
  await user.clear(amount);
  await user.type(amount, '100');
  await user.selectOptions(screen.getByLabelText(copy.target), 'target');
  expect(amount).toHaveValue('100');
  expect(submit).toBeEnabled();
  expect(calls).toHaveLength(0);
});

it('recovers verified evidence after a lost response without a second POST', async () => {
  const { user, calls, refresh } = await showDialog('lost');
  expect(screen.getByLabelText(/Amount \(up/)).toHaveValue('1200.00');
  await user.type(screen.getByLabelText(copy.evidence), 'SIM-REF');
  await user.click(screen.getByRole('button', { name: copy.refund }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(calls).toEqual([
    expect.objectContaining({
      subjectId: 'company',
      payableId: 'original',
      returnId: 'ret',
      method: 'refund',
      amount: '1200.00',
      evidence: 'SIM-REF',
    }),
  ]);
  expect(await screen.findByText(copy.done)).toBeInTheDocument();
  expect(screen.getByText(/SIM-REF/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: copy.refund })).toBeNull();
});

it('keeps a typed partial amount when a retry reads a new balance', async () => {
  const { user, calls, refresh } = await showDialog('unconfirmed');
  const amount = screen.getByLabelText(/Amount \(up/);
  await user.clear(amount);
  await user.type(amount, '125.50');
  await user.type(screen.getByLabelText(copy.evidence), 'SIM-RETRY');
  await user.click(screen.getByRole('button', { name: copy.refund }));
  expect(await screen.findByLabelText(/Amount \(up to ¥600/)).toHaveValue(
    '125.50',
  );
  expect(screen.getByLabelText(copy.evidence)).toHaveValue('SIM-RETRY');
  expect(refresh).not.toHaveBeenCalled();
  expect(calls).toHaveLength(1);
});

it('only offers reduction against a partially paid purchase', async () => {
  await showDialog('partial');
  expect(screen.getByLabelText(/Amount \(up/)).toHaveValue('100.00');
  expect(screen.getByLabelText(copy.method)).toBeDisabled();
  expect(screen.getByRole('button', { name: copy.reduce })).toBeDisabled();
  expect(screen.queryByRole('button', { name: copy.refund })).toBeNull();
});

it('shows the pending voucher and balances without write controls to readers', async () => {
  await showDialog('readonly');
  expect(screen.getByText(/Receipt RC-01/)).toBeInTheDocument();
  expect(screen.getByText(/Original AP ¥12000.00/)).toBeInTheDocument();
  expect(screen.queryByLabelText(copy.evidence)).toBeNull();
});
