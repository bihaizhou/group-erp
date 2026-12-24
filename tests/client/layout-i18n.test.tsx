import {
  ClientApplicationContext,
  type ClientApplication,
  createAppClientConfig,
} from '@nocobase/app-client';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { I18nRuntime } from '@nocobase/i18n';
import { I18nProvider } from '@nocobase/i18n/client';
import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import locales from '../../client/locales/index.js';
import { AppLayout } from '../../client/layouts/app-layout.js';
import {
  createAppSidebarPreferenceStore,
  SidebarPreferenceProvider,
} from '../../client/layouts/use-sidebar-preference.js';
vi.mock('@nocobase/app-plugin-i18n/client', () => ({
  useSyncServerLocale: () => {},
}));

vi.mock('../../client/theme/index.js', () => ({ ThemeSettings: () => null }));
vi.mock('../../client/layouts/components/user-menu.js', () => ({
  UserMenu: () => null,
}));
// The banner needs the application container's API client; this suite only
// renders the shell's translations, so keep the focus on i18n.
vi.mock('../../client/layouts/components/identity-preview-banner.js', () => ({
  IdentityPreviewBanner: () => null,
}));
vi.mock('../../client/routing/route-navigation.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/routing/route-navigation.js')
  >()),
  useRouteNavigation: (routes: readonly AppClientRegisteredRoute[]) => ({
    items: routes.map((route) => ({ route, children: [] })),
    loading: false,
    denied: new Set<string>(),
  }),
}));

/** The page the shell opens on: the header names it. */
const overview: AppClientRegisteredRoute = {
  id: 'overview',
  name: 'overview',
  path: '/',
  packageName: 'test',
  source: 'application',
  auth: 'optional',
  breadcrumb: { title: 'Overview' },
  componentLoader: async () => ({ default: () => null }),
};

async function setup(children: ReactNode, mobile = false) {
  const sidebarPreference = createAppSidebarPreferenceStore('/test-app');
  vi.stubGlobal('matchMedia', () => ({
    matches: mobile,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const runtime = new I18nRuntime({
    defaultLocale: 'en-US',
    locales: ['en-US', 'zh-CN'],
    applicationNamespace: 'test-app',
  });
  runtime.registerApplicationNamespace('test-app', locales);
  await runtime.init('en-US');
  const app = {
    config: createAppClientConfig({ rawConfig: {} }),
    runtime: {},
  } as unknown as ClientApplication;
  render(
    <I18nProvider runtime={runtime}>
      <ClientApplicationContext.Provider value={app}>
        <SidebarPreferenceProvider value={sidebarPreference}>
          <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>
        </SidebarPreferenceProvider>
      </ClientApplicationContext.Provider>
    </I18nProvider>,
  );
  return runtime;
}

vi.mock('@nocobase/app-plugin-agents/client/chat', () => ({
  ChatProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../client/agents/floating-chat.js', () => ({
  FloatingChat: () => null,
}));
vi.mock(
  '@nocobase/app-plugin-authentication/client',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@nocobase/app-plugin-authentication/client')
    >()),
    useAuthentication: () => ({ session: null, isPending: false }),
  }),
);

describe('shell translations', () => {
  it('translates the mobile task navigation without mounting desktop menus', async () => {
    const runtime = await setup(<AppLayout routes={[overview]} />, true);
    expect(
      screen.getByRole('navigation', { name: 'Mobile quick navigation' }),
    ).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    await act(() => runtime.changeLanguage('zh-CN'));
    expect(
      screen.getByRole('navigation', { name: '移动端快捷导航' }),
    ).toHaveTextContent('审批');
    expect(screen.queryByRole('button', { name: '展开或收起导航' })).toBeNull();
  });

  it('updates header, footer and accessible labels without remounting', async () => {
    const runtime = await setup(<AppLayout routes={[overview]} />);
    // The header's trail, where a tagline used to be.
    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent('Overview');
    expect(screen.getByText('Integrated Operations & Finance')).toBeVisible();
    await act(() => runtime.changeLanguage('zh-CN'));
    expect(screen.getByRole('navigation', { name: '面包屑' })).toBeVisible();
    expect(screen.getByText('业财一体 · 集团管控')).toBeVisible();
    expect(screen.getByText('秦望科技集团 ERP')).toBeVisible();
    expect(
      screen.getByRole('button', { name: '展开或收起导航' }),
    ).toHaveAttribute('title', '展开或收起导航');
    await act(() => runtime.changeLanguage('en-US'));
    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toBeVisible();
  });
});
