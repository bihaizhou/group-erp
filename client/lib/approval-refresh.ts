import type { QueryClient } from '@tanstack/react-query';

// Detail actions, inbox decisions and the home counter share one lifecycle.
// Refresh mounted panels now. Inactive ones read the new state on their next visit.
export function refreshApprovals(cache: QueryClient) {
  for (const key of [
    'unified-approvals-pending',
    'unified-approvals-initiated',
    'unified-approvals-processed',
    'unified-approvals-cc',
    'approval-timeline',
    'header-unread-notifications',
    'account-profile-summary',
  ]) {
    void cache.invalidateQueries({ queryKey: [key], refetchType: 'active' });
  }
}
