import { useTranslation } from '@nocobase/i18n/client';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from '#components/ui/card';
import { Button } from '#components/ui/button';
import { StatusBadge } from '#components/status-badge';
import { accessKey, useModuleAccess } from '../../hooks/use-module-access.js';
import { homeChecks, homeModules } from '../../modules/catalog.js';

const boundaryKeys: Record<string, string> = {
  organization: 'erp.organizationBoundary',
  hr: 'erp.hrBoundary',
  functions: 'erp.functionsBoundary',
  development: 'erp.developmentBoundary',
};

export default function HomePage() {
  const { t } = useTranslation(),
    { allowed, isPending } = useModuleAccess(homeChecks),
    modules = homeModules
      .map((item) => ({
        ...item,
        can:
          item.path !== null &&
          item.checks.length > 0 &&
          (item.any
            ? item.checks.some((check) => allowed.has(accessKey(check)))
            : item.checks.every((check) => allowed.has(accessKey(check)))),
      }))
      .filter((item) => item.can || item.path === null);
  const accessibleCount = modules.filter((item) => item.can).length;

  return (
    <PageContainer className='max-w-6xl'>
      <PageHeader title={t('erp.title')} description={t('erp.description')} />
      {!isPending && accessibleCount === 0 ? (
        <Card className='mb-4 border-dashed'>
          <CardHeader>
            <CardTitle>{t('erp.noModulesTitle', { defaultValue: '暂无可用业务模块' })}</CardTitle>
            <CardDescription>
              {t('erp.noModulesDescription', {
                defaultValue:
                  '当前账号尚未分配任何业务岗位权限，请联系管理员在“组织架构 → 岗位权限”或“系统设置 → 用户管理”中为您开通权限。',
              })}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}
      <div className='grid gap-4 md:grid-cols-2'>
        {modules.map((module) => {
          const Icon = module.icon;
          return (
            <Card key={module.id} className='flex flex-col'>
              <CardHeader>
                <div className='mb-2 flex items-center justify-between gap-2'>
                  <Icon className='size-5 text-primary' />
                  <StatusBadge tone={module.path ? 'success' : 'neutral'}>
                    {t(module.path ? 'erp.available' : 'erp.planned')}
                  </StatusBadge>
                </div>
                <CardTitle>{t(module.titleKey)}</CardTitle>
                <CardDescription>{t(module.descriptionKey)}</CardDescription>
              </CardHeader>
              <CardContent className='flex-1'>
                <p className='text-sm text-muted-foreground'>
                  {t(
                    module.path
                      ? (boundaryKeys[module.id] ?? 'erp.plannedHint')
                      : 'erp.plannedHint',
                  )}
                </p>
              </CardContent>
              {module.path && module.can ? (
                <CardFooter>
                  <Button
                    nativeButton={false}
                    render={<Link to={module.path} />}
                  >
                    {t(
                      module.id === 'organization'
                        ? 'erp.open'
                        : module.id === 'hr'
                          ? 'people.openHr'
                          : 'materials.open',
                    )}
                    <ArrowRight />
                  </Button>
                </CardFooter>
              ) : null}
            </Card>
          );
        })}
      </div>
    </PageContainer>
  );
}
