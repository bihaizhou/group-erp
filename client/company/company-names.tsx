import { useMemo } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { Building2 } from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '#components/ui/combobox';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '#components/ui/tooltip';
import type { CompanyReference } from './use-company-scope.js';
import { companyNames, type Caption } from './company-labels.js';

export function CompanyName({
  caption,
  fallback,
}: {
  caption?: Caption;
  fallback?: string | null;
}) {
  const text = caption?.label || fallback;
  if (!caption?.full || caption.full === text)
    return <span title={caption?.full || fallback || undefined}>{text}</span>;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span aria-description={caption.full} />}
        delay={250}
      >
        {text}
      </TooltipTrigger>
      <TooltipContent className='max-w-80 break-words'>
        {caption.full}
      </TooltipContent>
    </Tooltip>
  );
}

export function CompanySelect({
  items,
  value,
  onChange,
  allLabel,
  label,
  header = false,
}: {
  items: readonly CompanyReference[];
  value: string;
  onChange: (id: string) => void;
  allLabel?: string;
  label: string;
  header?: boolean;
}) {
  const { t } = useTranslation();
  const names = useMemo(() => {
    const map = companyNames(items);
    if (!allLabel) return map;
    return new Map([
      [
        '',
        { label: allLabel, full: '', search: allLabel.toLowerCase() },
      ] as const,
      ...map,
    ]);
  }, [items, allLabel]);
  const keys = useMemo(() => Array.from(names.keys()), [names]);
  const selected = names.get(value);
  const search = t('companyScope.searchCompany');
  return (
    <Combobox
      items={keys}
      value={selected ? value : null}
      itemToStringLabel={(id: string) => names.get(id)?.label ?? ''}
      filter={(id, query) =>
        names.get(id)?.search.includes(query.trim().toLowerCase()) ?? false
      }
      onValueChange={(id) => {
        if (id != null && names.has(id) && id !== value) onChange(id);
      }}
    >
      <ComboboxTrigger
        aria-label={label}
        aria-description={selected?.full || undefined}
        render={
          <Button
            type='button'
            variant={header ? 'ghost' : 'outline'}
            className={
              header
                ? 'min-w-0 max-w-44 shrink gap-1.5 lg:max-w-56 sm:gap-2'
                : 'min-w-36 max-w-64 justify-between bg-card font-medium'
            }
          />
        }
      >
        {header && <Building2 className='shrink-0' />}
        <span className='min-w-0 truncate'>
          <CompanyName
            caption={selected}
            fallback={t('companyScope.chooseReference')}
          />
        </span>
      </ComboboxTrigger>
      <ComboboxContent align='start' className='w-72 max-w-[calc(100vw-2rem)]'>
        <ComboboxInput
          showTrigger={false}
          aria-label={search}
          placeholder={search}
        />
        <ComboboxEmpty>{t('companyScope.noReferenceOptions')}</ComboboxEmpty>
        <ComboboxList>
          {(id: string) => (
            <ComboboxItem
              key={id}
              value={id}
              title={names.get(id)?.full || undefined}
            >
              <span className='min-w-0 truncate'>{names.get(id)?.label}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
