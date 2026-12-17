import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import packageMetadata from '../../package.json' with { type: 'json' };
import en from '../../client/locales/en-US.js';
import type { ShiftReport } from '../../client/pages/production/model.js';
import { ShiftBalance } from '../../client/pages/production/shift-balance.js';
import { ShiftAttendance } from '../../client/pages/production/shift-attendance.js';

const copy = en.production.massBalance;
const measurements = {
  feedWater: '7',
  outputWater: '0.7',
  wipChange: '1.5',
  other: '0.5',
  evidence: 'Test records',
};

async function renderBalance(
  mode: 'entry' | 'review' | 'read',
  unexplained?: string,
  canReview = true,
) {
  const calls: unknown[] = [];
  const row = {
    id: 'sample',
    version: 2,
    status: 'confirmed',
    processedQuantity: '50',
    metalQuantity: '5.7',
    sandQuantity: '36',
    materials: [
      { role: 'auxiliary', skuName: 'Reagent', unit: 't', quantity: '0.1' },
    ],
    balance: {
      status: unexplained ? 'pending' : 'open',
      unexplained: unexplained ?? null,
    },
    canReviewBalance: canReview,
    balanceHistory: unexplained
      ? [
          {
            ...measurements,
            action: 'submit',
            actorName: 'Shift lead',
            recordedAt: '2026-12-16T00:00:00Z',
            version: 1,
            wetGap: '8.3',
            dryFeed: '43',
            dryOutput: '41',
            unexplained,
          },
        ]
      : [],
  } as ShiftReport;
  await renderWithApp(
    <QueryClientProvider client={new QueryClient()}>
      <ShiftBalance row={row} mode={mode} />
    </QueryClientProvider>,
    {
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      fetch: answerApi((request) => {
        if (
          request.method === 'POST' &&
          request.path === 'production/shift-reports/sample/balance'
        ) {
          calls.push(request.json);
          return { data: { version: 3 } };
        }
        return new Response(null, { status: 404 });
      }),
    },
  );
  return { calls, user: userEvent.setup() };
}

it('previews dry mass without counting auxiliary stock and sends only evidence and measurements', async () => {
  const { calls, user } = await renderBalance('entry');
  const submit = screen.getByRole('button', { name: copy.submit });
  expect(submit).toBeDisabled();
  expect(screen.getByText('Wet mass difference 8.3 t')).toBeVisible();
  expect(screen.getByText(/Reagent 0.1 t/)).toBeVisible();
  for (const field of [
    'feedWater',
    'outputWater',
    'wipChange',
    'other',
    'evidence',
  ] as const)
    await user.type(screen.getByLabelText(copy[field]), measurements[field]);
  expect(screen.getByText('Unexplained 0 t')).toBeVisible();
  expect(submit).toBeEnabled();
  const water = screen.getByLabelText(copy.feedWater);
  await user.type(water, '0');
  expect(screen.getByRole('alert')).toHaveTextContent(copy.invalid);
  expect(submit).toBeDisabled();
  await user.clear(water);
  await user.type(water, '7');
  await user.click(submit);
  await waitFor(() =>
    expect(calls).toEqual([{ ...measurements, version: 2, action: 'submit' }]),
  );
});

it('requires a review comment and only permits returning an outstanding balance', async () => {
  const { calls, user } = await renderBalance('review', '0.000001');
  const sendBack = screen.getByRole('button', { name: copy.action.return });
  expect(sendBack).toBeDisabled();
  await user.type(screen.getByLabelText(copy.comment), 'Check scale');
  expect(
    screen.getByRole('button', { name: copy.action.approve }),
  ).toBeDisabled();
  await user.click(sendBack);
  await waitFor(() =>
    expect(calls).toEqual([
      { version: 2, action: 'return', comment: 'Check scale' },
    ]),
  );
});

it('shows the evidence without providing self review controls', async () => {
  await renderBalance('review', '0', false);
  expect(screen.getByText(copy.self)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});

it('adds only missing attendance with an explicit status, evidence and a reason for absence', async () => {
  const calls: unknown[] = [];
  const row = {
    personName: 'Worker',
    personId: 'missing',
    positionId: 'role',
    positionName: 'Operator',
    status: 'unrecorded' as const,
    id: '',
    absenceReason: null,
    overtimeMinutes: 0,
    overtimeContent: null,
  };
  const report = { id: 'sample', status: 'confirmed' } as ShiftReport;
  await renderWithApp(
    <QueryClientProvider client={new QueryClient()}>
      <ShiftAttendance
        report={report}
        rows={[
          row,
          {
            ...row,
            personId: 'already',
            status: 'present',
            personName: 'Recorded',
          },
        ]}
        canAdd
        showReason
        showStatus
      />
    </QueryClientProvider>,
    {
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      fetch: answerApi((request) => {
        if (
          request.method === 'POST' &&
          request.path === 'production/shift-reports/sample/attendance'
        ) {
          calls.push(request.json);
          return { data: { count: 1 } };
        }
        return new Response(null, { status: 404 });
      }),
    },
  );
  const user = userEvent.setup();
  const submit = screen.getByRole('button', {
    name: en.production.supplement.add,
  });
  expect(screen.getAllByRole('combobox')).toHaveLength(1);
  expect(submit).toBeDisabled();
  await user.selectOptions(screen.getByRole('combobox'), 'absent');
  await user.type(
    screen.getByLabelText(en.production.supplement.evidence),
    'Test register',
  );
  expect(submit).toBeDisabled();
  await user.type(
    screen.getByLabelText(en.production.absenceReason + ' · Worker'),
    'Test reason',
  );
  await user.click(submit);
  await waitFor(() =>
    expect(calls).toEqual([
      {
        evidence: 'Test register',
        records: [
          {
            personId: 'missing',
            positionId: 'role',
            status: 'absent',
            absenceReason: 'Test reason',
          },
        ],
      },
    ]),
  );
});
