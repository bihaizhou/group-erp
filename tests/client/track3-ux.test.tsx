import { apiClientToken } from '@nocobase/app-client';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
  type AuthorizationSnapshot,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import packageMetadata from '../../package.json' with { type: 'json' };
import enUS from '../../client/locales/en-US.js';
import { MobileBottomNav } from '../../client/layouts/components/mobile-bottom-nav.js';
import OrganizationFormPage from '../../client/pages/organization/form.js';
import { OrgContext } from '../../client/pages/organization/context.js';
import type { OrgOptions } from '../../client/pages/organization/model.js';

vi.mock('../../client/hooks/use-mobile-workspace.js', () => ({
  useMobileWorkspace: () => true,
}));

async function renderNav({
  permissions,
  pendingTotal = 0,
}: {
  permissions: AuthorizationSnapshot;
  pendingTotal?: number;
}) {
  return renderWithApp(<MobileBottomNav />, {
    route: '/',
    namespace: packageMetadata.name,
    namespaces: { [packageMetadata.name]: enUS },
    fetch: answerApi(({ path }) => {
      if (path === 'authorization/permissions') return { data: permissions };
      if (path === 'approvals/pending')
        return { data: { total: pendingTotal, countsByDomain: {} } };
      return new Response(null, { status: 404 });
    }),
    services: (app) => {
      app.container.singleton(
        authorizationClientToken,
        (resolver) => new AuthorizationClient(resolver.resolve(apiClientToken)),
      );
    },
  });
}

describe('MobileBottomNav approvals tab visibility', () => {
  it('hides the approvals tab for non-reviewers with zero pending items', async () => {
    await renderNav({
      permissions: { unrestricted: false, permissions: [] },
      pendingTotal: 0,
    });
    expect(
      await screen.findByRole('link', { name: enUS.enterprise.mobileNav.home }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: enUS.enterprise.mobileNav.inbox }),
    ).toBeVisible();
    expect(
      screen.queryByRole('link', { name: enUS.enterprise.mobileNav.approvals }),
    ).not.toBeInTheDocument();
  });

  it('shows the approvals tab when the user has review permission', async () => {
    await renderNav({
      permissions: {
        unrestricted: false,
        permissions: [
          {
            resource: { type: 'settings', id: 'production' },
            actions: ['approve'],
          },
        ],
      },
      pendingTotal: 0,
    });
    expect(
      await screen.findByRole('link', {
        name: enUS.enterprise.mobileNav.approvals,
      }),
    ).toHaveAttribute('href', '/inbox?tab=approvals');
  });

  it('shows the approvals tab for a non-reviewer who has delegated pending items', async () => {
    await renderNav({
      permissions: { unrestricted: false, permissions: [] },
      pendingTotal: 3,
    });
    expect(
      await screen.findByRole('link', {
        name: new RegExp(enUS.enterprise.mobileNav.approvals),
      }),
    ).toHaveAttribute('href', '/inbox?tab=approvals');
  });
});

describe('Organization position form workshop productionRole default', () => {
  const options: OrgOptions = {
    subjects: { total: 0, truncated: false, rows: [] },
    sectors: { total: 0, truncated: false, rows: [] },
    regions: { total: 0, truncated: false, rows: [] },
    relations: { total: 0, truncated: false, rows: [] },
    units: {
      total: 3,
      truncated: false,
      rows: [
        {
          id: 'u-workshop',
          code: 'HZ-CJ01',
          name: '一号线生产车间',
          status: 'active',
          version: 1,
          createdAt: '',
          updatedAt: '',
          sortOrder: 0,
        },
        {
          id: 'u-sibling',
          code: 'HZ-OPS',
          name: '综合运行组',
          status: 'active',
          version: 1,
          createdAt: '',
          updatedAt: '',
          sortOrder: 1,
        },
        {
          id: 'u-office',
          code: 'HZ-FIN',
          name: '财务部',
          status: 'active',
          version: 1,
          createdAt: '',
          updatedAt: '',
          sortOrder: 2,
        },
      ],
    },
    positions: {
      total: 1,
      truncated: false,
      rows: [
        {
          id: 'p-1',
          code: 'HZ-OPS-01',
          name: '值班长',
          unitId: 'u-sibling',
          productionRole: 'production',
          status: 'active',
          version: 1,
          createdAt: '',
          updatedAt: '',
          sortOrder: 0,
        },
      ],
    },
  };

  async function renderPositionForm(unitId: string) {
    return renderWithApp(
      <AuthenticationProvider>
        <OrgContext.Provider value='positions'>
          <OrganizationFormPage />
        </OrgContext.Provider>
      </AuthenticationProvider>,
      {
        route: `/organization/positions/new?unitId=${unitId}`,
        namespace: packageMetadata.name,
        namespaces: { [packageMetadata.name]: enUS },
        fetch: answerApi(({ path }) => {
          if (path === 'authorization/permissions')
            return { data: { unrestricted: true, permissions: [] } };
          if (path === 'organization/options') return { data: options };
          if (path.startsWith('page-field-visibility/'))
            return { data: { fields: [], configured: false } };
          return new Response(null, { status: 404 });
        }),
        services: (app) => {
          app.container.instance(authenticationClientToken, {
            getSession: async () => ({
              data: { user: { id: 'admin-1' }, session: { id: 'session-1' } },
            }),
          });
          app.container.singleton(
            authorizationClientToken,
            (resolver) =>
              new AuthorizationClient(resolver.resolve(apiClientToken)),
          );
        },
      },
    );
  }

  it('auto-defaults productionRole to production for workshop units and shows helper note', async () => {
    await renderPositionForm('u-workshop');
    expect(await screen.findByText(enUS.org.productionRoleHint)).toBeVisible();
    expect(document.getElementById('org-productionRole')).toHaveTextContent(
      enUS.org.types.production,
    );
  });

  it('auto-defaults productionRole to production when sibling production positions exist', async () => {
    await renderPositionForm('u-sibling');
    expect(await screen.findByText(enUS.org.productionRoleHint)).toBeVisible();
    expect(document.getElementById('org-productionRole')).toHaveTextContent(
      enUS.org.types.production,
    );
  });

  it('keeps productionRole as support for non-workshop office units', async () => {
    await renderPositionForm('u-office');
    expect(await screen.findByText(enUS.org.productionRoleHint)).toBeVisible();
    expect(document.getElementById('org-productionRole')).toHaveTextContent(
      enUS.org.types.support,
    );
  });
});
