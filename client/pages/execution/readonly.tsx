import { useParams, useResolvedPath } from 'react-router';
import { ApiClientError } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { RouteChildPage } from '#components/route-child-page';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { BackButton } from '#components/back-button';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { Card, CardHeader, CardTitle, CardContent } from '#components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { formatStockQuantity } from '#lib/stock-quantity';
import { useExecutionQuery, ui } from './hooks.js';
import { Loading, ErrorNotice, EmptyState } from './controls.js';
import {
  pageFor,
  missingExecutionVersion,
  type ExecutionRecord,
  type StoredLine,
  type Page,
  type ReviewContext,
  type Snapshot,
} from './model.js';
import { FrozenReviewContext } from './review-context.js';
type ReadLine = {
  id: string;
  quantity?: string;
  baseQuantity?: string;
  materialSnapshot: Snapshot;
};
export default function ExecutionReadonly() {
  const { t, i18n } = useTranslation(),
    { id: routeId, documentId, versionId, relatedId } = useParams(),
    id = documentId ?? routeId,
    path = useResolvedPath('.').pathname,
    config = pageFor(path),
    documentScoped = path.includes('/documents/'),
    pageFields = usePageFieldVisibility(
      documentScoped
        ? versionId
          ? `${config.page}-execution-document-version`
          : `${config.page}-execution-document-source`
        : versionId
          ? `${config.page}-version`
          : `${config.page}-related`,
    );
  // Share the parent detail's version list and avoid a second request for
  // an unavailable snapshot on a draft, an exempt posting or an old link.
  const versions = useExecutionQuery<Page<{ id: string }>>(
    `${config.api}/${id}/versions`,
    { page: 1, pageSize: 20 },
    !!id && !!versionId,
  );
  const absent = missingExecutionVersion(versions.data, versionId);
  const version = useExecutionQuery<
    Page<{
      id: string;
      contentVersion: number;
      payload?: { head?: Partial<ExecutionRecord>; lines?: StoredLine[] };
      review?: ReviewContext;
    }>
  >(
    `${config.api}/${id}/versions/${versionId}`,
    {},
    !!id && !!versionId && !versions.isPending && !versions.error && !absent,
  );
  const record = useExecutionQuery<{ data: ExecutionRecord }>(
    `${config.api}/${id}`,
    {},
    !!id && !versionId,
  );
  const stored = version.data?.data[0],
    allocation = record.data?.data.allocations?.items.find(
      (value) => value.id === relatedId,
    ),
    sources = record.data?.data.lines.filter(
      (line) => line.sourceSnapshot?.id === relatedId,
    ),
    source = sources?.[0]?.sourceSnapshot;
  const lines: ReadLine[] = versionId
    ? (stored?.payload?.lines ?? [])
    : allocation
      ? [
          {
            id: allocation.id,
            baseQuantity: allocation.source.baseQuantity,
            materialSnapshot: allocation.source.materialSnapshot,
          },
        ]
      : (sources ?? []).map((line) => ({
          ...line,
          quantity: line.sourceSnapshot?.quantity,
          baseQuantity: line.sourceSnapshot?.baseQuantity,
        }));
  const heading = versionId
    ? t(ui('versionNumber'), { version: stored?.contentVersion ?? '—' })
    : (allocation?.source.code ?? source?.code ?? t(ui('sourceBasis')));
  const error = versionId ? (versions.error ?? version.error) : record.error,
    pending = versionId
      ? versions.isPending || (!absent && !versions.error && version.isPending)
      : record.isPending;
  return (
    <RouteChildPage>
      <PageContainer>
        <BackButton />
        <PageHeader
          title={<span className='wrap-anywhere'>{heading}</span>}
          description={t(ui('readOnly'))}
        />
        {absent ||
        (versionId &&
          error instanceof ApiClientError &&
          error.status === 404) ? (
          <EmptyState type='missingVersion' />
        ) : error ? (
          <ErrorNotice
            error={error}
            retry={() => {
              if (versionId) {
                if (versions.error) void versions.refetch();
                else void version.refetch();
              } else void record.refetch();
            }}
          />
        ) : pending ? (
          <Loading kind='detail' />
        ) : versionId ? (
          !stored?.payload ? (
            <EmptyState type='restricted' />
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>
                    {stored.payload.head?.code ?? t(ui('details'))}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className='grid gap-4 sm:grid-cols-2'>
                    {[
                      ['occurredOn', stored.payload.head?.occurredOn],
                      ['reason', stored.payload.head?.reason],
                      ['notes', stored.payload.head?.notes],
                    ]
                      .filter(([key]) =>
                        pageFields.visible('execution.document', key!),
                      )
                      .map(([key, value]) => (
                        <div key={key}>
                          <dt className='text-sm text-muted-foreground'>
                            {t(ui(key!))}
                          </dt>
                          <dd className='mt-1 whitespace-pre-wrap break-words text-sm'>
                            {value || '—'}
                          </dd>
                        </div>
                      ))}
                  </dl>
                </CardContent>
              </Card>
              <FrozenReviewContext context={stored.review} />
              <ReadOnlyLines lines={lines} locale={i18n.language} />
            </>
          )
        ) : !source && !allocation ? (
          <EmptyState type='noSourceRecord' />
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle>{t(ui('sourceBasis'))}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className='text-sm'>
                  {t(ui('source'))}: {allocation?.source.code ?? source?.code}
                </p>
                <p className='mt-2 text-sm text-muted-foreground'>
                  {t(ui('sourceBasisHint'))}
                </p>
                {allocation && (
                  <p className='mt-2 text-sm'>
                    {t(ui('allocatedQuantity'))}:{' '}
                    {formatStockQuantity(
                      allocation.baseQuantity,
                      i18n.language,
                    )}{' '}
                    {allocation.source.materialSnapshot.baseUnitName ?? ''}
                  </p>
                )}
              </CardContent>
            </Card>
            <ReadOnlyLines lines={lines} locale={i18n.language} />
          </>
        )}
      </PageContainer>
    </RouteChildPage>
  );
}
function ReadOnlyLines({
  lines,
  locale,
}: {
  lines: ReadLine[];
  locale: string;
}) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t(ui('lines'))}</CardTitle>
      </CardHeader>
      <CardContent>
        {!lines.length ? (
          <EmptyState type='noLines' />
        ) : (
          <div className='overflow-hidden rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t(ui('material'))}</TableHead>
                  <TableHead className='text-right'>
                    {t(ui('quantity'))}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t(ui('baseQuantity'))}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>
                      <p className='font-medium'>
                        {line.materialSnapshot?.name ?? '—'}
                      </p>
                      <p className='mt-1 text-xs text-muted-foreground'>
                        {line.materialSnapshot?.code ?? '—'}
                      </p>
                    </TableCell>
                    <TableCell
                      data-figure='key'
                      className='text-right tabular-nums'
                    >
                      {line.quantity
                        ? [
                            formatStockQuantity(line.quantity, locale),
                            line.materialSnapshot?.unitName,
                          ].join(' ')
                        : '—'}
                    </TableCell>
                    <TableCell
                      data-figure='value'
                      className='text-right tabular-nums'
                    >
                      {line.baseQuantity
                        ? [
                            formatStockQuantity(line.baseQuantity, locale),
                            line.materialSnapshot?.baseUnitName,
                          ].join(' ')
                        : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
