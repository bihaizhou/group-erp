import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
  type AuthorizationSnapshot,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import packageMetadata from '../../package.json' with { type: 'json' };
import enUS from '../../client/locales/en-US.js';
import { MobileWorkbench } from '../../client/pages/home/mobile-workbench.js';
import { mobileTasks } from '../../client/lib/mobile-tasks.js';

const copy = enUS.enterprise.mobileNav;

async function open(
  pages: string[],
  {
    reviewer = false,
    pendingError = false,
    loading = false,
    selfService = false,
    grants = [],
    pendingByDomain = {},
  }: {
    reviewer?: boolean;
    pendingError?: boolean;
    loading?: boolean;
    selfService?: boolean;
    grants?: AuthorizationSnapshot['permissions'];
    pendingByDomain?: Record<string, number>;
  } = {},
) {
  const permissions: AuthorizationSnapshot = {
    unrestricted: false,
    permissions: [
      ...pages.map((id) => ({
        resource: { type: 'page' as const, id },
        actions: ['access'],
      })),
      ...grants,
    ],
  };
  const overtime = vi.fn(),
    hazard = vi.fn();
  await renderWithApp(
    <MobileWorkbench
      pendingError={pendingError}
      count={
        loading
          ? undefined
          : Object.values(pendingByDomain).reduce(
              (sum, count) => sum + count,
              0,
            )
      }
      pendingByDomain={pendingByDomain}
      reviewer={reviewer}
      selfService={selfService}
      overtime={overtime}
      hazard={hazard}
    />,
    {
      route: '/',
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: enUS },
      fetch: answerApi(({ path }) =>
        path === 'authorization/permissions'
          ? { data: permissions }
          : new Response(null, { status: 404 }),
      ),
      services: (app) => {
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
    },
  );
  await screen.findByRole('region', { name: copy.approvals });
  return { overtime, hazard };
}

it('opens weighing first for operators without offering a review action on read-only records', async () => {
  await open(
    ['production-weighbills', 'production-shift-reports', 'sales-receivables'],
    {
      grants: [
        {
          resource: { type: 'settings', id: 'production' },
          actions: ['report'],
        },
      ],
    },
  );
  expect(screen.getAllByRole('link')[0]).toHaveAccessibleName(
    copy.tasks['production-weighbills'],
  );
  expect(
    screen.getByRole('link', { name: copy.read['production-shift-reports'] }),
  ).toHaveAttribute('href', '/functions/production/shift-reports');
  expect(
    screen.getByRole('link', { name: copy.read['sales-receivables'] }),
  ).toHaveAttribute('href', '/functions/sales/receivables');
  expect(
    screen.queryByRole('link', { name: copy.tasks['sales-receivables'] }),
  ).not.toBeInTheDocument();
});

it('puts shift entry ahead of supply requests and preserves the separate history link', async () => {
  await open(
    ['procurement-requests', 'production-report', 'requisitions-requests'],
    {
      grants: [
        {
          resource: { type: 'composite', id: 'procurement.requests' },
          actions: ['create'],
        },
      ],
    },
  );
  expect(screen.getAllByRole('link')[0]).toHaveAttribute(
    'href',
    '/functions/production/report',
  );
  expect(
    screen.getByRole('link', { name: 'Purchase request' }),
  ).toHaveAttribute('href', '/functions/procurement/requests/new');
  expect(
    screen.getByRole('link', { name: 'Purchase request history' }),
  ).toHaveAttribute('href', '/functions/procurement/requests');
  expect(screen.getByRole('link', { name: 'Issue request' })).toHaveAttribute(
    'href',
    '/functions/requisitions/requests',
  );
});

it('surfaces actionable pending types for a delegate without granting underlying page access', async () => {
  await open(['production-weighbills'], {
    pendingByDomain: { pr: 2, so: 0, period_reopen: 5 },
  });
  expect(screen.getAllByRole('region')[0]).toHaveAccessibleName(copy.approvals);
  const links = screen
    .getAllByRole('link')
    .filter((el) => el.getAttribute('href')?.includes('domain='));
  expect(links).toHaveLength(2);
  expect(links[0]).toHaveAttribute(
    'href',
    '/inbox?tab=approvals&view=pending&domain=period_reopen',
  );
  expect(links[1]).toHaveAttribute(
    'href',
    '/inbox?tab=approvals&view=pending&domain=pr',
  );
  expect(links[1]).toHaveTextContent('2 pending');
  expect(
    screen.getByRole('link', { name: copy.read['production-weighbills'] }),
  ).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'Purchase request' }),
  ).not.toBeInTheDocument();
});

it('keeps management priorities above the fold and every permitted task available after expansion', async () => {
  await open(
    mobileTasks.map(([id]) => id),
    { reviewer: true },
  );
  expect(screen.getAllByRole('region')[0]).toHaveAccessibleName(copy.approvals);
  const section = within(screen.getByRole('region', { name: copy.records }));
  const links = section.getAllByRole('link');
  expect(links).toHaveLength(8);
  expect(links[0]).toHaveAttribute('href', '/functions/operations/issues');
  expect(links[1]).toHaveAttribute(
    'href',
    '/functions/production/shift-reports',
  );
  const expand = section.getByRole('button', { expanded: false });
  await userEvent.click(expand);
  const every = section
    .getAllByRole('link')
    .map((el) => el.getAttribute('href'));
  expect(new Set(every).size).toBe(mobileTasks.length - 1);
  await userEvent.click(expand);
  expect(section.getAllByRole('link')).toHaveLength(8);
});

it('keeps self-service forms immediately available for frontline employees', async () => {
  const { hazard, overtime } = await open([], { selfService: true });
  expect(screen.getAllByRole('region')[0]).toHaveAccessibleName(copy.start);
  await userEvent.click(
    screen.getByRole('button', { name: enUS.enterprise.ess.quickOvertime }),
  );
  await userEvent.click(
    screen.getByRole('button', { name: enUS.enterprise.ess.quickHazard }),
  );
  expect(overtime).toHaveBeenCalledTimes(1);
  expect(hazard).toHaveBeenCalledTimes(1);
});

it('shows the desktop hint to administrators without mobile tasks and hides reviewer-only tabs', async () => {
  await open([]);
  expect(screen.getByText(copy.noTasks)).toBeVisible();
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(
    screen.getByRole('link', { name: enUS.enterprise.inbox.viewInitiated }),
  ).toHaveAttribute('href', '/inbox?tab=approvals&view=initiated');
  expect(
    screen.getByRole('link', { name: enUS.enterprise.inbox.viewCc }),
  ).toHaveAttribute('href', '/inbox?tab=approvals&view=cc');
  expect(
    screen.queryByRole('link', { name: enUS.enterprise.inbox.viewPending }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: enUS.enterprise.inbox.viewProcessed }),
  ).not.toBeInTheDocument();
});
it('distinguishes loading and failed counts from a confirmed empty review queue', async () => {
  await open([], { reviewer: true, loading: true });
  expect(screen.getByRole('status')).toHaveTextContent(
    enUS.listFeedback.loading,
  );
});

it('hides stale approval counts on a failed refresh but keeps the inbox reachable', async () => {
  await open([], {
    reviewer: true,
    pendingError: true,
    pendingByDomain: { pr: 2 },
  });
  expect(screen.getByRole('status')).toHaveTextContent(copy.failed);
  expect(
    screen.getByRole('link', { name: enUS.enterprise.inbox.viewPending }),
  ).toHaveAttribute('href', '/inbox?tab=approvals&view=pending');
  expect(screen.queryByText('2 pending')).not.toBeInTheDocument();
});
