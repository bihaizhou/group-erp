import { useListData } from '#hooks/use-list-data';
import { createUuid, useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMemo, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { Eye, ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import { Spinner } from '#components/ui/spinner';
import { StatusBadge } from '#components/status-badge';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { SettingsError } from './shared.js';

interface Preview {
  active: boolean;
  employeeId: string | null;
  employeeName: string | null;
  expiresAt: string | null;
}

interface PreviewEmployee {
  id: string;
  code: string;
  name: string;
  positions: string[];
  units: string[];
  permissionSets?: string[];
}

interface RoleDiagnostic {
  key: string;
  title: string;
  denyByDefault: boolean;
  pageIds: string[];
  hiddenFields: { resource: string; field: string; access: string }[];
}

const idempotencyKey = (): string => `${Date.now()}.${createUuid()}`;

/**
 * Root-only staff identity preview: business pages still need a real employee
 * behind the account, so instead of a fake employee card the administrator
 * temporarily borrows an existing employee's identity for a bounded window.
 */
export default function IdentityPreviewPage(): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const current = useListData<{ data: Preview }>('identity-preview/current');
  const employees = useListData<{ data: { employees: PreviewEmployee[] } }>(
    'identity-preview/employees',
    true,
  );
  const roleDiag = useListData<{ data: { roles: RoleDiagnostic[] } }>(
    'identity-preview/role-diagnostics',
    true,
  );
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<unknown>();
  const [query, setQuery] = useState('');
  const [selectedRoleKey, setSelectedRoleKey] = useState('');

  const rolesList = useMemo(
    () => roleDiag.data?.data.roles ?? [],
    [roleDiag.data],
  );
  const activeRole = useMemo(
    () =>
      rolesList.find((r) => r.key === selectedRoleKey) ?? rolesList[0] ?? null,
    [rolesList, selectedRoleKey],
  );

  const active = current.data?.data;
  const rows = useMemo(() => {
    const list = employees.data?.data.employees ?? [];
    const keyword = query.trim().toLowerCase();
    if (!keyword) return list;
    return list.filter((row) =>
      `${row.name} ${row.code} ${row.positions.join(' ')} ${row.units.join(' ')}`
        .toLowerCase()
        .includes(keyword),
    );
  }, [employees.data, query]);

  const start = async (employee: PreviewEmployee): Promise<void> => {
    setBusy(employee.id);
    setError(undefined);
    try {
      await api.request({
        path: 'identity-preview',
        method: 'POST',
        json: { employeeId: employee.id },
        headers: { 'Idempotency-Key': idempotencyKey() },
      });
      toaster.show({
        type: 'success',
        title: t('identityPreview.started', { name: employee.name }),
      });
      current.reload();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(undefined);
    }
  };

  const stop = async (): Promise<void> => {
    setBusy('stop');
    setError(undefined);
    try {
      await api.request({
        path: 'identity-preview',
        method: 'DELETE',
        headers: { 'Idempotency-Key': idempotencyKey() },
      });
      toaster.show({ type: 'success', title: t('identityPreview.stopped') });
      current.reload();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(undefined);
    }
  };

  const denied =
    employees.error instanceof Error &&
    Reflect.get(employees.error, 'status') === 403;

  return (
    <PageContainer className='max-w-4xl'>
      <PageHeader
        title={t('identityPreview.title')}
        description={t('identityPreview.description')}
      />
      <SettingsError error={error} />
      {denied ? (
        <Alert>
          <AlertDescription>{t('identityPreview.rootOnly')}</AlertDescription>
        </Alert>
      ) : null}
      {active?.active ? (
        <Card>
          <CardContent className='space-y-3 py-5'>
            <p className='text-sm'>
              {t('identityPreview.current', {
                name: active.employeeName ?? '',
                expires: active.expiresAt
                  ? new Date(active.expiresAt).toLocaleString()
                  : '',
              })}
            </p>
            <p className='text-sm text-muted-foreground'>
              {t('identityPreview.currentHint')}
            </p>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                variant='outline'
                nativeButton={false}
                render={<Link to='/' />}
              >
                {t('enterprise.mobileNav.home')}
              </Button>
              <Button
                variant='destructive'
                disabled={busy === 'stop'}
                onClick={() => void stop()}
              >
                {busy === 'stop' ? <Spinner /> : null}
                {t('identityPreview.stop')}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className='space-y-3'>
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('identityPreview.search')}
            aria-label={t('identityPreview.search')}
          />
          {employees.loading ? (
            <p className='flex items-center gap-2 py-6 text-sm text-muted-foreground'>
              <Spinner /> {t('identityPreview.loading')}
            </p>
          ) : rows.length === 0 ? (
            <p className='py-6 text-sm text-muted-foreground'>
              {t('identityPreview.empty')}
            </p>
          ) : (
            <ul className='divide-y rounded-md border'>
              {rows.map((employee) => (
                <li
                  key={employee.id}
                  className='flex flex-wrap items-center justify-between gap-3 px-4 py-3'
                >
                  <div className='min-w-0'>
                    <p className='truncate text-sm font-medium'>
                      {employee.name}{' '}
                      <span className='text-muted-foreground'>
                        {employee.code}
                      </span>
                    </p>
                    <p className='truncate text-xs text-muted-foreground'>
                      {[
                        employee.units.join('、'),
                        employee.positions.join('、'),
                      ]
                        .filter(Boolean)
                        .join(' · ') || t('identityPreview.noPosition')}
                    </p>
                    <div className='mt-1 flex flex-wrap gap-1'>
                      {(employee.permissionSets ?? []).length > 0 ? (
                        (employee.permissionSets ?? []).map((ps) => (
                          <StatusBadge
                            key={ps}
                            tone='neutral'
                            size='sm'
                            className='h-auto max-w-full whitespace-normal [overflow-wrap:anywhere]'
                          >
                            {ps}
                          </StatusBadge>
                        ))
                      ) : (
                        <span className='text-[11px] text-muted-foreground'>
                          {t('enterprise.rolePreview.noPermissionSets')}
                        </span>
                      )}
                    </div>
                  </div>
                  <Button
                    variant='outline'
                    disabled={busy === employee.id}
                    onClick={() => void start(employee)}
                  >
                    {busy === employee.id ? <Spinner /> : null}
                    {t('identityPreview.start')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Read-Only Role Permission Perspective Diagnostic */}
      {rolesList.length > 0 ? (
        <Card className='mt-6'>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-base'>
              <ShieldCheck className='size-4 text-primary' />
              {t('enterprise.rolePreview.title')}
            </CardTitle>
            <CardDescription>
              {t('enterprise.rolePreview.description')}
            </CardDescription>
          </CardHeader>
          <CardContent className='min-w-0 space-y-4'>
            <label className='grid grid-cols-1 gap-1 text-sm sm:max-w-md'>
              <span className='text-muted-foreground'>
                {t('enterprise.rolePreview.selectRole')}
              </span>
              <select
                value={activeRole?.key ?? ''}
                onChange={(e) => setSelectedRoleKey(e.target.value)}
                className={nativeSelectClass}
              >
                {rolesList.map((role) => (
                  <option key={role.key} value={role.key}>
                    {role.title} ({role.key})
                  </option>
                ))}
              </select>
            </label>

            {activeRole ? (
              <div className='grid grid-cols-1 gap-4 md:grid-cols-2'>
                <div className='min-w-0 space-y-2 rounded-lg border p-3.5'>
                  <div className='flex items-center gap-1.5 text-sm font-medium'>
                    <Eye className='size-4 text-primary' />
                    {t('enterprise.rolePreview.allPages', {
                      count: activeRole.pageIds.length,
                    })}
                  </div>
                  <div className='flex max-h-56 flex-wrap gap-1.5 overflow-y-auto'>
                    {activeRole.pageIds.map((pid) => (
                      <StatusBadge
                        key={pid}
                        tone='info'
                        size='sm'
                        className='h-auto max-w-full whitespace-normal [overflow-wrap:anywhere]'
                      >
                        {pid}
                      </StatusBadge>
                    ))}
                  </div>
                </div>

                <div className='min-w-0 space-y-2 rounded-lg border p-3.5'>
                  <div className='text-sm font-medium'>
                    {t('enterprise.rolePreview.hiddenFields', {
                      count: activeRole.hiddenFields.length,
                    })}
                  </div>
                  {activeRole.denyByDefault ? (
                    <p className='text-xs text-muted-foreground'>
                      {t('enterprise.rolePreview.denyByDefault')}
                    </p>
                  ) : null}
                  {activeRole.hiddenFields.length === 0 ? (
                    <p className='text-xs text-muted-foreground'>
                      {t('enterprise.rolePreview.noHiddenFields')}
                    </p>
                  ) : (
                    <ul className='max-h-56 space-y-1.5 overflow-y-auto text-xs'>
                      {activeRole.hiddenFields.map((hf) => (
                        <li
                          key={`${hf.resource}.${hf.field}`}
                          className='flex items-center justify-between gap-2 rounded bg-muted/25 px-2.5 py-1.5'
                        >
                          <span className='min-w-0 font-mono [overflow-wrap:anywhere]'>
                            {hf.resource}.{hf.field}
                          </span>
                          <StatusBadge
                            tone={
                              hf.access === 'hidden' ? 'warning' : 'neutral'
                            }
                            size='sm'
                          >
                            {hf.access === 'hidden'
                              ? t('enterprise.rolePreview.fieldAccessHidden')
                              : t('enterprise.rolePreview.fieldAccessReadonly')}
                          </StatusBadge>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </PageContainer>
  );
}
