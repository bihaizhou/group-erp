import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useIssueQuery } from '../requests/hooks.js';
export interface Purpose {
  id: string;
  subjectId: string;
  code: string;
  name: string;
  description: string;
  glAccountCode?: string | null;
  glAccountName?: string | null;
  company?: { id: string; code: string; name: string; shortName?: string };
  status: 'active' | 'inactive';
  revision: number;
  lifecycleVersion: number;
  updatedAt: string;
}
export const GL_ACCOUNT_PRESETS = [
  { code: '5101.01', nameKey: 'glPresetRepair' },
  { code: '5101.02', nameKey: 'glPresetReagent' },
  { code: '5101.03', nameKey: 'glPresetSafety' },
  { code: '5001', nameKey: 'glPresetDirect' },
  { code: '6602', nameKey: 'glPresetAdmin' },
] as const;
export const purposeUi = (key: string) => `requisitions.purposes.${key}`;
export const usePurposeCan = (action: string) =>
  useCan({
    resource: { type: 'composite', id: 'requisitions.purposes' },
    action,
  });
export const usePurpose = (id?: string) =>
  useIssueQuery<{ data: Purpose }>(`purposes/${id}`, {}, !!id);
