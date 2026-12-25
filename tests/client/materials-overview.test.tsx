import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import en from '../../client/locales/en-US.js';
import MaterialsOverview from '../../client/pages/materials/overview.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

async function renderDashboard(grants: Record<string, string[]>) {
  const reads: string[] = [];
  await renderSettingsClient(
    <QueryClientProvider client={new QueryClient()}>
      <MaterialsOverview />
    </QueryClientProvider>,
    {
      route: '/functions/warehouse/materials/overview',
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      services: (app) => {
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        );
      },
      fetch: answerApi(({ path, method }) => {
        if (path === 'authorization/permissions')
          return {
            data: {
              unrestricted: false,
              permissions: Object.entries(grants).map(([kind, actions]) => ({
                resource: { type: 'composite', id: `materials.${kind}` },
                actions,
              })),
            },
          };
        reads.push(`${method} ${path}`);
        return {
          meta: {
            total: path === 'materials/catalog' && reads.length > 1 ? 9 : 8,
          },
          data: [
            {
              id: 'material-1',
              code: 'M-01',
              name:
                path === 'materials/requests'
                  ? 'Requested item'
                  : 'Conveyor belt',
              createdAt: '2026-12-16T01:00:00.000Z',
              status: 'active',
              updatedAt: '2026-12-16T01:00:00.000Z',
            },
          ],
        };
      }),
    },
  );
  return reads;
}

it('loads and refreshes the active catalog without any SKU maintenance access', async () => {
  const user = userEvent.setup();
  const reads = await renderDashboard({ catalog: ['read'] });
  expect(await screen.findByText('Conveyor belt')).toBeVisible();
  const count = await screen.findByText('8');
  expect(count).toBeVisible();
  expect(count).toHaveAttribute('data-metric-value');
  const strip = count.closest('[data-metric-strip]');
  expect(strip?.querySelectorAll('[data-metric-value]')).toHaveLength(1);
  expect(strip?.closest('[data-erp-page]')).toHaveClass('performance-board');
  expect(
    screen.getByRole('link', { name: en.materials.catalog }),
  ).toHaveAttribute('href', '/functions/warehouse/materials');
  expect(screen.queryByText(en.dashboard.materials.todo.newSku)).toBeNull();
  expect(reads).toEqual(['GET materials/catalog']);
  await user.click(screen.getByRole('button', { name: en.dashboard.refresh }));
  expect(await screen.findByText('9')).toBeVisible();
  expect(reads).toEqual(['GET materials/catalog', 'GET materials/catalog']);
});

it.each([true, false])(
  'prefers the full SKU list and respects update access (%s)',
  async (write) => {
    const reads = await renderDashboard({
      catalog: ['read'],
      skus: write ? ['read', 'update'] : ['read'],
    });
    expect(await screen.findByText('Conveyor belt')).toBeVisible();
    expect(reads).toEqual(Array(2).fill('GET materials/skus'));
    const link = screen.queryByRole('link', {
      name: en.dashboard.materials.todo.newSku,
    });
    if (write)
      expect(link).toHaveAttribute(
        'href',
        '/functions/warehouse/materials/new',
      );
    else expect(link).toBeNull();
  },
);

it('does not use the public catalog as a fallback without permission', async () => {
  const reads = await renderDashboard({ names: ['read'] });
  expect(await screen.findByText('8')).toBeVisible();
  expect(reads).toEqual(['GET materials/names']);
  expect(screen.queryByText(en.materials.catalog)).toBeNull();
});

it.each([
  { queue: 'match', review: false, maintain: true },
  { queue: 'review', review: true, maintain: false },
  { queue: 'work', review: true, maintain: true },
] as const)(
  'opens the same $queue queue from the count and request row',
  async ({ queue, review, maintain }) => {
    await renderDashboard({
      requests: [
        'read',
        ...(maintain ? ['update'] : []),
        ...(review ? ['review'] : []),
      ],
      skus: ['read', ...(maintain ? ['update'] : [])],
    });
    const row = await screen.findByRole('link', { name: 'Requested item' });
    const base = '/functions/warehouse/materials/requests';
    const href = base + '/material-1?from=overview&status=' + queue;
    expect(row).toHaveAttribute('href', href);
    expect(
      screen
        .getAllByRole('link', { name: 'M-01' })
        .some((link) => link.getAttribute('href') === href),
    ).toBe(true);
    const links = screen
      .getAllByRole('link')
      .filter((link) => link.textContent?.includes(en.materials.flow[queue]));
    expect(links.length).toBeGreaterThanOrEqual(2);
    for (const link of links)
      expect(link).toHaveAttribute('href', base + '?status=' + queue);
  },
);
