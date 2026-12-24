import { useTranslation } from '@nocobase/i18n/client';
import { useRef } from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Switch } from '#components/ui/switch';
import {
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
} from '#components/ui/field';
import { MaterialSelect } from './controls.js';
import type { FuturesInfo } from './model.js';

const k = 'materials.futures.';
const quote = 'enterprise.salesAnalytics.';
const symbols = [
  'CU0',
  'AL0',
  'ZN0',
  'PB0',
  'NI0',
  'SN0',
  'RB0',
  'HC0',
  'SS0',
  'I0',
];

export function FuturesLabel({ info }: { info: FuturesInfo }) {
  const { t } = useTranslation();
  return (
    <span className='whitespace-nowrap' title={info.effective ?? undefined}>
      {info.effective
        ? t(quote + info.effective)
        : t(k + (info.value === 'CONFLICT' ? 'conflict' : 'none'))}
      {info.value === 'INHERIT' && info.fromName && (
        <span className='ml-1.5 text-xs text-muted-foreground'>
          {t(k + 'inherited')}
        </span>
      )}
    </span>
  );
}

export function FuturesFields({
  info,
  sku,
  value,
  change,
  busy,
  error,
}: {
  info: FuturesInfo;
  sku: boolean;
  value: string;
  change: (v: string) => void;
  busy: boolean;
  error?: string;
}) {
  const { t } = useTranslation();
  const canInherit = sku && info.fromName;
  const inherited = canInherit && value === 'INHERIT';
  const enabled = symbols.includes(value) || value === 'SELECT';
  // Keep edits local to this form. Only the active choice is submitted.
  const manualRef = useRef<string | null>(null);
  const previousContractRef = useRef<string | null>(null);
  const parent = info.parent;
  return (
    <section data-material-futures='' className='space-y-3 border-y py-4'>
      {canInherit && (
        <div className='flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1'>
          <Checkbox
            id='material-inherit-futures'
            aria-label={t(k + 'inheritNew')}
            checked={inherited}
            disabled={busy}
            onCheckedChange={(checked) => {
              if (checked) {
                manualRef.current = value;
                change('INHERIT');
              } else {
                change(manualRef.current ?? parent ?? 'NONE');
              }
            }}
          />
          <FieldLabel
            htmlFor='material-inherit-futures'
            className='cursor-pointer'
          >
            {t(k + 'inheritNew')}
          </FieldLabel>
          {inherited && parent !== undefined && (
            <span className='text-sm text-muted-foreground'>
              {parent ? t(quote + parent) + ' · ' + parent : t(k + 'none')}
            </span>
          )}
        </div>
      )}
      {!inherited && (
        <div className='flex min-h-9 flex-col gap-x-8 gap-y-3 sm:flex-row sm:items-start'>
          <div className='flex min-h-9 items-center gap-4'>
            <FieldLabel
              htmlFor='material-link-futures'
              className='cursor-pointer'
            >
              {t(k + 'link')}
            </FieldLabel>
            <Switch
              id='material-link-futures'
              aria-label={t(k + 'link')}
              checked={enabled}
              disabled={busy}
              onCheckedChange={(on) => {
                if (on) {
                  change(previousContractRef.current ?? 'SELECT');
                } else {
                  previousContractRef.current = value;
                  change('NONE');
                }
              }}
            />
            <span className='text-sm text-muted-foreground' aria-hidden='true'>
              {t(
                k +
                  (value === 'CONFLICT' ? 'conflict' : enabled ? 'yes' : 'no'),
              )}
            </span>
          </div>
          {enabled && (
            <Field
              data-invalid={!!error}
              className='min-w-0 flex-1 gap-2 sm:w-auto sm:min-w-56'
              orientation='horizontal'
            >
              <FieldLabel
                className='shrink-0 sm:flex-none!'
                htmlFor='material-contract'
              >
                {t(quote + 'contract')}
              </FieldLabel>
              <div className='grid min-w-0 flex-1 gap-1'>
                <MaterialSelect
                  id='material-contract'
                  label={t(quote + 'contract')}
                  value={value}
                  disabled={busy}
                  invalid={!!error}
                  onChange={change}
                  items={[
                    { value: 'SELECT', label: t(k + 'select') },
                    ...symbols.map((symbol) => ({
                      value: symbol,
                      label: t(quote + symbol) + ' · ' + symbol,
                    })),
                  ]}
                />
                {error && <FieldError>{error}</FieldError>}
              </div>
            </Field>
          )}
        </div>
      )}
      {value === 'CONFLICT' && (
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={busy}
          onClick={() => change('NONE')}
        >
          {t(k + 'resolveNone')}
        </Button>
      )}
      <FieldDescription>
        {t(
          k +
            (value === 'CONFLICT'
              ? 'conflictHelp'
              : sku
                ? 'skuHelp'
                : 'nameHelp'),
        )}
      </FieldDescription>
    </section>
  );
}
