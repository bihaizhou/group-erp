import { useState, type ReactNode } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';

/** Keep a failed field visible while the user corrects it, even after a manual collapse. */
export function RequestOptionalFields({
  label,
  populated,
  invalid,
  children,
}: {
  label: string;
  populated: boolean;
  invalid: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState<boolean>();
  if (invalid && !expanded) setExpanded(true);
  return (
    <Collapsible
      open={expanded ?? populated}
      onOpenChange={(next) => {
        if (!invalid) setExpanded(next);
      }}
    >
      <CollapsibleTrigger
        render={
          <Button
            type='button'
            variant='ghost'
            size='sm'
            aria-disabled={invalid}
            className='max-md:w-full max-md:justify-between max-md:px-0 max-md:whitespace-normal'
          />
        }
      >
        {label}
        <ChevronDown className='group-aria-expanded/button:rotate-180 md:hidden' />
      </CollapsibleTrigger>
      <CollapsibleContent className='mt-3 grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2'>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The form scrolls independently of the app navigation and its child material picker. */
export const requestFormClass =
  'flex min-w-0 max-w-4xl flex-col gap-6 max-md:gap-4 max-md:[&_input]:min-h-11 max-md:[&_button:not([role=radio])]:min-h-10 max-md:[_:is(input,button,textarea)]:scroll-mb-24 max-md:[_:is(input,button,textarea)]:scroll-mt-12';

export const requestActionsClass =
  'flex flex-wrap justify-end gap-2 max-md:sticky max-md:bottom-0 max-md:z-5 max-md:border-t max-md:bg-background max-md:py-2 max-md:[&>button]:h-11 max-md:[&>button:last-child]:flex-1';

export function RequestAddLine({
  prefix,
  label,
  limit,
  disabled,
  mobile,
  onAdd,
}: {
  prefix: 'purchase' | 'issue';
  label: string;
  limit?: string;
  disabled: boolean;
  mobile: boolean;
  onAdd: () => string;
}) {
  return (
    <Button
      type='button'
      variant='outline'
      className='max-md:w-full'
      disabled={disabled || !!limit}
      title={limit}
      id={`${prefix}-add-line`}
      onClick={() => {
        const id = onAdd();
        if (!mobile) return;
        requestAnimationFrame(() => {
          const line = document.getElementById(`${prefix}-line-${id}`);
          line?.focus({ preventScroll: true });
          line?.scrollIntoView({ block: 'start' });
        });
      }}
    >
      <Plus />
      {label}
    </Button>
  );
}
