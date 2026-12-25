import type { PurchaseRequest, StoredLine } from './model.js';
export function newMatchLines(row: PurchaseRequest) {
  return row.lines.filter(
    (l) =>
      l.status === 'active' &&
      l.identificationStatus === 'unidentified' &&
      !l.activeSourceLinkId,
  );
}
// A successful handoff revises the request header. Never reuse the old version
// for a second line, or submit a changed line on behalf of the original user.
export async function matchSavedLines(
  saved: PurchaseRequest,
  send: (current: PurchaseRequest, line: StoredLine) => Promise<void>,
  reload: () => Promise<PurchaseRequest>,
) {
  const pending = newMatchLines(saved);
  let current = saved,
    sent = 0;
  for (const original of pending) {
    const line = newMatchLines(current).find((l) => l.id === original.id);
    if (
      current.id !== saved.id ||
      current.status !== 'draft' ||
      // Each successful requestGovernance fires one sourceDraft lifecycle event.
      current.lifecycleVersion !== saved.lifecycleVersion + sent ||
      !line ||
      original.inputRevision !== line.inputRevision ||
      original.revision !== line.revision
    )
      break;
    await send(current, line);
    sent++;
    if (sent < pending.length) current = await reload();
  }
  return { sent, total: pending.length };
}
