import { useCallback, useEffect, useRef, useState } from 'react';

interface StoredDraft<T> {
  savedAt: string;
  data: T;
}

/**
 * Automatically persists unsaved form state to localStorage (debounced) so
 * long ERP forms survive accidental browser refreshes, crashes, or session
 * expiry without losing entered lines.
 */
export function useDraftAutoSave<T>(options: {
  storageKey: string;
  value: T;
  enabled: boolean;
  isDirty: boolean;
  delayMs?: number;
}) {
  const { storageKey, value, enabled, isDirty, delayMs = 800 } = options;
  const fullKey = `qinwang:erp:draft:${storageKey}`;
  const [savedDraft, setSavedDraft] = useState<StoredDraft<T> | null>(() => {
    if (!enabled || typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(fullKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredDraft<T>;
      if (parsed && typeof parsed.savedAt === 'string' && 'data' in parsed) {
        return parsed;
      }
    } catch {
      // Ignore corrupt localStorage entries
    }
    return null;
  });

  const latestRef = useRef(value);

  useEffect(() => {
    latestRef.current = value;
  }, [value]);

  useEffect(() => {
    if (!enabled || !isDirty || typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      try {
        const entry: StoredDraft<T> = {
          savedAt: new Date().toISOString(),
          data: latestRef.current,
        };
        window.localStorage.setItem(fullKey, JSON.stringify(entry));
      } catch {
        // Ignore storage quota errors
      }
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [enabled, isDirty, fullKey, delayMs, value]);

  const clearDraft = useCallback(() => {
    setSavedDraft(null);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem(fullKey);
    } catch {
      // Ignore storage errors
    }
  }, [fullKey]);

  const dismissPrompt = useCallback(() => {
    clearDraft();
  }, [clearDraft]);

  return {
    savedDraft,
    hasDraft: Boolean(savedDraft),
    clearDraft,
    dismissPrompt,
  };
}
