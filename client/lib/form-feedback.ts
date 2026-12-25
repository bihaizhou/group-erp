import { toast } from '#components/ui/toast';

export interface RevealFormErrorOptions {
  /** Optional form or dialog root to search within. Defaults to `document`. */
  /** Keep the error beside the affected controls when the form has its own summary. */
  inline?: boolean;
  container?: ParentNode | null;
  /** Candidate element IDs to look up first (e.g. from client validation keys). */
  targetIds?: string[];
  /** Human-readable summary message shown in the floating toast. */
  message?: string;
  /** Optional detailed description for the floating toast. */
  description?: string;
  /** Number of invalid fields, used when `message` is not supplied. */
  count?: number;
}

const FOCUSABLE_SELECTOR =
  'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

let lastToastKey = '';
let lastToastAt = 0;

function showDedupedErrorToast(title: string, description?: string) {
  const cleanTitle = title.trim();
  if (!cleanTitle) return;
  const now = Date.now();
  const key = `${cleanTitle}|${description ?? ''}`;
  if (key === lastToastKey && now - lastToastAt < 1200) return;
  lastToastKey = key;
  lastToastAt = now;
  toast.add({
    type: 'error',
    title: cleanTitle,
    ...(description ? { description } : {}),
  });
}

function findFirstInvalidElement(
  container: ParentNode,
  targetIds?: string[],
): HTMLElement | null {
  if (targetIds?.length) {
    for (const id of targetIds) {
      if (!id) continue;
      const byId = document.getElementById(id);
      if (byId) return byId;
    }
  }
  const byAttr = container.querySelector<HTMLElement>(
    '[aria-invalid="true"], [data-invalid="true"], [data-slot="field-error"], [data-slot="alert"][data-variant="destructive"]',
  );
  if (byAttr) return byAttr;
  return null;
}

function focusElement(target: HTMLElement) {
  if (target.matches(FOCUSABLE_SELECTOR)) {
    target.focus({ preventScroll: true });
    return;
  }
  const nested = target.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
  if (nested) {
    nested.focus({ preventScroll: true });
    return;
  }
  const fieldGroup = target.closest<HTMLElement>('[data-slot="field"]');
  const fieldControl =
    fieldGroup?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
  fieldControl?.focus({ preventScroll: true });
}

/**
 * Ensures validation or submission errors are never silently off-screen:
 * 1) Smoothly scrolls the first invalid field / error banner into viewport center;
 * 2) Moves focus to the control so the user can fix it immediately;
 * 3) Pops a floating error toast right in the viewport so bottom-button clicks get instant feedback.
 */
export function revealFormError({
  container,
  targetIds,
  message,
  description,
  count,
  inline = false,
}: RevealFormErrorOptions) {
  const isEn =
    typeof document !== 'undefined' &&
    document.documentElement.lang?.toLowerCase().startsWith('en');
  const title =
    message ??
    (count && count > 1
      ? isEn
        ? `Please review the ${count} required or invalid fields`
        : `请先完善表单中的 ${count} 项必填或有误内容`
      : isEn
        ? 'Please review the highlighted required or invalid fields'
        : '请先完善标红的必填或有误字段');

  if (!inline) showDedupedErrorToast(title, description);

  if (typeof window === 'undefined') return;
  requestAnimationFrame(() => {
    const root: ParentNode = container ?? document;
    const target = findFirstInvalidElement(root, targetIds);
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    focusElement(target);
  });
}

/**
 * Auto-reveals a destructive Alert banner if it renders outside the current viewport
 * (e.g. user clicked a submit button at the bottom of a long form and the error banner
 * appeared at the top of the page).
 */
export function revealOffscreenAlert(element: HTMLElement | null) {
  if (!element || typeof window === 'undefined') return;
  const text = (element.innerText || '').trim();
  if (!text) return;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const isOutOfView = rect.bottom <= 24 || rect.top >= vh - 24;
  if (!isOutOfView) return;

  const firstLine = text.split(/\r?\n/u)[0]?.trim() || text;
  showDedupedErrorToast(
    firstLine.length > 90 ? `${firstLine.slice(0, 90)}…` : firstLine,
  );
  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
