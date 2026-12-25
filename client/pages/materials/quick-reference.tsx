import { useEffect, useState, useRef } from 'react';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQueryClient } from '@tanstack/react-query';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Field, FieldLabel, FieldDescription } from '#components/ui/field';
import { ErrorNotice, MaterialSelect } from './controls.js';
import { fields, pageId, resourceFor, type Row } from './model.js';
import { useMaterialCan } from './hooks.js';
import { SimilarNameNotice } from './similar-name-notice.js';

export function QuickReference({
  kind,
  initial,
  busy,
  active,
  onOpen,
  onBusy,
  onCreated,
}: {
  kind: 'names' | 'units';
  initial: string;
  busy: boolean;
  active: boolean;
  onOpen: (value: boolean) => void;
  onBusy: (value: boolean) => void;
  onCreated: (row: Row) => void;
}) {
  const { t } = useTranslation(),
    api = useApiClient(),
    cache = useQueryClient();
  const page = useCan({
      resource: { type: 'page', id: pageId(kind) },
      action: 'access',
    }),
    write = useMaterialCan(kind);
  const access = usePageFieldVisibility(pageId(kind) + '-new');
  const [name, setName] = useState(''),
    [unitType, setUnitType] = useState('count'),
    [precision, setPrecision] = useState('0'),
    [error, setError] = useState<unknown>();
  const savingRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null),
    triggerRef = useRef<HTMLButtonElement>(null),
    wasOpenRef = useRef(false);
  useEffect(() => {
    if (active) nameRef.current?.focus();
    else if (wasOpenRef.current) triggerRef.current?.focus();
    wasOpenRef.current = active;
  }, [active]);
  const unit = kind === 'units',
    id = 'quick-' + kind;
  if (
    !write.can ||
    !page.can ||
    !(unit ? ['name', 'unitType', 'precision'] : ['name']).every((key) =>
      access.writable('materials.' + resourceFor(kind), key),
    )
  )
    return null;
  const label = t('materials.flow.' + kind);
  const create = async () => {
    if (savingRef.current || busy || !name.trim()) return;
    savingRef.current = true;
    onBusy(true);
    setError(undefined);
    try {
      const result = await api.request<{ data: Row }>({
        path: 'materials/' + kind,
        method: 'POST',
        json: {
          name: name.trim(),
          ...(unit ? { unitType, precision: Number(precision) } : {}),
        },
      });
      onCreated(result.data);
      onOpen(false);
      for (const key of [
        'material-list',
        'material-options',
        'material-similar-names',
        'material-history',
        'moduleDashboard',
      ])
        void cache.invalidateQueries({ queryKey: [key] });
    } catch (e) {
      setError(e);
    } finally {
      savingRef.current = false;
      onBusy(false);
    }
  };
  if (!active)
    return (
      <Button
        ref={triggerRef}
        type='button'
        variant='outline'
        size='sm'
        className='w-fit'
        disabled={busy}
        onClick={() => {
          setName(initial);
          setError(undefined);
          onOpen(true);
        }}
      >
        {label}
      </Button>
    );
  return (
    <div className='space-y-3 rounded-md border p-3'>
      <Field>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Input
          ref={nameRef}
          id={id}
          maxLength={200}
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={busy}
        />
      </Field>
      {unit ? (
        <div className='grid gap-3 sm:grid-cols-2'>
          <Field>
            <FieldLabel htmlFor={id + '-type'}>
              {t('materials.fields.unitType')}
            </FieldLabel>
            <MaterialSelect
              id={id + '-type'}
              label={t('materials.fields.unitType')}
              value={unitType}
              onChange={setUnitType}
              disabled={busy}
              items={(fields.units[0]?.choices ?? []).map((value) => ({
                value,
                label: t('materials.enums.' + value),
              }))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={id + '-precision'}>
              {t('materials.fields.precision')}
            </FieldLabel>
            <Input
              id={id + '-precision'}
              type='number'
              min={0}
              max={6}
              value={precision}
              disabled={busy}
              onChange={(e) => setPrecision(e.target.value)}
            />
          </Field>
        </div>
      ) : (
        <>
          <SimilarNameNotice name={name} />
          <FieldDescription>{t('materials.flow.quickHint')}</FieldDescription>
        </>
      )}
      {error ? <ErrorNotice error={error} /> : null}
      <div className='flex flex-wrap gap-2'>
        <Button
          type='button'
          disabled={
            busy || !name.trim() || (unit && !/^[0-6]$/.test(precision))
          }
          size='sm'
          onClick={() => void create()}
        >
          {t('materials.flow.use')}
        </Button>
        <Button
          type='button'
          size='sm'
          variant='ghost'
          disabled={busy}
          onClick={() => onOpen(false)}
        >
          {t('materials.cancel')}
        </Button>
      </div>
    </div>
  );
}
