import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Label } from '#components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#components/ui/select';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import {
  HseErrorNotice,
  HseLoading,
  HseRefresh,
  HseStatus,
} from './controls.js';
import { HseOverviewCharts } from '#components/module-charts';
import type { HseOverview } from './model.js';

export default function HseOverviewPage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const [params, setParams] = useSearchParams();
  const subjectId = params.get('subjectId') ?? '';
  const companyQuery = subjectId
    ? `?subjectId=${encodeURIComponent(subjectId)}`
    : '';
  const horizonDays = Number(params.get('horizonDays') ?? 90);
  const pageFields = usePageFieldVisibility('hse-overview');
  const showField = (field: string) =>
    pageFields.visible('hse.overview', field);
  const query = useQuery({
    retry: false,
    queryKey: ['hse-overview', subjectId, horizonDays],
    queryFn: ({ signal }) =>
      api.request<{ data: HseOverview }>({
        path: `hse/overview?subjectId=${encodeURIComponent(subjectId)}&horizonDays=${horizonDays}`,
        signal,
      }),
  });
  const result = query.data?.data;
  const format = (value: string) =>
    value
      ? new Date(value).toLocaleString(i18n.language, {
          dateStyle: 'short',
          timeStyle: 'short',
        })
      : '—';
  const stats = result
    ? (
        [
          [
            'incidentsOpen',
            result.counts.incidentsOpen,
            '/functions/hse/incidents',
          ],
          [
            'incidentsLti',
            result.counts.incidentsLti,
            '/functions/hse/incidents',
          ],
          ['hazardsOpen', result.counts.hazardsOpen, '/functions/hse/hazards'],
          [
            'hazardsOverdue',
            result.counts.hazardsOverdue,
            '/functions/hse/hazards',
          ],
          [
            'workPermitsActive',
            result.counts.workPermitsActive ?? 0,
            '/functions/hse/work-permits',
          ],
          [
            'actionsOpen',
            result.counts.actionsOpen ?? 0,
            '/functions/hse/actions',
          ],
          [
            'actionsOverdue',
            result.counts.actionsOverdue ?? 0,
            '/functions/hse/actions',
          ],
          [
            'certificatesExpiring90',
            result.counts.certificatesExpiring90,
            '/functions/hse/certificates',
          ],
        ] as const
      ).filter(([key]) => showField(String(key)))
    : [];
  return (
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('hse.overview')}
        description={t('hse.overviewDescription')}
        actions={
          <div className='flex items-center gap-3'>
            <Label
              htmlFor='hse-horizon'
              className='text-sm text-muted-foreground'
            >
              {t('hse.expiryWindow')}
            </Label>
            <Select
              value={String(horizonDays)}
              onValueChange={(value) => {
                if (!value) return;
                const next = new URLSearchParams(params);
                next.set('horizonDays', value);
                setParams(next, { replace: true });
              }}
            >
              <SelectTrigger id='hse-horizon' className='w-32'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[30, 60, 90, 180].map((days) => (
                  <SelectItem key={days} value={String(days)}>
                    {t('hse.expiryWindowDays', { days })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <HseRefresh
              busy={query.isFetching}
              onClick={() => void query.refetch()}
            />
          </div>
        }
      />
      {query.isError ? (
        <HseErrorNotice
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : !result ? (
        <HseLoading />
      ) : (
        <>
          <div
            data-metric-strip=''
            className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'
          >
            {stats.map(([key, value, to]) => (
              <Link
                key={String(key)}
                to={`${to}${companyQuery}`}
                className='block'
              >
                <Card className='h-full hover:border-primary/40'>
                  <CardHeader>
                    <CardDescription>
                      {key === 'certificatesExpiring90'
                        ? t('hse.metrics.certificatesExpiringInDays', {
                            days: horizonDays,
                          })
                        : t(`hse.metrics.${String(key)}`)}
                    </CardDescription>
                    <CardTitle className='text-3xl tabular-nums'>
                      {Number(value).toLocaleString(i18n.language)}
                    </CardTitle>
                  </CardHeader>
                </Card>
              </Link>
            ))}
          </div>
          <HseOverviewCharts
            subjectId={subjectId}
            counts={result.counts}
            expiringCertificates={result.expiringCertificates}
          />
          <div className='grid gap-4 xl:grid-cols-2'>
            <Card>
              <CardHeader>
                <CardTitle>{t('hse.recentIncidents')}</CardTitle>
                <CardDescription>
                  {t('hse.recentIncidentsDescription')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {result.recentIncidents.length ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('hse.fields.incidentNo')}</TableHead>
                        <TableHead>{t('hse.fields.occurredAt')}</TableHead>
                        <TableHead>{t('hse.fields.status')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.recentIncidents.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell>{row.incidentNo}</TableCell>
                          <TableCell>{format(row.occurredAt)}</TableCell>
                          <TableCell>
                            <HseStatus status={row.status} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className='text-sm text-muted-foreground'>
                    {t('hse.emptyIncidents')}
                  </p>
                )}
                <Link
                  className='mt-3 inline-block text-sm text-primary hover:underline'
                  to={`/functions/hse/incidents${companyQuery}`}
                >
                  {t('hse.viewAll')}
                </Link>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t('hse.recentHazards')}</CardTitle>
                <CardDescription>
                  {t('hse.recentHazardsDescription')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {result.recentHazards.length ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('hse.fields.description')}</TableHead>
                        <TableHead>{t('hse.fields.dueAt')}</TableHead>
                        <TableHead>{t('hse.fields.status')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.recentHazards.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className='max-w-64 truncate'>
                            {row.description}
                          </TableCell>
                          <TableCell>{row.dueAt ?? '—'}</TableCell>
                          <TableCell>
                            <HseStatus status={row.status} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className='text-sm text-muted-foreground'>
                    {t('hse.emptyHazards')}
                  </p>
                )}
                <Link
                  className='mt-3 inline-block text-sm text-primary hover:underline'
                  to={`/functions/hse/hazards${companyQuery}`}
                >
                  {t('hse.viewAll')}
                </Link>
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{t('hse.expiringCertificates')}</CardTitle>
              <CardDescription>
                {t('hse.expiringCertificatesDescription')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {result.expiringCertificates.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('hse.fields.holderName')}</TableHead>
                      <TableHead>{t('hse.fields.certType')}</TableHead>
                      <TableHead>{t('hse.fields.expiresAt')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.expiringCertificates.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{row.holderName}</TableCell>
                        <TableCell>
                          {t(`hse.certificateType.${row.certType}`, {
                            defaultValue: row.certType,
                          })}
                        </TableCell>
                        <TableCell>{row.expiresAt}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <p className='text-sm text-muted-foreground'>
                  {t('hse.emptyCertificates')}
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </PageContainer>
  );
}
