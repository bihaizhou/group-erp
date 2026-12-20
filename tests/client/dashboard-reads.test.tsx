import { useState } from 'react';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { usePageFieldVisibility } from '../../client/components/page-field-visibility.js';
import {
  useDashboardList,
  useDashboardRefresh,
} from '../../client/components/module-dashboard/queries.js';
import { renderSettingsClient } from '../helpers/settings-client.js';

function Fields({ source }: { source: string }) {
  const access = usePageFieldVisibility('warehouse-inbounds-new', source);
  return (
    <output>
      {access.loading
        ? 'pending'
        : access.visible('doc', 'cost')
          ? 'visible'
          : 'hidden'}
    </output>
  );
}
function Body() {
  const [show, setShow] = useState(true);
  const [extra, setExtra] = useState(true);
  return (
    <>
      <button onClick={() => setShow(!show)}>switch</button>
      <button onClick={() => setExtra(!extra)}>line</button>
      {show && <Fields source='warehouse-inbounds' />}
      {show && extra && <Fields source='warehouse-inbounds' />}
      <Fields source='warehouse-outbounds' />
    </>
  );
}

async function renderPage(
  element: React.ReactElement,
  fetch: ReturnType<typeof answerApi>,
) {
  let auth!: AuthorizationClient;
  const cache = new QueryClient();
  await renderSettingsClient(
    <QueryClientProvider client={cache}>{element}</QueryClientProvider>,
    {
      services: (app) => {
        auth = new AuthorizationClient(app.container.resolve(apiClientToken));
        app.container.instance(authorizationClientToken, auth);
      },
      fetch,
    },
  );
  return { auth, cache };
}

it('shares a mounted form and line lookup, separates fallbacks and refreshes after permissions change', async () => {
  let calls = 0;
  let visible = false;
  const { auth } = await renderPage(
    <Body />,
    answerApi(() => {
      calls++;
      return {
        data: {
          configured: true,
          fields: [
            { resource: 'doc', field: 'cost', visible, writable: false },
          ],
        },
      };
    }),
  );
  await waitFor(() => expect(screen.getAllByText('hidden')).toHaveLength(3));
  expect(calls).toBe(2);
  visible = true;
  act(() => auth.invalidate());
  await waitFor(() => expect(screen.getAllByText('visible')).toHaveLength(3));
  expect(calls).toBe(4);
  await userEvent.click(screen.getByText('switch'));
  await userEvent.click(screen.getByText('switch'));
  await waitFor(() => expect(screen.getAllByText('visible')).toHaveLength(3));
  expect(calls).toBe(5);
});

it('keeps an in-flight read for remaining consumers and cancels after the last one leaves', async () => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { cache } = await renderPage(
    <Body />,
    answerApi(async () => {
      await hold;
      return { data: { configured: false } };
    }),
  );
  const pending = () => cache.isFetching({ queryKey: ['pageFieldVisibility'] });
  await waitFor(() => expect(pending()).toBe(2));
  await userEvent.click(screen.getByText('line'));
  expect(pending()).toBe(2);
  await userEvent.click(screen.getByText('switch'));
  await waitFor(() => expect(pending()).toBe(1));
  release();
  await waitFor(() => expect(pending()).toBe(0));
});

function Card({ shape }: { shape: 'flat' | 'nested' }) {
  const list = useDashboardList<{ name: string }>(
    'test',
    'recent',
    'sales/orders',
    { subjectId: 'co' },
    true,
    shape,
  );
  const { refresh } = useDashboardRefresh();
  return (
    <button onClick={refresh}>
      {list.total} {list.data?.[0]?.name}
    </button>
  );
}
it.each(['flat', 'nested'] as const)(
  'uses the %s list total and refreshes records and count together',
  async (shape) => {
    let calls = 0;
    await renderPage(
      <Card shape={shape} />,
      answerApi(() => {
        const total = 100 + ++calls;
        const page = { data: [{ name: 'Order' + calls }], meta: { total } };
        return shape === 'flat' ? page : { data: page };
      }),
    );
    await userEvent.click(await screen.findByText('101 Order1'));
    await screen.findByText('102 Order2');
    expect(calls).toBe(2);
  },
);
