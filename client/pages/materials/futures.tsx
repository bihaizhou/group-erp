import { useTranslation } from '@nocobase/i18n/client';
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
  const inherited = sku && info.fromName;
  const mode =
    value === 'INHERIT'
      ? inherited
        ? 'INHERIT'
        : 'NONE'
      : value === 'NONE' || value === 'CONFLICT'
        ? value
        : 'SET';
  const options = [
    ...(inherited
      ? [
          {
            value: 'INHERIT',
            label:
              info.parent === undefined
                ? t(k + 'inheritNew')
                : t(k + 'inherit', {
                    name: info.parent ? t(quote + info.parent) : t(k + 'none'),
                  }),
          },
        ]
      : []),
    { value: 'SET', label: t(k + 'yes') },
    { value: 'NONE', label: t(k + 'no') },
    ...(mode === 'CONFLICT'
      ? [{ value: 'CONFLICT', label: t(k + 'conflict') }]
      : []),
  ];
  return (
    <section data-material-futures='' className='space-y-3 border-y py-4'>
      <div className='grid gap-4 sm:grid-cols-2'>
        <Field>
          <FieldLabel htmlFor='material-link-futures'>
            {t(k + 'link')}
          </FieldLabel>
          <MaterialSelect
            id='material-link-futures'
            label={t(k + 'link')}
            value={mode}
            items={options}
            disabled={busy}
            onChange={(m) =>
              change(
                m === 'SET'
                  ? symbols.includes(info.value)
                    ? info.value
                    : 'SELECT'
                  : m,
              )
            }
          />
        </Field>
        {mode === 'SET' && (
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor='material-contract'>
              {t(quote + 'contract')}
            </FieldLabel>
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
          </Field>
        )}
      </div>
      <FieldDescription>
        {t(
          k +
            (mode === 'CONFLICT'
              ? 'conflictHelp'
              : sku
                ? 'skuHelp'
                : 'nameHelp'),
        )}
      </FieldDescription>
    </section>
  );
}
