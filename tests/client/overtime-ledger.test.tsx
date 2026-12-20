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
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import packageMetadata from '../../package.json' with { type: 'json' };
import en from '../../client/locales/en-US.js';
import ProductionOvertimePage from '../../client/pages/production/overtime.js';

it('keeps the approval unit and month on retry and never counts a failed read as zero', async () => {
  const user = userEvent.setup();
  let readings = 0;
  const copy = en.production;
  await renderWithApp(
    <AuthenticationProvider>
      <QueryClientProvider client={new QueryClient()}>
        <ProductionOvertimePage />
      </QueryClientProvider>
    </AuthenticationProvider>,
    {
      route:
        '/functions/production/overtime?subjectId=company&unitId=sorting&businessDate=2025-12-28',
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
      fetch: answerApi(({ path }) => {
        if (path === 'authorization/permissions')
          return { data: { unrestricted: true, permissions: [] } };
        if (path === 'page-field-visibility/effective')
          return { data: { configured: false, visible: [], writable: [] } };
        if (path === 'production/options')
          return {
            data: {
              units: [
                { id: 'other', name: 'Assembly', subjectId: 'company' },
                { id: 'sorting', name: 'Sorting', subjectId: 'company' },
              ],
            },
          };
        if (path === 'production/overtime') {
          if (++readings === 1) return new Response(null, { status: 503 });
          return {
            data: {
              records: [
                {
                  id: 'entry',
                  status: 'approved',
                  personName: 'Operator',
                  hours: '2.50',
                  type: 'weekend',
                  compensation: 'comp_off',
                },
              ],
            },
          };
        }
        if (path === 'production/attendance-summary')
          return new Response(null, { status: 503 });
        return new Response(null, { status: 404 });
      }),
    },
  );
  const failure = within(await screen.findByRole('alert'));
  expect(screen.queryByText(copy.overtimeEmpty)).toBeNull();
  expect(screen.queryByText(copy.overtimeListTitle)).toBeNull();
  await user.click(
    failure.getByRole('button', { name: en.enterprise.mobileNav.retry }),
  );
  expect(await screen.findByText(copy.overtimeType_weekend)).toBeVisible();
  expect(screen.getByText(copy.overtimeCompensation_comp_off)).toBeVisible();
  expect(screen.getByDisplayValue('Sorting')).toBeVisible();
  expect(screen.getByDisplayValue('2025-12-28')).toBeVisible();
  expect(readings).toBe(2);
  await user.click(screen.getByRole('tab', { name: copy.overtimeTabSummary }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByDisplayValue('2025-12')).toBeVisible();
  expect(screen.queryByText(copy.attendanceSummaryEmpty)).toBeNull();
  expect(
    screen.getByRole('button', { name: copy.attendanceSummaryExport }),
  ).toBeDisabled();
});
