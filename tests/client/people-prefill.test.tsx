import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderSettingsClient } from '../helpers/settings-client.js';
import enUS from '../../client/locales/en-US.js';
import PeopleFormPage from '../../client/pages/people/form.js';

vi.mock('@nocobase/app-plugin-authorization/client', async (original) => ({
  ...(await original<
    typeof import('@nocobase/app-plugin-authorization/client')
  >()),
  useAuthorizationRevision: () => 0,
  useCan: () => ({ can: true, isPending: false }),
}));

it('waits for the linked employee on first open and preserves entered data on later refreshes', async () => {
  const namespace = '@nocobase/test-people-prefill';
  const cache = new QueryClient();
  const queryKey = ['people-options', 'changes'];
  cache.setQueryData(queryKey, { data: { employees: { rows: [] } } });
  let ready!: () => void;
  let refreshing = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const employee = {
    id: 'e1',
    name: 'Taylor',
    code: 'E1',
    subjectId: 's1',
    status: 'active',
  };
  const company = { id: 's1', name: 'Plant', code: 'S1', status: 'active' };
  await renderSettingsClient(
    <QueryClientProvider client={cache}>
      <PeopleFormPage />
    </QueryClientProvider>,
    {
      route: '/functions/personnel/changes/new?personId=e1',
      namespace,
      namespaces: { [namespace]: { 'en-US': async () => ({ default: enUS }) } },
      fetch: answerApi(async ({ path }) => {
        if (path === 'people/options') {
          await refreshing;
          return {
            data: {
              employees: { rows: [employee] },
              orgSubjects: { rows: [company] },
            },
          };
        }
        if (path === 'people/changes/approval-preview')
          return { data: { stages: [] } };
        return { data: { fields: [], configured: false } };
      }),
    },
  );
  await waitFor(() => expect(cache.isFetching({ queryKey })).toBe(1));
  expect(document.getElementById('people-form')).toBeNull();
  ready();
  const name = await screen.findByDisplayValue(/Taylor/);
  expect(document.getElementById('people-field-personId')).toHaveTextContent(
    'Taylor',
  );
  expect(
    document.getElementById('people-field-targetSubjectId'),
  ).toHaveTextContent('Plant');
  fireEvent.change(name, { target: { value: 'Custom entry' } });
  refreshing = new Promise<void>((resolve) => {
    ready = resolve;
  });
  act(() => {
    void cache.invalidateQueries({ queryKey });
  });
  await waitFor(() => expect(cache.isFetching({ queryKey })).toBe(1));
  expect(screen.getByDisplayValue('Custom entry')).toBeInTheDocument();
  ready();
  await waitFor(() => expect(cache.isFetching({ queryKey })).toBe(0));
  expect(screen.getByDisplayValue('Custom entry')).toBeInTheDocument();
});
