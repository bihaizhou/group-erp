import { useSyncExternalStore } from 'react';

// Keep a handset in the same workspace when rotated. A narrow desktop window
// also uses the compact layout. No UA sniffing or once-per-session inference.
const phone =
  '(max-width: 767px), (max-width: 1023px) and (max-height: 500px) and (any-pointer: coarse)';
function subscribe(callback: () => void) {
  const media = window.matchMedia?.(phone);
  media?.addEventListener?.('change', callback);
  return () => media?.removeEventListener?.('change', callback);
}

export function useMobileWorkspace() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(phone).matches ?? false,
    () => false,
  );
}
