import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import en from '../../client/locales/en-US.js';
import Issues from '../../client/pages/operations/issues.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

const issue = {
  id: 'case',
  subjectId: 'co',
  title: 'Inspect conveyor belt',
  code: 'IS-01',
  status: 'open',
  sourceType: 'other',
  ownerId: 'manager',
  ownerName: 'Manager',
  severity: 'medium',
  dueAt: '2030-01-01',
};

async function mount(failFirst: boolean) {
  let positionLoads = 0;
  await renderSettingsClient(
    <QueryClientProvider client={new QueryClient()}>
      <Issues />
    </QueryClientProvider>,
    {
      route: '/functions/operations/issues?subjectId=co',
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      services: (app) =>
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        ),
      fetch: answerApi(({ path }) => {
        if (path === 'authorization/permissions')
          return { data: { unrestricted: true, permissions: [] } };
        if (path === 'operations/issues')
          return { data: { items: [issue], page: 1, pageSize: 20, total: 1 } };
        if (path === 'operations/options') {
          positionLoads++;
          if (failFirst && positionLoads === 1)
            return new Response(null, { status: 500 });
          return {
            data: {
              positions: [
                { id: 'other', subjectId: 'other', name: 'Excluded' },
                { id: 'worker', subjectId: 'co', name: 'Worker' },
                { id: 'manager', subjectId: 'co', name: 'Manager' },
              ],
            },
          };
        }
        return { data: { configured: false, visible: [], writable: [] } };
      }),
    },
  );
  await screen.findByText(issue.title);
  return () => positionLoads;
}

it('loads issue owners only in the editor and keeps the current assignment', async () => {
  const loads = await mount(false);
  const edit = await screen.findByRole('button', {
    name: en.operations.issueEdit,
  });
  expect(loads()).toBe(0);
  await userEvent.click(edit);
  const dialog = within(await screen.findByRole('dialog'));
  await dialog.findByRole('option', { name: 'Manager' });
  expect(dialog.getByLabelText(en.operations.issueOwner)).toHaveValue(
    'manager',
  );
  expect(dialog.queryByText('Excluded')).toBeNull();
  expect(loads()).toBe(1);
});

it('retries the position lookup in the open form without losing the issue title', async () => {
  const loads = await mount(true);
  await userEvent.click(
    await screen.findByRole('button', { name: en.operations.issueCreate }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  await userEvent.type(
    dialog.getByLabelText(en.operations.issueTitle),
    'Safety cover',
  );
  const retry = await dialog.findByRole('button', {
    name: en.operations.retry,
  });
  expect(dialog.getByLabelText(en.operations.issueOwner)).toBeDisabled();
  await userEvent.click(retry);
  await dialog.findByRole('option', { name: 'Worker' });
  expect(dialog.getByLabelText(en.operations.issueOwner)).toHaveValue('worker');
  expect(dialog.getByLabelText(en.operations.issueTitle)).toHaveValue(
    'Safety cover',
  );
  expect(loads()).toBe(2);
});
