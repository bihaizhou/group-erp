import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import { KeyRound, ShieldCheck, UserRound } from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { StatusBadge } from '#components/status-badge';

export const OPEN_ACCOUNT_CENTER_EVENT = 'erp:open-account-center';

interface ProfileSummaryPayload {
  data?: {
    user?: { id: string; name: string; email: string };
    isSuperAdmin?: boolean;
    permissionSets?: { key: string; title: string }[];
    employee?: {
      id: string;
      code: string;
      name: string;
      companyName: string | null;
      unitName: string | null;
      positionName: string | null;
    } | null;
    myAssetsCount?: number;
    myAssets?: {
      id: string;
      code: string;
      name: string;
      category: string;
      location: string;
      status: string;
    }[];
    dingtalkBound?: boolean;
    dingtalkName?: string | null;
  };
}

/**
 * Self-service Account Center dialog accessible to every authenticated user
 * from the header UserMenu or Mobile Bottom Navigation bar.
 * Lazily mounts the query-backed content only when opened so shell-only tests
 * without QueryClient / API container stay lightweight and error-free.
 */
export function AccountCenterDialog(): ReactElement | null {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const handler = () => setOpen(true);
    window.addEventListener(OPEN_ACCOUNT_CENTER_EVENT, handler);
    return () => window.removeEventListener(OPEN_ACCOUNT_CENTER_EVENT, handler);
  }, []);

  if (!open) return null;
  return <AccountCenterDialogInner open={open} onOpenChange={setOpen} />;
}

function AccountCenterDialogInner({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const toast = useToaster();
  const { client, session } = useAuthentication();
  const [tab, setTab] = useState<'overview' | 'password'>('overview');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const profileQuery = useQuery({
    retry: false,
    enabled: open && Boolean(session?.user?.id),
    queryKey: ['account-profile-summary'],
    queryFn: ({ signal }) =>
      api
        .request<ProfileSummaryPayload>({
          path: 'account/profile-summary',
          signal,
        })
        .catch(() => null),
  });

  const info = profileQuery.data?.data;

  const handlePasswordSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.show({
        type: 'warning',
        title: t('enterprise.accountCenter.passwordTooShort'),
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.show({
        type: 'warning',
        title: t('enterprise.accountCenter.passwordMismatch'),
      });
      return;
    }
    void (async () => {
      setSavingPassword(true);
      try {
        const res = await client.changePassword({
          currentPassword,
          newPassword,
          revokeOtherSessions: true,
        });
        if (res.error) {
          toast.show({
            type: 'error',
            title:
              res.error.message ||
              t('status.pageFailed', { defaultValue: 'Request failed' }),
          });
          return;
        }
        toast.show({
          type: 'success',
          title: t('enterprise.accountCenter.passwordChanged'),
        });
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setTab('overview');
      } catch (err) {
        toast.show({
          type: 'error',
          title: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setSavingPassword(false);
      }
    })();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <UserRound className='size-4 text-primary' />
            {t('enterprise.accountCenter.title')}
          </DialogTitle>
          <DialogDescription>
            {t('enterprise.accountCenter.description')}
          </DialogDescription>
        </DialogHeader>

        <div className='inline-flex items-center rounded-lg bg-muted p-1 text-xs'>
          <button
            type='button'
            onClick={() => setTab('overview')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
              tab === 'overview'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <ShieldCheck className='size-3.5' />
            {t('enterprise.accountCenter.tabOverview')}
          </button>
          <button
            type='button'
            onClick={() => setTab('password')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
              tab === 'password'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <KeyRound className='size-3.5' />
            {t('enterprise.accountCenter.tabPassword')}
          </button>
        </div>

        {tab === 'overview' ? (
          <div className='space-y-4'>
            <div className='grid gap-2.5 sm:grid-cols-2'>
              <div className='rounded-lg border p-3'>
                <div className='text-xs text-muted-foreground'>
                  {t('enterprise.ess.company')}
                </div>
                <div className='mt-0.5 text-sm font-medium'>
                  {info?.employee?.companyName || '—'}
                </div>
              </div>
              <div className='rounded-lg border p-3'>
                <div className='text-xs text-muted-foreground'>
                  {t('enterprise.ess.unit')} / {t('enterprise.ess.position')}
                </div>
                <div className='mt-0.5 text-sm font-medium'>
                  {[info?.employee?.unitName, info?.employee?.positionName]
                    .filter(Boolean)
                    .join(' · ') || '—'}
                </div>
              </div>
              <div className='rounded-lg border p-3'>
                <div className='text-xs text-muted-foreground'>
                  {t('enterprise.ess.employeeCode')}
                </div>
                <div className='mt-0.5 font-mono text-sm font-medium'>
                  {info?.employee?.code || '—'}
                </div>
              </div>
              <div className='rounded-lg border p-3'>
                <div className='text-xs text-muted-foreground'>
                  {t('enterprise.ess.dingtalkStatus')}
                </div>
                <div className='mt-1'>
                  <StatusBadge
                    tone={info?.dingtalkBound ? 'success' : 'neutral'}
                    size='sm'
                  >
                    {info?.dingtalkBound
                      ? t('enterprise.ess.dingtalkBound')
                      : t('enterprise.ess.dingtalkUnbound')}
                  </StatusBadge>
                </div>
              </div>
            </div>

            <div className='space-y-1.5'>
              <div className='text-xs font-medium text-muted-foreground'>
                {t('enterprise.accountCenter.myRoles')}
              </div>
              <div className='flex flex-wrap gap-1.5 rounded-lg border bg-muted/20 p-3'>
                {info?.isSuperAdmin ? (
                  <StatusBadge tone='info'>
                    {t('enterprise.accountCenter.superAdminBadge')}
                  </StatusBadge>
                ) : (info?.permissionSets ?? []).length > 0 ? (
                  (info?.permissionSets ?? []).map((ps) => (
                    <StatusBadge key={ps.key} tone='neutral' size='sm'>
                      {ps.title}
                    </StatusBadge>
                  ))
                ) : (
                  <span className='text-xs text-muted-foreground'>
                    {t('enterprise.accountCenter.noRolesHint')}
                  </span>
                )}
              </div>
            </div>

            {(info?.myAssets ?? []).length > 0 ? (
              <div className='space-y-1.5'>
                <div className='text-xs font-medium text-muted-foreground'>
                  {t('enterprise.ess.myAssetsList')} ({info?.myAssetsCount ?? 0}
                  )
                </div>
                <ul className='max-h-40 space-y-1.5 overflow-y-auto rounded-lg border p-2.5 text-xs'>
                  {(info?.myAssets ?? []).map((asset) => (
                    <li
                      key={asset.id}
                      className='flex items-center justify-between gap-2 rounded bg-muted/20 px-2.5 py-1.5'
                    >
                      <span className='min-w-0 truncate font-medium'>
                        <span className='mr-1.5 font-mono text-muted-foreground'>
                          {asset.code}
                        </span>
                        {asset.name}
                      </span>
                      <span className='shrink-0 text-muted-foreground'>
                        {asset.location || asset.category || '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <form onSubmit={handlePasswordSubmit} className='space-y-3'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('enterprise.accountCenter.currentPassword')}
              </span>
              <Input
                type='password'
                autoComplete='current-password'
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('enterprise.accountCenter.newPassword')}
              </span>
              <Input
                type='password'
                autoComplete='new-password'
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('enterprise.accountCenter.confirmPassword')}
              </span>
              <Input
                type='password'
                autoComplete='new-password'
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </label>
            <div className='flex justify-end pt-1'>
              <Button type='submit' disabled={savingPassword}>
                {t('enterprise.accountCenter.savePassword')}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
