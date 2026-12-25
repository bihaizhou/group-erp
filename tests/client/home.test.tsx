import {
  TestI18nProvider,
  createTestI18nRuntime,
} from '@nocobase/i18n/testing';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import HomePage from '../../client/pages/home/index.js';
const permission = vi.hoisted(() => ({
  mobile: false,
  can: true,
  grants: [] as string[],
  request: vi.fn(),
}));
vi.mock('../../client/hooks/use-mobile-workspace.js', () => ({
  useMobileWorkspace: () => permission.mobile,
}));
vi.mock('@nocobase/app-plugin-authentication/client', () => ({
  useAuthentication: () => ({ session: { user: { id: 'operator' } } }),
}));
vi.mock('@nocobase/app-client', async (original) => ({
  ...(await original<typeof import('@nocobase/app-client')>()),
  useApiClient: () => ({
    request: permission.request,
  }),
  useToaster: () => ({
    show: vi.fn(),
  }),
}));
vi.mock('../../client/hooks/use-module-access.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../client/hooks/use-module-access.js')
    >();
  const keys = [
    'settings:organization:read',
    'page:people-overview:access',
    'page:people-employees:access',
  ];
  return {
    ...actual,
    useModuleAccess: () => ({
      allowed: new Set(permission.can ? keys : permission.grants),
      isPending: false,
    }),
  };
});
const runtime = await createTestI18nRuntime({
  application: { namespace: 'group-erp', resources: enUS },
});
function Wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <TestI18nProvider runtime={runtime}>
        <MemoryRouter>{children}</MemoryRouter>
      </TestI18nProvider>
    </QueryClientProvider>
  );
}
describe('ERP home', () => {
  beforeEach(() => {
    permission.mobile = false;
    permission.can = false;
    permission.grants = [];
    permission.request
      .mockReset()
      .mockResolvedValue({ data: { total: 0, countsByDomain: {} } });
  });
  it('prioritizes warehouse work even when the operator can also see weighbills', () => {
    permission.grants = [
      'composite:warehouse.documents:create',
      'page:warehouse-inbounds:access',
      'page:production-weighbills:access',
    ];
    render(<HomePage />, { wrapper: Wrapper });
    const links = screen
      .getAllByRole('button')
      .map((a) => a.getAttribute('href'));
    expect(links).toContain('/functions/warehouse/inbounds');
    expect(links).toContain('/functions/production/weighbills');
    expect(links.indexOf('/functions/warehouse/inbounds')).toBeLessThan(
      links.indexOf('/functions/production/weighbills'),
    );
  });
  it('keeps operations charts and their destination off the finance-only home', async () => {
    permission.grants = ['page:finance-overview:access'];
    permission.request.mockImplementation(({ path }) =>
      Promise.resolve({
        data:
          path === 'finance/summary'
            ? {
                totalRevenue: 125000,
                salesReceivableOutstanding: 42000,
                payableOutstanding: 18500,
                pendingPricing: 3,
              }
            : { total: 0, countsByDomain: {} },
      }),
    );
    render(<HomePage />, { wrapper: Wrapper });
    expect(
      await screen.findByText(enUS.erp.shortcut.financeOverview),
    ).toBeVisible();
    expect(
      await screen.findByText(enUS.enterprise.rolePulse.financeTitle),
    ).toBeVisible();
    expect(
      screen.getByText(enUS.enterprise.rolePulse.financeRevenue),
    ).toBeVisible();
    expect(permission.request).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: 'slag/trends' }),
    );
    expect(
      document.querySelector('a[href="/functions/operations/overview"]'),
    ).toBeNull();
  });
  it('renders shift-lead role pulse with equipment and maintenance quick links', async () => {
    permission.grants = [
      'page:production-report:access',
      'page:production-equipment:access',
      'page:production-maintenance-plans:access',
    ];
    permission.request.mockImplementation(({ path }) => {
      if (path === 'production/report-context')
        return Promise.resolve({
          data: {
            businessDate: '2026-12-25',
            reportDate: '2026-12-25',
            shift: 'day',
            identity: {
              defaultUnitId: 'u-1',
              units: [{ id: 'u-1', name: 'Line 1' }],
            },
          },
        });
      if (path === 'production/report')
        return Promise.resolve({
          data: { report: { status: 'draft' } },
        });
      return Promise.resolve({ data: { total: 0, countsByDomain: {} } });
    });
    render(<HomePage />, { wrapper: Wrapper });
    expect(
      await screen.findByText(enUS.enterprise.rolePulse.shiftLeadTitle),
    ).toBeVisible();
    expect(
      await screen.findByText(enUS.enterprise.rolePulse.shiftStatusDraft),
    ).toBeVisible();
    expect(
      document.querySelector('a[href="/functions/production/equipment"]'),
    ).not.toBeNull();
    expect(
      document.querySelector(
        'a[href="/functions/production/maintenance-plans"]',
      ),
    ).not.toBeNull();
  });
  it('uses actual delegated work, omits empty queues and opens the filtered inbox', async () => {
    permission.grants = [
      'page:procurement-requests:access',
      'composite:procurement.requests:review',
    ];
    permission.request.mockResolvedValue({
      data: { total: 2, countsByDomain: { pr: 0, period_reopen: 2 } },
    });
    render(<HomePage />, { wrapper: Wrapper });
    const label = await screen.findByText(
      enUS.enterprise.inbox.domain.period_reopen,
      { exact: false },
    );
    expect(label.closest('a')).toHaveAttribute(
      'href',
      '/inbox?tab=approvals&view=pending&domain=period_reopen',
    );
    expect(document.querySelector('a[href*="domain=pr"]')).toBeNull();
    expect(screen.queryByText(enUS.erp.shortcut.reviewPr)).toBeNull();
  });
  it('distinguishes a missing baseline from 100 percent growth', async () => {
    permission.grants = ['page:operations-overview:access'];
    const series = Array.from({ length: 14 }, (_, i) => ({
      processedTons: i < 7 ? 0 : 12,
      weighbillTons: i < 7 ? 0 : 13,
      metalTons: i < 7 ? 0 : 2,
      metalRatePct: i < 7 ? 0 : 16.67,
    }));
    permission.request.mockImplementation(({ path }) =>
      Promise.resolve({
        data:
          path === 'slag/trends'
            ? { series }
            : { total: 0, countsByDomain: {} },
      }),
    );
    render(<HomePage />, { wrapper: Wrapper });
    expect(
      await screen.findAllByText(enUS.enterprise.charts.noComparison),
    ).toHaveLength(4);
    expect(screen.queryByText(/100%/)).toBeNull();
  });
  it('offers a retry instead of suggesting the queue is empty after an error', async () => {
    permission.grants = [
      'page:procurement-requests:access',
      'composite:procurement.requests:review',
    ];
    permission.request.mockRejectedValue(new Error('offline'));
    render(<HomePage />, { wrapper: Wrapper });
    expect(await screen.findByText(enUS.erp.approvalsFailed)).toBeVisible();
    expect(screen.getByText(enUS.enterprise.mobileNav.retry)).toBeVisible();
  });
  it('shows authorized core domains without dead placeholder cards', () => {
    permission.can = true;
    render(<HomePage />, { wrapper: Wrapper });
    expect(
      screen.getByRole('heading', { level: 1, name: enUS.erp.title }),
    ).toBeVisible();
    for (const key of ['organization', 'hr', 'functions'] as const)
      expect(screen.getByText(enUS.erp[key], { exact: true })).toBeVisible();
    expect(
      screen.queryByText(enUS.erp.development, { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: enUS.people.openHr }),
    ).toHaveAttribute('href', '/human-resources');
    expect(
      screen.getByRole('button', { name: enUS.materials.open }),
    ).toHaveAttribute('href', '/functions');
    expect(screen.getByRole('button', { name: enUS.erp.open })).toHaveAttribute(
      'href',
      '/organization',
    );
  });
  it('retries a failed mobile employee lookup without reporting no tasks', async () => {
    permission.mobile = true;
    let requests = 0;
    permission.request.mockImplementation(async ({ path }) => {
      if (path !== 'account/profile-summary') return { data: { total: 0 } };
      if (++requests === 1) throw new Error('offline');
      return { data: { employee: { unitName: 'Sorting' } } };
    });
    render(<HomePage />, { wrapper: Wrapper });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      enUS.enterprise.ess.profileUnavailable,
    );
    expect(screen.queryByText(enUS.enterprise.mobileNav.noTasks)).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: enUS.enterprise.mobileNav.retry }),
    );
    expect(
      await screen.findByText(enUS.enterprise.ess.quickOvertime),
    ).toBeVisible();
    expect(requests).toBe(2);
  });
  it.each([false, true])(
    'clears cancelled overtime and hazard forms (mobile=%s)',
    async (mobile) => {
      permission.mobile = mobile;
      const user = userEvent.setup();
      const copy = enUS.enterprise.ess;
      permission.request.mockResolvedValue({
        data: { employee: { unitName: 'Sorting' } },
      });
      render(<HomePage />, { wrapper: Wrapper });
      const open = async (name: string) => {
        await user.click(await screen.findByRole('button', { name }));
        return within(await screen.findByRole('dialog', { name }));
      };
      const cancel = async (dialog: ReturnType<typeof within>) =>
        user.click(
          dialog.getByRole('button', {
            name: enUS.enterprise.inbox.cancelAction,
          }),
        );
      let form = await open(copy.quickOvertime);
      fireEvent.change(form.getByRole('spinbutton'), {
        target: { value: 5.5 },
      });
      await user.selectOptions(form.getByLabelText(copy.overtimeComp), 'pay');
      await user.type(form.getByRole('textbox'), 'Old reason');
      await cancel(form);
      form = await open(copy.quickOvertime);
      expect(form.getByRole('spinbutton')).toHaveValue(2);
      expect(form.getByLabelText(copy.overtimeComp)).toHaveValue('comp_off');
      expect(form.getByRole('textbox')).toHaveValue('');
      await cancel(form);
      form = await open(copy.quickHazard);
      fireEvent.change(form.getByLabelText(copy.hazardLocation), {
        target: { value: 'Yard' },
      });
      await user.selectOptions(form.getByRole('combobox'), 'major');
      await user.type(form.getByLabelText(copy.hazardDesc), 'Earlier event');
      await cancel(form);
      form = await open(copy.quickHazard);
      expect(form.getByLabelText(copy.hazardLocation)).toHaveValue('Sorting');
      expect(form.getByRole('combobox')).toHaveValue('general');
      expect(form.getByLabelText(copy.hazardDesc)).toHaveValue('');
    },
  );
  it('keeps the original key and form after an uncertain hazard submission', async () => {
    permission.mobile = true;
    const keys: string[] = [];
    const user = userEvent.setup();
    const copy = enUS.enterprise.ess;
    permission.request.mockImplementation(async ({ path, headers }) => {
      if (path === 'account/ess/hazard') {
        keys.push(headers['Idempotency-Key']);
        if (keys.length === 1) throw new TypeError('Lost response');
        return { data: { id: 'saved' } };
      }
      return { data: { employee: { unitName: 'Sorting' } } };
    });
    render(<HomePage />, { wrapper: Wrapper });
    const open = async () => {
      await user.click(
        await screen.findByRole('button', { name: copy.quickHazard }),
      );
      return within(
        await screen.findByRole('dialog', { name: copy.quickHazard }),
      );
    };
    const submit = { name: enUS.enterprise.inbox.confirmAction };
    let form = await open();
    await user.type(form.getByLabelText(copy.hazardDesc), 'Loose guard');
    await user.click(form.getByRole('button', submit));
    expect(await form.findByRole('alert')).toHaveTextContent(copy.unconfirmed);
    await user.click(
      form.getByRole('button', { name: enUS.enterprise.inbox.cancelAction }),
    );
    form = await open();
    expect(form.getByLabelText(copy.hazardDesc)).toHaveValue('Loose guard');
    await user.click(form.getByRole('button', submit));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toEqual(keys[1]);
  });
  it('hides the organization entry without read permission', () => {
    permission.can = false;
    render(<HomePage />, { wrapper: Wrapper });
    expect(
      screen.queryByRole('button', { name: enUS.erp.open }),
    ).not.toBeInTheDocument();
  });
});
