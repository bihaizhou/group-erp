import type { ComponentProps } from 'react';
import { nativeSelectClass } from '#components/native-controls';
import { cn } from 'cn';

/** Preserve the phone picker and the native form change event used for unsaved shift entries. */
export function ShiftSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    // ui-component-exception: Production ledger uses existing native-controls for mobile OS pickers and change capture, see docs/ui/pages/shift-entry.md
    <select {...props} className={cn(nativeSelectClass, className)} />
  );
}
