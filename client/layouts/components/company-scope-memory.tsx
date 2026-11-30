import { useEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router';

import { COMPANY_QUERY_PARAM, writeCompanyId } from '#lib/company-scope';
import { useCompanyScopeEndpoint } from '../../company/company-route-scope.js';

/**
 * Persists the explicit company selection from the URL for subsequent visits.
 *
 * Initial selection priority (account default company -> last remembered choice
 * -> first authorized company) is owned exclusively by `CompanyGate`, so this
 * component never races ahead to write a remembered `subjectId` into the URL.
 */
export function CompanyScopeMemory(): null {
  const { pathname } = useLocation();
  const endpoint = useCompanyScopeEndpoint(pathname);
  const [params] = useSearchParams();
  const hasCompanyParam = params.has(COMPANY_QUERY_PARAM);
  const companyId = params.get(COMPANY_QUERY_PARAM);

  useEffect(() => {
    if (!endpoint) return;
    if (hasCompanyParam && companyId) {
      writeCompanyId(window.localStorage, companyId);
    }
  }, [companyId, endpoint, hasCompanyParam]);

  return null;
}
