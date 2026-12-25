import { Outlet } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { QuantitySettingsSection } from '../execution/settings.js';
import { PurchaseReviewSettingsPanel } from './purchase-panel.js';
import { ReviewDomainNav } from './review-domain-nav.js';

export default function ProcurementReviewSettingsPage() {
  const { t } = useTranslation();
  return (
    <PageContainer className='max-w-5xl'>
      <PageHeader
        title={t('reviewSettings.procurement')}
        description={t('reviewSettings.procurementHint')}
      />
      <ReviewDomainNav />
      <div className='space-y-6'>
        <PurchaseReviewSettingsPanel hideCompanyPicker />
        <QuantitySettingsSection kinds={['purchaseOrders']} />
      </div>
      <Outlet />
    </PageContainer>
  );
}
