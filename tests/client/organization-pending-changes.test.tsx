import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { OrganizationPendingChanges } from '../../client/pages/organization/pending-changes.js';
import { org } from '../../client/locales/organization-en.js';

const namespace = '@nocobase/test-organization-pending';

it('shows failed schedules without offering cancellation or approval and keeps live actions available', async () => {
  const rows = [
    ['failed', 'ORG_CYCLE'],
    ['failed', 'internal diagnostic'],
    ['awaiting_approval', null],
    ['pending', null],
  ].map(([status, errorReason], i) => ({
    id: String(i),
    status,
    errorReason,
    operation: 'update',
    effectiveFrom: '2027-01-01',
    payload: { notes: 'Change ' + i },
  }));
  await renderWithApp(
    <OrganizationPendingChanges
      kind='units'
      recordId='unit'
      canWrite
      canApprove
    />,
    {
      namespace,
      namespaces: {
        [namespace]: { 'en-US': async () => ({ default: { org } }) },
      },
      fetch: answerApi(({ path }) =>
        path === 'organization/pending'
          ? { rows, total: rows.length }
          : { data: { unrestricted: true, permissions: [] } },
      ),
    },
  );
  const [cycle, unexpected, awaiting, approved] =
    await screen.findAllByRole('listitem');
  for (const item of [cycle!, unexpected!]) {
    expect(item).toHaveTextContent(org.pending.failed);
    expect(item).not.toHaveTextContent(org.pending.ready);
    expect(within(item).queryByRole('button')).not.toBeInTheDocument();
  }
  expect(cycle).toHaveTextContent(org.errors.ORG_CYCLE);
  expect(unexpected).not.toHaveTextContent('internal diagnostic');
  expect(awaiting).toHaveTextContent(org.pending.awaitingApproval);
  expect(
    within(awaiting!).getByRole('button', { name: org.pending.approve }),
  ).toBeEnabled();
  expect(
    within(awaiting!).getByRole('button', { name: org.pending.cancel }),
  ).toBeEnabled();
  expect(approved).toHaveTextContent(org.pending.ready);
  expect(
    within(approved!).getByRole('button', { name: org.pending.cancel }),
  ).toBeEnabled();
  expect(
    within(approved!).queryByRole('button', { name: org.pending.approve }),
  ).not.toBeInTheDocument();
});
