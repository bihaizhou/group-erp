import type { SupplyChainMaterialService } from '../../server/providers/supply-chain-material-service.js';

// Only for importing pre-change fixtures in a private test app before it
// starts accepting browser requests. Old snapshots used free-text selection
// for both domains. Exercise all current reads and actions after restoration.
export async function seedLegacyIssue<T>(
  service: SupplyChainMaterialService,
  seed: () => Promise<T>,
): Promise<T> {
  const preview = service.previewSelectionInTransaction;
  try {
    service.previewSelectionInTransaction = function (
      c,
      domain,
      input,
      policies,
    ) {
      return preview.call(
        this,
        c,
        domain === 'requisitions' && input.kind === 'unknown'
          ? 'procurement'
          : domain,
        input,
        policies,
      );
    };
    return await seed();
  } finally {
    service.previewSelectionInTransaction = preview;
  }
}
