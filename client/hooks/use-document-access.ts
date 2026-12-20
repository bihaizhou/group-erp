import { useCan } from '@nocobase/app-plugin-authorization/client';
import {
  executionPages,
  type ExecutionPage,
} from '../pages/execution/model.js';

// A source number can be visible on a settlement without access to its ledger.
// The destination still enforces company and record scope on every read.
export function useDocumentAccess(kind: ExecutionPage['kind']) {
  const target = executionPages.find((entry) => entry.kind === kind)!;
  const page = useCan({
    resource: { type: 'page', id: target.page },
    action: 'access',
  });
  const read = useCan({
    resource: { type: 'composite', id: target.resource },
    action: 'read',
  });
  return !page.isPending && !read.isPending && page.can && read.can;
}
