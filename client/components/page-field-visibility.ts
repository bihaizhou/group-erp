import { useQuery } from '@tanstack/react-query';
import { useReadIdentity } from '#hooks/use-read-identity';
import { useApiClient } from '@nocobase/app-client';
import { canonicalPageKey } from '../pages/settings/page-keys.js';
import { pageFieldVisibilityInheritedFrom } from '../pages/settings/page-field-visibility-fallback.js';

interface EffectiveVisibility {
  configured: boolean;
  visible: string[];
  writable: string[];
  fields?: {
    resource: string;
    field: string;
    visible: boolean;
    writable: boolean;
  }[];
}

/**
 * Per-page field permissions. `visible` answers "does this page render the
 * field?" and `writable` answers "may the user change it on this page?".
 * Both are enforced server-side; the hook only mirrors the policy in the UI.
 */
export interface PageFieldVisibility {
  readonly loading: boolean;
  readonly configured: boolean;
  readonly visible: (resource: string, field: string) => boolean;
  readonly writable: (resource: string, field: string) => boolean;
}

const keyOf = (resource: string, field: string): string =>
  `${resource}.${field}`;

export function usePageFieldVisibility(
  pageKey: string,
  fallbackPageKey = pageFieldVisibilityInheritedFrom(pageKey),
): PageFieldVisibility {
  const api = useApiClient();
  const { identity, ready } = useReadIdentity();
  const key = canonicalPageKey(pageKey);
  const fallback = fallbackPageKey
    ? canonicalPageKey(fallbackPageKey)
    : undefined;

  // The header, form and line editor can mount together. Share the pending
  // lookup only within this identity, page and inherited permission scope.
  const result = useQuery({
    queryKey: ['pageFieldVisibility', identity, key, fallback ?? null],
    enabled: ready && Boolean(key),
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: ({ signal }) =>
      api.request<{ data: EffectiveVisibility }>({
        path: 'page-field-visibility/effective',
        query: {
          pageKey: key,
          ...(fallback ? { fallbackPageKey: fallback } : {}),
        },
        signal,
      }),
  });
  // A failed lookup must not blank out a working form.
  const visibility = result.isError ? undefined : result.data?.data;
  const configured = visibility?.configured === true;
  const rows = new Map(
    (visibility?.fields ?? []).map((row) => [
      keyOf(row.resource, row.field),
      row,
    ]),
  );
  return {
    loading: Boolean(key) && result.isPending,
    configured,
    visible: (resource, field) =>
      !configured || (rows.get(keyOf(resource, field))?.visible ?? true),
    writable: (resource, field) =>
      !configured || (rows.get(keyOf(resource, field))?.writable ?? true),
  };
}
