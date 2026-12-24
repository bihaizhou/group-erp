import { useMemo } from 'react';
import {
  useCurrentCompany,
  type CompanyReference,
} from './use-company-scope.js';

export type Caption = { label: string; full: string; search: string };

// The route has already filtered the list. Never build a global company index.
export function companyNames(items: readonly CompanyReference[]) {
  const counts = new Map<string, number>();
  const rows = items.map(({ id, name, code, shortName }) => {
    const full = name?.trim() || code || '';
    const label = shortName?.trim() || full;
    const key = label.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { id, full, label, code, key };
  });
  return new Map<string, Caption>(
    rows.map(({ id, full, label, code, key }) => [
      id,
      {
        label:
          (counts.get(key) ?? 0) > 1
            ? code
              ? label + ' · ' + code
              : full
            : label,
        full,
        search: [label, full, code].filter(Boolean).join(' ').toLowerCase(),
      },
    ]),
  );
}

export function useProjectNames() {
  const projects = useCurrentCompany()?.projects;
  return useMemo(() => companyNames(projects ?? []), [projects]);
}
