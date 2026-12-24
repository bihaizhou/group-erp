import { useMemo, useState, type FormEvent } from 'react';
import {
  copyText,
  useApiClient,
  useClientApplication,
  usePageBreadcrumb,
  useToaster,
} from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CheckCircle2,
  Copy,
  Info,
  Link2,
  RefreshCw,
  Send,
  Unlink,
  Users,
} from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Alert, AlertDescription, AlertTitle } from '#components/ui/alert';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';

interface DingtalkConfigData {
  enabled: boolean;
  corpId: string;
  agentId: string;
  appKey: string;
  hasAppSecret: boolean;
  appSecretMasked: string;
  webhookProvider: 'dingtalk' | 'wecom';
  webhookUrl: string;
  hasWebhookSecret: boolean;
  webhookSecretMasked: string;
  enableSso: boolean;
  enableTodoPush: boolean;
  enableWorkNotice: boolean;
  enableWebhookAlerts: boolean;
  appBaseUrl: string;
  source: string;
}

interface BindingRow {
  userId: string;
  name: string;
  email: string;
  employeeCode: string;
  employeePhone: string;
  dingtalkUserId: string;
  dingtalkUnionId: string;
  dingtalkName: string;
  mobile: string;
  bound: boolean;
}

interface ImLogRow {
  id: string;
  channel: string;
  category: string;
  title: string;
  recipientExternalId: string | null;
  status: 'sent' | 'failed' | 'skipped';
  errorMessage: string | null;
  createdAt: string;
}

export default function SettingsDingtalkPage() {
  const { t, i18n } = useTranslation();
  usePageBreadcrumb([
    { label: t('settings.title'), to: '/settings' },
    { label: t('enterprise.dingtalk.title') },
  ]);
  const app = useClientApplication();
  const api = useApiClient();
  const toast = useToaster();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'config' | 'bindings' | 'logs'>('config');

  const { can: canWrite } = useCan({
    resource: { type: 'settings', id: 'authorization.permission-sets' },
    action: 'assign',
  });

  const configQuery = useQuery({
    retry: false,
    queryKey: ['settings-dingtalk-config'],
    queryFn: ({ signal }) =>
      api.request<{ data: DingtalkConfigData }>({
        path: 'dingtalk/config',
        signal,
      }),
  });

  type DingtalkFormState = {
    enabled: boolean;
    corpId: string;
    agentId: string;
    appKey: string;
    appSecret: string;
    webhookProvider: 'dingtalk' | 'wecom';
    webhookUrl: string;
    webhookSecret: string;
    enableSso: boolean;
    enableTodoPush: boolean;
    enableWorkNotice: boolean;
    enableWebhookAlerts: boolean;
    appBaseUrl: string;
  };

  const [draft, setDraft] = useState<Partial<DingtalkFormState>>({});

  const form: DingtalkFormState = useMemo(() => {
    const cfg = configQuery.data?.data;
    return {
      enabled: cfg?.enabled ?? false,
      corpId: cfg?.corpId ?? '',
      agentId: cfg?.agentId ?? '',
      appKey: cfg?.appKey ?? '',
      appSecret: '',
      webhookProvider: cfg?.webhookProvider ?? 'dingtalk',
      webhookUrl: cfg?.webhookUrl ?? '',
      webhookSecret: '',
      enableSso: cfg?.enableSso ?? false,
      enableTodoPush: cfg?.enableTodoPush ?? false,
      enableWorkNotice: cfg?.enableWorkNotice ?? false,
      enableWebhookAlerts: cfg?.enableWebhookAlerts ?? true,
      appBaseUrl: cfg?.appBaseUrl ?? '',
      ...draft,
    };
  }, [configQuery.data, draft]);

  const setForm = (
    updater:
      DingtalkFormState | ((prev: DingtalkFormState) => DingtalkFormState),
  ) => {
    setDraft((prevDraft) => {
      const base: DingtalkFormState = { ...form, ...prevDraft };
      const next = typeof updater === 'function' ? updater(base) : updater;
      return next;
    });
  };

  const saveConfig = useMutation({
    mutationFn: () =>
      api.request<{ data: DingtalkConfigData }>({
        path: 'dingtalk/config',
        method: 'PUT',
        json: {
          ...form,
          ...(form.appSecret.trim()
            ? { appSecret: form.appSecret.trim() }
            : {}),
          ...(form.webhookSecret.trim()
            ? { webhookSecret: form.webhookSecret.trim() }
            : {}),
        },
      }),
    onSuccess: () => {
      setDraft({});
      toast.show({ type: 'success', title: t('enterprise.dingtalk.saved') });
      void queryClient.invalidateQueries({
        queryKey: ['settings-dingtalk-config'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const testWebhook = useMutation({
    mutationFn: () =>
      api.request<{
        data: { sent: boolean; skipped?: boolean; error?: string };
      }>({
        path: 'dingtalk/test-webhook',
        method: 'POST',
        json: {},
      }),
    onSuccess: (res) => {
      if (res.data.sent) {
        toast.show({
          type: 'success',
          title: t('enterprise.dingtalk.testSuccess'),
        });
      } else if (res.data.skipped) {
        toast.show({
          type: 'warning',
          title: t('enterprise.dingtalk.testSkipped'),
        });
      } else {
        toast.show({
          type: 'error',
          title: t('enterprise.dingtalk.testFailed', {
            error: res.data.error ?? 'Unknown',
          }),
        });
      }
      void queryClient.invalidateQueries({
        queryKey: ['settings-dingtalk-logs'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const testWorkNotice = useMutation({
    mutationFn: () =>
      api.request<{
        data: {
          workNotice: {
            sent: number;
            failed: number;
            skipped: number;
            error?: string;
          };
        };
      }>({
        path: 'dingtalk/test-work-notice',
        method: 'POST',
        json: {},
      }),
    onSuccess: (res) => {
      const wn = res.data.workNotice;
      if (wn.sent > 0) {
        toast.show({
          type: 'success',
          title: t('enterprise.dingtalk.testSuccess'),
        });
      } else if (wn.skipped > 0) {
        toast.show({
          type: 'warning',
          title: wn.error || t('enterprise.dingtalk.testSkipped'),
        });
      } else {
        toast.show({
          type: 'error',
          title: t('enterprise.dingtalk.testFailed', {
            error: wn.error ?? 'Unknown',
          }),
        });
      }
      void queryClient.invalidateQueries({
        queryKey: ['settings-dingtalk-logs'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const bindingsQuery = useQuery({
    retry: false,
    enabled: tab === 'bindings',
    queryKey: ['settings-dingtalk-bindings'],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: BindingRow[] } }>({
        path: 'dingtalk/bindings',
        signal,
      }),
  });

  const [edits, setEdits] = useState<
    Record<
      string,
      { dingtalkUserId: string; dingtalkUnionId: string; mobile: string }
    >
  >({});

  const upsertBinding = useMutation({
    mutationFn: (row: {
      userId: string;
      dingtalkUserId: string;
      dingtalkUnionId: string;
      mobile: string;
      dingtalkName: string;
    }) =>
      api.request({
        path: 'dingtalk/bindings',
        method: 'POST',
        json: row,
      }),
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t('enterprise.dingtalk.boundSaved'),
      });
      void queryClient.invalidateQueries({
        queryKey: ['settings-dingtalk-bindings'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const unbind = useMutation({
    mutationFn: (userId: string) =>
      api.request({
        path: `dingtalk/bindings/${encodeURIComponent(userId)}`,
        method: 'DELETE',
      }),
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t('enterprise.dingtalk.unboundDone'),
      });
      void queryClient.invalidateQueries({
        queryKey: ['settings-dingtalk-bindings'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const syncContacts = useMutation({
    mutationFn: () =>
      api.request<{
        data: {
          totalEmployees: number;
          matched: number;
          skipped: number;
          failed: number;
          errors: string[];
        };
      }>({
        path: 'dingtalk/sync-contacts',
        method: 'POST',
        json: {},
      }),
    onSuccess: (res) => {
      const { matched, skipped, failed, errors } = res.data;
      toast.show({
        type: failed > 0 && matched === 0 ? 'warning' : 'success',
        title:
          errors.length > 0 && matched === 0
            ? errors[0]
            : t('enterprise.dingtalk.syncContactsDone', {
                matched,
                skipped,
                failed,
              }),
      });
      void queryClient.invalidateQueries({
        queryKey: ['settings-dingtalk-bindings'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const logsQuery = useQuery({
    retry: false,
    enabled: tab === 'logs',
    queryKey: ['settings-dingtalk-logs'],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: ImLogRow[]; total: number } }>({
        path: 'dingtalk/logs',
        query: { page: 1, pageSize: 50 },
        signal,
      }),
  });

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    saveConfig.mutate();
  };

  const cfgMeta = configQuery.data?.data;
  const basePath = (
    (app?.runtime as { basename?: string } | undefined)?.basename ?? ''
  ).replace(/\/+$/u, '');
  const effectiveBaseUrl = (
    form.appBaseUrl.trim() ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/+$/u, '');
  const effectiveOriginWithBase =
    basePath && !effectiveBaseUrl.endsWith(basePath)
      ? `${effectiveBaseUrl}${basePath}`
      : effectiveBaseUrl;
  const oauthCallbackUrl = `${effectiveOriginWithBase}/api/dingtalk/oauth/callback`;
  const cardCallbackUrl = `${effectiveOriginWithBase}/api/dingtalk/card-callback`;

  const handleCopy = (value: string) => {
    void copyText(value).then((ok) => {
      if (ok) {
        toast.show({ type: 'success', title: t('enterprise.dingtalk.copied') });
      }
    });
  };

  return (
    <PageContainer className='max-w-5xl space-y-4'>
      <PageHeader
        title={t('enterprise.dingtalk.title')}
        description={t('enterprise.dingtalk.description')}
        actions={
          <Button
            variant='outline'
            size='sm'
            onClick={() => {
              void configQuery.refetch();
              if (tab === 'bindings') void bindingsQuery.refetch();
              if (tab === 'logs') void logsQuery.refetch();
            }}
          >
            <RefreshCw className='size-3.5' />
            {t('dashboard.refresh')}
          </Button>
        }
      />

      <ReadOnlyNotice canManage={canWrite} />

      <div className='inline-flex items-center rounded-lg bg-muted p-1 text-sm'>
        <button
          type='button'
          onClick={() => setTab('config')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
            tab === 'config'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Bell className='size-3.5' />
          {t('enterprise.dingtalk.tabConfig')}
        </button>
        <button
          type='button'
          onClick={() => setTab('bindings')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
            tab === 'bindings'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Users className='size-3.5' />
          {t('enterprise.dingtalk.tabBindings')}
        </button>
        <button
          type='button'
          onClick={() => setTab('logs')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
            tab === 'logs'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Send className='size-3.5' />
          {t('enterprise.dingtalk.tabLogs')}
        </button>
      </div>

      {tab === 'config' ? (
        <div className='space-y-4'>
          <Alert>
            <Info className='size-4' />
            <AlertTitle>{t('enterprise.dingtalk.configGuideTitle')}</AlertTitle>
            <AlertDescription className='min-w-0 space-y-2 text-xs leading-5 [overflow-wrap:anywhere]'>
              <p>{t('enterprise.dingtalk.configGuideSteps')}</p>
              <div className='grid min-w-0 grid-cols-1 gap-2 pt-1 sm:grid-cols-2'>
                {(
                  [
                    [
                      'oauth',
                      t('enterprise.dingtalk.oauthCallbackUrl'),
                      oauthCallbackUrl,
                    ],
                    [
                      'card',
                      t('enterprise.dingtalk.cardCallbackUrl'),
                      cardCallbackUrl,
                    ],
                  ] as const
                ).map(([key, label, url]) => (
                  <div
                    key={key}
                    className='flex min-w-0 items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5'
                  >
                    <div className='min-w-0 flex-1'>
                      <div className='text-[11px] text-muted-foreground'>
                        {label}
                      </div>
                      <div className='break-all font-mono text-xs text-foreground'>
                        {url}
                      </div>
                    </div>
                    <Button
                      type='button'
                      size='icon-sm'
                      variant='ghost'
                      onClick={() => handleCopy(url)}
                      aria-label={label}
                    >
                      <Copy className='size-3.5' />
                    </Button>
                  </div>
                ))}
              </div>
            </AlertDescription>
          </Alert>

          <Card>
            <CardContent className='pt-6'>
              <form onSubmit={handleSave} className='space-y-5'>
                <div className='grid gap-3 sm:grid-cols-2'>
                  <label className='flex items-center gap-2 text-sm font-medium sm:col-span-2'>
                    <input
                      type='checkbox'
                      checked={form.enabled}
                      disabled={!canWrite}
                      onChange={(e) =>
                        setForm((s) => ({ ...s, enabled: e.target.checked }))
                      }
                      className='size-4 rounded border-input'
                    />
                    {t('enterprise.dingtalk.enabled')}
                  </label>

                  <label className='grid gap-1 text-sm'>
                    <span className='text-muted-foreground'>
                      {t('enterprise.dingtalk.corpId')}
                    </span>
                    <Input
                      disabled={!canWrite}
                      value={form.corpId}
                      onChange={(e) =>
                        setForm((s) => ({ ...s, corpId: e.target.value }))
                      }
                      placeholder='dingxxxxxxxxxxxxxxxx'
                    />
                  </label>

                  <label className='grid gap-1 text-sm'>
                    <span className='text-muted-foreground'>
                      {t('enterprise.dingtalk.agentId')}
                    </span>
                    <Input
                      disabled={!canWrite}
                      value={form.agentId}
                      onChange={(e) =>
                        setForm((s) => ({ ...s, agentId: e.target.value }))
                      }
                      placeholder='3200000000'
                    />
                  </label>

                  <label className='grid gap-1 text-sm'>
                    <span className='text-muted-foreground'>
                      {t('enterprise.dingtalk.appKey')}
                    </span>
                    <Input
                      disabled={!canWrite}
                      value={form.appKey}
                      onChange={(e) =>
                        setForm((s) => ({ ...s, appKey: e.target.value }))
                      }
                    />
                  </label>

                  <label className='grid gap-1 text-sm'>
                    <span className='text-muted-foreground'>
                      {t('enterprise.dingtalk.appSecret')}
                      {cfgMeta?.hasAppSecret
                        ? ` (${cfgMeta.appSecretMasked})`
                        : ''}
                    </span>
                    <Input
                      type='password'
                      disabled={!canWrite}
                      value={form.appSecret}
                      onChange={(e) =>
                        setForm((s) => ({ ...s, appSecret: e.target.value }))
                      }
                      placeholder={t(
                        'enterprise.dingtalk.appSecretPlaceholder',
                      )}
                    />
                  </label>

                  <label className='grid gap-1 text-sm sm:col-span-2'>
                    <span className='text-muted-foreground'>
                      {t('enterprise.dingtalk.appBaseUrl')}
                    </span>
                    <Input
                      disabled={!canWrite}
                      value={form.appBaseUrl}
                      onChange={(e) =>
                        setForm((s) => ({ ...s, appBaseUrl: e.target.value }))
                      }
                      placeholder='https://erp.qinwang.com/main'
                    />
                  </label>
                </div>

                <div className='grid gap-3 border-t pt-4 sm:grid-cols-2'>
                  <label className='grid gap-1 text-sm'>
                    <span className='text-muted-foreground'>
                      {t('enterprise.dingtalk.webhookProvider')}
                    </span>
                    <select
                      disabled={!canWrite}
                      value={form.webhookProvider}
                      onChange={(e) =>
                        setForm((s) => ({
                          ...s,
                          webhookProvider:
                            e.target.value === 'wecom' ? 'wecom' : 'dingtalk',
                        }))
                      }
                      className={nativeSelectClass}
                    >
                      <option value='dingtalk'>钉钉群机器人 (DingTalk)</option>
                      <option value='wecom'>企业微信群机器人 (WeCom)</option>
                    </select>
                  </label>

                  <label className='grid gap-1 text-sm'>
                    <span className='text-muted-foreground'>
                      {t('enterprise.dingtalk.webhookSecret')}
                      {cfgMeta?.hasWebhookSecret
                        ? ` (${cfgMeta.webhookSecretMasked})`
                        : ''}
                    </span>
                    <Input
                      type='password'
                      disabled={!canWrite}
                      value={form.webhookSecret}
                      onChange={(e) =>
                        setForm((s) => ({
                          ...s,
                          webhookSecret: e.target.value,
                        }))
                      }
                      placeholder={t(
                        'enterprise.dingtalk.appSecretPlaceholder',
                      )}
                    />
                  </label>

                  <label className='grid gap-1 text-sm sm:col-span-2'>
                    <span className='text-muted-foreground'>
                      {t('enterprise.dingtalk.webhookUrl')}
                    </span>
                    <Input
                      disabled={!canWrite}
                      value={form.webhookUrl}
                      onChange={(e) =>
                        setForm((s) => ({ ...s, webhookUrl: e.target.value }))
                      }
                      placeholder='https://oapi.dingtalk.com/robot/send?access_token=...'
                    />
                  </label>
                </div>

                <div className='grid gap-2 border-t pt-4 sm:grid-cols-2'>
                  {(
                    [
                      ['enableSso', 'enterprise.dingtalk.enableSso'],
                      [
                        'enableWorkNotice',
                        'enterprise.dingtalk.enableWorkNotice',
                      ],
                      ['enableTodoPush', 'enterprise.dingtalk.enableTodoPush'],
                      [
                        'enableWebhookAlerts',
                        'enterprise.dingtalk.enableWebhookAlerts',
                      ],
                    ] as const
                  ).map(([field, labelKey]) => (
                    <label
                      key={field}
                      className='flex items-center gap-2 text-sm'
                    >
                      <input
                        type='checkbox'
                        disabled={!canWrite}
                        checked={form[field]}
                        onChange={(e) =>
                          setForm((s) => ({ ...s, [field]: e.target.checked }))
                        }
                        className='size-4 rounded border-input'
                      />
                      {t(labelKey)}
                    </label>
                  ))}
                </div>

                {canWrite ? (
                  <div className='flex flex-wrap items-center gap-2 border-t pt-4'>
                    <Button type='submit' disabled={saveConfig.isPending}>
                      <CheckCircle2 className='size-4' />
                      {t('enterprise.dingtalk.saveConfig')}
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      disabled={testWebhook.isPending}
                      onClick={() => testWebhook.mutate()}
                    >
                      <Send className='size-4' />
                      {t('enterprise.dingtalk.testWebhook')}
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      disabled={testWorkNotice.isPending}
                      onClick={() => testWorkNotice.mutate()}
                    >
                      <Bell className='size-4' />
                      {t('enterprise.dingtalk.testWorkNotice')}
                    </Button>
                  </div>
                ) : null}
              </form>
            </CardContent>
          </Card>
        </div>
      ) : tab === 'bindings' ? (
        <Card>
          <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
            <div>
              <CardTitle className='text-base'>
                {t('enterprise.dingtalk.tabBindings')}
              </CardTitle>
              <CardDescription>
                {t('enterprise.dingtalk.description')}
              </CardDescription>
            </div>
            {canWrite ? (
              <Button
                type='button'
                size='sm'
                variant='outline'
                disabled={syncContacts.isPending}
                onClick={() => syncContacts.mutate()}
              >
                <RefreshCw
                  className={`size-3.5 ${syncContacts.isPending ? 'animate-spin' : ''}`}
                />
                {t('enterprise.dingtalk.syncContacts')}
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className='overflow-x-auto'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('enterprise.dingtalk.colUser')}</TableHead>
                  <TableHead>{t('enterprise.dingtalk.colEmpCode')}</TableHead>
                  <TableHead>
                    {t('enterprise.dingtalk.colDingtalkUserId')}
                  </TableHead>
                  <TableHead>
                    {t('enterprise.dingtalk.colDingtalkUnionId')}
                  </TableHead>
                  <TableHead>{t('enterprise.dingtalk.colMobile')}</TableHead>
                  <TableHead>{t('enterprise.dingtalk.colStatus')}</TableHead>
                  {canWrite ? (
                    <TableHead className='text-right'>
                      {t('enterprise.dingtalk.colActions')}
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(bindingsQuery.data?.data.items ?? []).map((row) => {
                  const draft = edits[row.userId] ?? {
                    dingtalkUserId: row.dingtalkUserId,
                    dingtalkUnionId: row.dingtalkUnionId,
                    mobile: row.mobile,
                  };
                  return (
                    <TableRow key={row.userId}>
                      <TableCell>
                        <div className='font-medium'>{row.name}</div>
                        <div className='text-xs text-muted-foreground'>
                          {row.email}
                        </div>
                      </TableCell>
                      <TableCell className='font-mono text-xs'>
                        {row.employeeCode || '—'}
                      </TableCell>
                      <TableCell>
                        <Input
                          disabled={!canWrite}
                          value={draft.dingtalkUserId}
                          onChange={(e) =>
                            setEdits((prev) => ({
                              ...prev,
                              [row.userId]: {
                                ...draft,
                                dingtalkUserId: e.target.value,
                              },
                            }))
                          }
                          className='min-w-32'
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          disabled={!canWrite}
                          value={draft.dingtalkUnionId}
                          onChange={(e) =>
                            setEdits((prev) => ({
                              ...prev,
                              [row.userId]: {
                                ...draft,
                                dingtalkUnionId: e.target.value,
                              },
                            }))
                          }
                          className='min-w-32'
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          disabled={!canWrite}
                          value={draft.mobile}
                          onChange={(e) =>
                            setEdits((prev) => ({
                              ...prev,
                              [row.userId]: {
                                ...draft,
                                mobile: e.target.value,
                              },
                            }))
                          }
                          className='min-w-28'
                        />
                      </TableCell>
                      <TableCell>
                        <StatusBadge tone={row.bound ? 'success' : 'neutral'}>
                          {row.bound
                            ? t('enterprise.dingtalk.statusBound')
                            : t('enterprise.dingtalk.statusUnbound')}
                        </StatusBadge>
                      </TableCell>
                      {canWrite ? (
                        <TableCell className='text-right whitespace-nowrap'>
                          <div className='inline-flex items-center gap-1'>
                            <Button
                              size='sm'
                              variant='outline'
                              disabled={upsertBinding.isPending}
                              onClick={() =>
                                upsertBinding.mutate({
                                  userId: row.userId,
                                  dingtalkUserId: draft.dingtalkUserId,
                                  dingtalkUnionId: draft.dingtalkUnionId,
                                  mobile: draft.mobile,
                                  dingtalkName: row.name,
                                })
                              }
                            >
                              <Link2 className='size-3.5' />
                              {t('enterprise.dingtalk.bindSave')}
                            </Button>
                            {row.bound ? (
                              <Button
                                size='sm'
                                variant='ghost'
                                className='text-destructive'
                                onClick={() => unbind.mutate(row.userId)}
                              >
                                <Unlink className='size-3.5' />
                                {t('enterprise.dingtalk.unbind')}
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className='text-base'>
              {t('enterprise.dingtalk.tabLogs')}
            </CardTitle>
          </CardHeader>
          <CardContent className='overflow-x-auto'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('enterprise.dingtalk.colTime')}</TableHead>
                  <TableHead>{t('enterprise.dingtalk.colChannel')}</TableHead>
                  <TableHead>{t('enterprise.dingtalk.colCategory')}</TableHead>
                  <TableHead>{t('enterprise.dingtalk.colTitle')}</TableHead>
                  <TableHead>{t('enterprise.dingtalk.colStatus')}</TableHead>
                  <TableHead>{t('enterprise.dingtalk.colError')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(logsQuery.data?.data.items ?? []).map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className='whitespace-nowrap text-xs'>
                      {log.createdAt
                        ? new Date(log.createdAt).toLocaleString(i18n.language)
                        : '—'}
                    </TableCell>
                    <TableCell className='font-mono text-xs'>
                      {log.channel}
                    </TableCell>
                    <TableCell className='text-xs'>{log.category}</TableCell>
                    <TableCell className='font-medium'>{log.title}</TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={
                          log.status === 'sent'
                            ? 'success'
                            : log.status === 'failed'
                              ? 'warning'
                              : 'neutral'
                        }
                      >
                        {t(
                          `enterprise.dingtalk.status${log.status.charAt(0).toUpperCase()}${log.status.slice(1)}` as never,
                          { defaultValue: log.status },
                        )}
                      </StatusBadge>
                    </TableCell>
                    <TableCell className='max-w-xs truncate text-xs text-muted-foreground'>
                      {log.errorMessage || '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </PageContainer>
  );
}
