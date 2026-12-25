import { Link, Outlet, useLocation, useParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { RouteDrawer } from '#components/route-drawer';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Button } from '#components/ui/button';
import { LongTextPreview } from '#components/long-text';
import { StatusBadge } from '#components/status-badge';
import { Loading, ErrorNotice, RefreshButton } from '../requests/controls.js';
import { purposeUi as pui, usePurposeCan, usePurpose } from './model.js';
export default function PurposeDetail() {
  const { t, i18n } = useTranslation(),
    pageFields = usePageFieldVisibility('requisitions-purposes-detail'),
    show = (field: string) => pageFields.visible('issue.purpose', field),
    { purposeId } = useParams(),
    location = useLocation(),
    result = usePurpose(purposeId),
    row = result.data?.data;
  const update = usePurposeCan('update'),
    activate = usePurposeCan('activate'),
    deactivate = usePurposeCan('deactivate');
  return (
    <RouteDrawer
      title={row?.name ?? t(pui('detail'))}
      footer={
        row && !result.error ? (
          <div className='flex flex-wrap gap-2'>
            {update.can && (
              <Button
                variant='outline'
                nativeButton={false}
                render={
                  <Link to={{ pathname: 'edit', search: location.search }} />
                }
              >
                {t(pui('edit'))}
              </Button>
            )}
            {(row.status === 'active' ? deactivate.can : activate.can) && (
              <Button
                variant='outline'
                nativeButton={false}
                render={
                  <Link
                    to={{
                      pathname: `actions/${row.status === 'active' ? 'deactivate' : 'activate'}`,
                      search: location.search,
                    }}
                  />
                }
              >
                {t(pui(row.status === 'active' ? 'deactivate' : 'activate'))}
              </Button>
            )}
            <RefreshButton
              busy={result.isFetching}
              onClick={() => void result.refetch()}
            />
          </div>
        ) : undefined
      }
    >
      {result.error ? (
        <ErrorNotice error={result.error} retry={() => void result.refetch()} />
      ) : !row ? (
        <Loading kind='detail' />
      ) : (
        <dl className='flex flex-col gap-4'>
          {[
            [pui('company'), row.company?.name ?? '—', true],
            [pui('code'), row.code, show('code')],
            [pui('name'), row.name, show('name')],
            [
              pui('glAccountCode'),
              row.glAccountCode ?? '',
              show('glAccountCode'),
            ],
            [
              pui('glAccountName'),
              row.glAccountName ?? '',
              show('glAccountName'),
            ],
            [pui('notes'), row.description, show('description')],
            [
              pui('updatedAt'),
              new Date(row.updatedAt).toLocaleString(i18n.language),
              true,
            ],
          ]
            .filter(([, , visible]) => Boolean(visible))
            .map(([key, value]) => (
              <div
                key={key as string}
                className='grid min-w-0 gap-2 sm:grid-cols-[8rem_minmax(0,1fr)]'
              >
                <dt className='text-sm text-muted-foreground'>
                  {t(key as string)}
                </dt>
                <dd className='min-w-0 text-sm break-words'>
                  {value ? (
                    <LongTextPreview label={t(key as string)}>
                      {value as string}
                    </LongTextPreview>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
            ))}
          {show('status') && (
            <div className='grid gap-2 sm:grid-cols-[8rem_minmax(0,1fr)]'>
              <dt className='text-sm text-muted-foreground'>
                {t(pui('status'))}
              </dt>
              <dd>
                <StatusBadge
                  tone={row.status === 'active' ? 'success' : 'neutral'}
                >
                  {t(pui(row.status))}
                </StatusBadge>
              </dd>
            </div>
          )}
        </dl>
      )}
      <Outlet />
    </RouteDrawer>
  );
}
