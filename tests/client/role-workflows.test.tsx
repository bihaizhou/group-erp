import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router';
import { expect, it } from 'vitest';
import { CompanyGate } from '../../client/company/company-gate.js';
import en from '../../client/locales/en-US.js';
import ExecutionList from '../../client/pages/execution/index.js';
import Hazards from '../../client/pages/hse/hazards.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

function CurrentLocation() {
  return <output data-testid='current'>{useLocation().search}</output>;
}

async function mount(
  page: 'orders' | 'gate' | 'hazards',
  actions: string[],
  query = '',
  hazards: object[] = [],
) {
  const route =
    page === 'hazards'
      ? '/functions/hse/hazards'
      : '/functions/procurement/orders';
  const client = new QueryClient();
  await renderSettingsClient(
    <QueryClientProvider client={client}>
      <Routes>
        <Route
          path={route}
          element={
            page === 'gate' ? (
              <CompanyGate endpoint='procurement/orders/companies'>
                <CurrentLocation />
              </CompanyGate>
            ) : page === 'hazards' ? (
              <Hazards />
            ) : (
              <ExecutionList />
            )
          }
        />
      </Routes>
    </QueryClientProvider>,
    {
      route: route + '?' + (page === 'gate' ? query : 'subjectId=co&' + query),
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      services: (app) =>
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        ),
      fetch: answerApi(({ path }) => {
        switch (path) {
          case 'authorization/permissions':
            return {
              data: {
                unrestricted: false,
                permissions: [
                  {
                    resource: { type: 'composite', id: 'procurement.orders' },
                    actions: ['read', ...actions],
                  },
                ],
              },
            };
          case 'procurement/orders/companies':
            return { data: [{ id: 'co', name: 'Plant' }], meta: { total: 1 } };
          case 'account/context':
            return { data: { employeeId: 'emp', defaultCompanyId: 'co' } };
          case 'page-field-visibility/effective':
            return { data: { configured: false, fields: [], visible: [] } };
          case 'hse/options':
            return {
              data: {
                subjects: [{ id: 'co', name: 'Plant' }],
                units: [],
                employees: [],
                permissions: {
                  manage: actions.includes('manage'),
                  approve: actions.includes('approve'),
                  report: actions.includes('report'),
                },
              },
            };
          case 'hse/hazards':
            return {
              data: hazards,
              meta: { total: hazards.length, page: 1, pageSize: 20 },
            };
          default:
            return { data: [], meta: { total: 0, page: 1, pageSize: 20 } };
        }
      }),
    },
  );
}

it.each([
  ['status=draft&warehouseId=w&page=4', 'draft'],
  ['status=pending&subjectId=stale&warehouseId=w', null],
  ['status=pending&reviewSubjectId=stale', null],
] as const)(
  'preserves the shortcut status only for the first company choice %s',
  async (query, status) => {
    await mount('gate', [], query);
    const params = new URLSearchParams(
      (await screen.findByTestId('current')).textContent ?? '',
    );
    expect(params.get('subjectId')).toBe('co');
    expect(params.get('status')).toBe(status);
    expect(params.has('warehouseId')).toBe(false);
    expect(params.has('page')).toBe(false);
  },
);

it.each([
  ['review', en.execution.reviewListHint],
  ['reassign', en.execution.reassignListHint],
  ['read', en.execution.readListHint],
] as const)(
  'gives the %s role a relevant next step on empty order lists',
  async (action, hint) => {
    await mount('orders', [action]);
    expect(await screen.findByText(en.execution.emptyViewHint)).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
    expect(screen.queryByText(en.execution.emptyHint)).toBeNull();
    expect(Boolean(screen.queryByText(en.common.readOnlyView))).toBe(
      action === 'read',
    );
  },
);

it('offers creation only once on an empty list', async () => {
  await mount('orders', ['create']);
  await screen.findByText(en.execution.emptyHint);
  expect(screen.getAllByText(en.execution.create.purchaseOrders)).toHaveLength(
    1,
  );
});

it('offers one way to clear an empty filter and restores the unfiltered list', async () => {
  await mount('orders', ['review'], 'status=pending');
  await screen.findByText(en.execution.noMatches);
  fireEvent.click(
    screen.getByRole('button', { name: en.execution.clearFilters }),
  );
  expect(await screen.findByText(en.execution.emptyViewHint)).toBeTruthy();
});

const hazard = {
  id: 'h',
  subjectId: 'co',
  version: 1,
  level: 'general',
  status: 'verifying',
  description: 'Loose bolts',
  location: 'Line 2',
  rectification: 'New bolts',
  history: [],
};
it('does not transfer staged photographs to the next hazard', async () => {
  await mount('hazards', ['report']);
  const open = () => screen.findByRole('button', { name: en.hse.createHazard });
  fireEvent.click(await open());
  const dialog = await screen.findByRole('dialog');
  const file = new File(['draft'], 'first.png', { type: 'image/png' });
  fireEvent.change(dialog.querySelector('input[type=file]')!, {
    target: { files: [file] },
  });
  expect(await screen.findByText(file.name)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: en.hse.cancel }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(await open());
  expect(
    within(await screen.findByRole('dialog')).queryByText(file.name),
  ).toBeNull();
});

it('asks another approver to verify the current user’s own correction', async () => {
  await mount('hazards', ['manage', 'approve'], '', [
    { ...hazard, rectifiedBy: 'settings-test-user' },
  ]);
  expect(await screen.findByText(en.hse.awaitingOtherVerifier)).toBeTruthy();
  expect(screen.queryByRole('button', { name: en.hse.closeHazard })).toBeNull();
  expect(
    screen.getByRole('button', { name: en.hse.returnHazard }),
  ).toBeTruthy();
});

it('shows the correction in the review dialog and requires a reason for return', async () => {
  await mount('hazards', ['approve'], '', [
    { ...hazard, rectifiedBy: 'other' },
  ]);
  fireEvent.click(
    await screen.findByRole('button', { name: en.hse.returnHazard }),
  );
  const dlg = within(await screen.findByRole('dialog'));
  expect(dlg.getByText(hazard.description)).toBeTruthy();
  expect(dlg.getByText(hazard.rectification)).toBeTruthy();
  const submit = dlg.getByRole('button', {
    name: en.hse.action.return,
  }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.change(dlg.getByLabelText(en.hse.returnReason + ' *'), {
    target: { value: 'Add evidence' },
  });
  expect(submit.disabled).toBe(false);
});

it('keeps the rejection reason with the correction when resubmitting', async () => {
  await mount('hazards', ['manage'], '', [
    {
      ...hazard,
      status: 'rectifying',
      history: [
        { action: 'return', note: 'Add evidence', at: '2026-01-01T10:00:00Z' },
      ],
    },
  ]);
  fireEvent.click(
    await screen.findByRole('button', { name: en.hse.submitRectification }),
  );
  const dlg = within(await screen.findByRole('dialog'));
  expect(dlg.getByText('Add evidence')).toBeTruthy();
  expect(dlg.getByDisplayValue(hazard.rectification)).toBeTruthy();
});

it('updates a suggested due date without overwriting an explicit deadline', async () => {
  await mount('hazards', ['report']);
  fireEvent.click(
    await screen.findByRole('button', { name: en.hse.createHazard }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  const date = dialog.getByLabelText(en.hse.fields.discoveredAt + ' *');
  const due = dialog.getByLabelText(en.hse.fields.dueAt) as HTMLInputElement;
  fireEvent.change(date, { target: { value: '2026-12-19' } });
  expect(due.value).toBe('2026-12-26');
  fireEvent.change(due, { target: { value: '2026-12-28' } });
  fireEvent.change(date, { target: { value: '2026-12-20' } });
  expect(due.value).toBe('2026-12-28');
});
