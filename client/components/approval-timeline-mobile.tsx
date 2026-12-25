import { useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '#components/ui/field';
import { Textarea } from '#components/ui/textarea';
import { LongText } from '#components/long-text';
import type { PageFieldVisibility } from '#components/page-field-visibility';

// The route overlay already scrolls just its body. Keep the buttons together
// in its footer, outside that scroller and independent of the app navigation.
export const approvalDialogClass =
  'max-md:[&_[data-slot=route-overlay-header]]:px-4 max-md:[&_[data-slot=route-overlay-header]]:pt-4 max-md:[&_[data-slot=route-overlay-header]]:pr-11 max-md:[&_[data-slot=route-overlay-body]]:p-4 max-md:[&_[data-slot=dialog-footer]]:flex-row max-md:[&_[data-slot=dialog-footer]]:gap-2 max-md:[&_[data-slot=dialog-footer]]:px-4 max-md:[&_[data-slot=dialog-footer]]:py-3 max-md:[&_[data-slot=dialog-footer]>button]:h-auto max-md:[&_[data-slot=dialog-footer]>button]:min-h-11 max-md:[&_[data-slot=dialog-footer]>button]:min-w-0 max-md:[&_[data-slot=dialog-footer]>button]:flex-1 max-md:[&_[data-slot=dialog-footer]>button]:whitespace-normal';

interface PreviewLine {
  id: string;
  name: string;
  quantity?: string;
  note?: string;
}

export function MobileApprovalSummary({
  includeDesktop = false,
  fields,
  lines = [],
  total,
}: {
  includeDesktop?: boolean;
  fields: [string, string | null | undefined][];
  lines?: PreviewLine[];
  total?: string;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const shown = fields.filter(([, value]) => value);
  if (!total && !shown.length && !lines.length) return null;
  return (
    <section
      className={
        'min-w-0 space-y-2 rounded-lg bg-muted/50 p-3 text-sm wrap-anywhere' +
        (includeDesktop ? '' : ' md:hidden')
      }
    >
      {total && (
        <p className='text-lg font-semibold text-primary tabular-nums'>
          {total}
        </p>
      )}
      {shown.length > 0 && (
        <dl className='space-y-1.5'>
          {shown.map(([label, value]) => (
            <div key={label} className='flex items-start gap-3'>
              <dt className='max-w-2/5 shrink-0 text-muted-foreground'>
                {label}
              </dt>
              <dd className='min-w-0 flex-1'>
                <LongText lines={2}>{value}</LongText>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {lines.length > 0 && (
        <ul className='divide-y border-t'>
          {(expanded ? lines : lines.slice(0, 2)).map((line) => (
            <li key={line.id} className='py-2 last:pb-0'>
              <div className='flex items-start justify-between gap-3'>
                <span className='min-w-0 font-medium'>{line.name}</span>
                {line.quantity && (
                  <span className='max-w-1/2 shrink-0 text-right tabular-nums'>
                    {line.quantity}
                  </span>
                )}
              </div>
              {line.note && (
                <p className='text-xs text-muted-foreground'>{line.note}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {lines.length > 2 && (
        <Button
          type='button'
          variant='ghost'
          className='min-h-11 w-full text-primary'
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <>
              {t('enterprise.inbox.hideLines')}
              <ChevronUp />
            </>
          ) : (
            <>
              {t('enterprise.inbox.showLines', { total: lines.length })}
              <ChevronDown />
            </>
          )}
        </Button>
      )}
    </section>
  );
}

// Both purchase and issue approvals refer to the frozen submission. Only
// preview the first items here. The existing version panel opens the full list.
export function MobileRequestSummary({
  domain,
  fields,
  ui,
  requester,
  neededOn,
  usage,
  lines,
}: {
  domain: 'procurement' | 'requisitions';
  fields: PageFieldVisibility;
  ui: (key: string) => string;
  requester?: string;
  neededOn?: string | null;
  usage?: string;
  lines?: {
    id: string;
    status: string;
    originalName: string;
    requestedQuantity: string;
    requestedUnitText: string;
    materialSnapshot?: { name: string; unitName: string };
  }[];
}) {
  const { t } = useTranslation();
  const resource =
    domain === 'procurement' ? 'purchase.request' : 'issue.request';
  const show = (field: string) => fields.visible(resource, field);
  if (fields.loading) return null;
  return (
    <MobileApprovalSummary
      fields={[
        [t(ui('requester')), show('requester') ? requester : undefined],
        [t(ui('neededOn')), show('neededOn') ? neededOn : undefined],
        [t(ui('usage')), show('usage') ? usage : undefined],
      ]}
      lines={lines?.slice(0, 2).map((line) => ({
        id: line.id,
        name: line.materialSnapshot?.name || line.originalName,
        quantity: `${line.requestedQuantity} ${line.materialSnapshot?.unitName ?? line.requestedUnitText}`,
        note: line.status === 'cancelled' ? t(ui('lineCancelled')) : undefined,
      }))}
    />
  );
}

export function ApprovalOpinion({
  id,
  label,
  description,
  value,
  onChange,
  disabled,
  error,
  maxLength,
  mobileAction,
}: {
  id: string;
  label: string;
  description?: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  error?: string;
  maxLength?: number;
  mobileAction?: string;
}) {
  const { t } = useTranslation();
  const approve = mobileAction === 'approve';
  const sendBack = mobileAction === 'return';
  return (
    <Field data-invalid={!!error}>
      <div className='flex items-center justify-between gap-2'>
        <FieldLabel htmlFor={id}>
          {approve
            ? t('enterprise.inbox.reviewOpinion')
            : sendBack
              ? t('enterprise.inbox.returnReason')
              : label}{' '}
          *
        </FieldLabel>
        {approve && !value.trim() && (
          <Button
            type='button'
            className='h-11 text-primary'
            variant='ghost'
            disabled={disabled}
            onClick={() => onChange(t('enterprise.inbox.action.approve'))}
          >
            {t('enterprise.inbox.fillApproval')}
          </Button>
        )}
      </div>
      <Textarea
        id={id}
        value={value}
        disabled={disabled}
        maxLength={maxLength}
        aria-required='true'
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        placeholder={sendBack ? t('enterprise.inbox.returnHint') : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {description && !approve && !sendBack && (
        <FieldDescription>{description}</FieldDescription>
      )}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}
