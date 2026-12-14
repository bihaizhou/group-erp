import { useEffect, useRef } from 'react';

export interface HotkeyBinding {
  key: string;
  ctrlOrMeta?: boolean;
  alt?: boolean;
  shift?: boolean;
  allowInInput?: boolean;
  handler: (event: KeyboardEvent) => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable;
}

/**
 * Registers ergonomic ERP keyboard shortcuts (e.g., Ctrl/Cmd+S to save,
 * Ctrl/Cmd+K for global command palette, Alt+N to create a new record).
 */
export function useHotkeys(
  bindings: readonly HotkeyBinding[],
  enabled = true,
): void {
  const ref = useRef(bindings);

  useEffect(() => {
    ref.current = bindings;
  }, [bindings]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      for (const b of ref.current) {
        const keyMatch = event.key.toLowerCase() === b.key.toLowerCase();
        if (!keyMatch) continue;
        const ctrlMetaMatch = b.ctrlOrMeta
          ? event.ctrlKey || event.metaKey
          : !event.ctrlKey && !event.metaKey;
        const altMatch = b.alt ? event.altKey : !event.altKey;
        const shiftMatch = b.shift ? event.shiftKey : !event.shiftKey;
        if (!ctrlMetaMatch || !altMatch || !shiftMatch) continue;
        if (!b.allowInInput && isEditableTarget(event.target)) continue;
        event.preventDefault();
        b.handler(event);
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
