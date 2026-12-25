import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import en from '../../client/locales/en-US.js';
import MaterialFormPage from '../../client/pages/materials/form.js';
import meta from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

it('saves a complete warehouse address and flags partial addresses before submission', async () => {
  const submissions: unknown[] = [];
  const user = userEvent.setup();
  await renderSettingsClient(
    <QueryClientProvider client={new QueryClient()}>
      <MaterialFormPage kind='warehouses' />
    </QueryClientProvider>,
    {
      route: '/functions/warehouse/settings/warehouses/new',
      namespace: meta.name,
      namespaces: { [meta.name]: en },
      services: (app) => {
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        );
      },
      fetch: answerApi(({ path, method, json }) => {
        if (path === 'authorization/permissions')
          return { data: { unrestricted: true, permissions: [] } };
        if (path === 'page-field-visibility/effective')
          return { data: { configured: false, visible: [], writable: [] } };
        if (path === 'materials/options')
          return {
            data: {
              orgSubjects: {
                rows: [{ id: 'A', name: 'Company', status: 'active' }],
                total: 1,
                truncated: false,
              },
              orgPositions: { rows: [], total: 0, truncated: false },
            },
          };
        if (path === 'materials/warehouses' && method === 'POST') {
          submissions.push(json);
          return { data: { id: 'WH', status: 'active' } };
        }
        return { data: {} };
      }),
    },
  );
  await screen.findByText('Warehouse address');
  await user.type(screen.getByRole('textbox', { name: /^Name/ }), 'Depot');
  await user.type(screen.getByRole('textbox', { name: /Province/ }), 'P');
  const save = screen.getByRole('button', { name: 'Create' });
  await user.click(save);
  expect(
    await screen.findAllByText(en.materials.warehouseAddressRequired),
  ).toHaveLength(3);
  expect(submissions).toHaveLength(0);
  await user.type(screen.getByRole('textbox', { name: /City/ }), 'C');
  await user.type(screen.getByRole('textbox', { name: /District/ }), 'D');
  await user.type(
    screen.getByRole('textbox', { name: /Street and warehouse/ }),
    'Gate 3',
  );
  await user.click(save);
  await waitFor(() => expect(submissions).toHaveLength(1));
  expect(submissions[0]).toMatchObject({
    subjectId: 'A',
    addressProvince: 'P',
    addressCity: 'C',
    addressArea: 'D',
    addressStreet: 'Gate 3',
  });
});
