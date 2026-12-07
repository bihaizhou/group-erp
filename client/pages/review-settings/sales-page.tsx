import { useTranslation } from '@nocobase/i18n/client';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { QuantitySettingsSection } from '../execution/settings.js';
import { ReviewDomainNav } from './review-domain-nav.js';

export default function SalesReviewSettingsPage() {
  const { t } = useTranslation();
  return (
    <PageContainer className='max-w-5xl'>
      <PageHeader
        title={t('reviewSettings.sales')}
        description={t('reviewSettings.salesHint')}
      />
      <ReviewDomainNav />
      <QuantitySettingsSection showCompanyPicker kinds={['salesOrders']} />
    </PageContainer>
  );
}
