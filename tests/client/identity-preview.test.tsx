import { answerApi } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import en from '../../client/locales/en-US.js';
import IdentityPreview from '../../client/pages/settings/identity-preview.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

it('inspects field restrictions and defaults without borrowing an employee identity', async () => {
  const user = userEvent.setup();
  const writes: string[] = [];
  const strings = en.enterprise.rolePreview;
  const roles = [
    {
      key: 'standard',
      title: 'Standard',
      pageIds: ['home'],
      denyByDefault: false,
      hiddenFields: [],
    },
    {
      key: 'restricted',
      title: 'Restricted',
      pageIds: ['production-report'],
      denyByDefault: true,
      hiddenFields: [
        {
          resource: 'production.report.material',
          field: 'bookQuantity',
          access: 'hidden',
        },
        { resource: 'material', field: 'code', access: 'visible' },
      ],
    },
  ];
  await renderSettingsClient(<IdentityPreview />, {
    namespace: packageMetadata.name,
    namespaces: { [packageMetadata.name]: en },
    route: '/settings/identity-preview',
    fetch: answerApi(({ method, path }) => {
      if (method !== 'GET') writes.push(path);
      if (path === 'identity-preview/current')
        return { data: { active: false } };
      if (path === 'identity-preview/employees')
        return { data: { employees: [] } };
      if (path === 'identity-preview/role-diagnostics')
        return { data: { roles } };
      throw new Error('Unexpected identity preview request');
    }),
  });
  const picker = await screen.findByRole('combobox', {
    name: strings.selectRole,
  });
  expect(screen.getByText(strings.noHiddenFields)).toBeVisible();
  expect(screen.queryByText(strings.denyByDefault)).toBeNull();
  await user.selectOptions(picker, 'restricted');
  expect(screen.getByText('production-report')).toBeVisible();
  expect(screen.getByText(strings.denyByDefault)).toBeVisible();
  expect(
    screen.getByText('production.report.material.bookQuantity'),
  ).toBeVisible();
  expect(screen.getByText(strings.fieldAccessHidden)).toBeVisible();
  expect(screen.getByText(strings.fieldAccessReadonly)).toBeVisible();
  await user.selectOptions(picker, 'standard');
  expect(screen.queryByText(strings.denyByDefault)).toBeNull();
  expect(screen.queryByText('production-report')).toBeNull();
  expect(writes).toEqual([]);
});
